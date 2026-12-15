/* WARDROBE — 24fps WebP binary frame-sequence player for the silk intro.
 *
 * Replaces H.264 <video> currentTime scrubbing on the opening silk sequence with
 * a single-fetch binary WebP pack (WSEQ) decoded off-thread via createImageBitmap
 * into a bounded LRU cache. Eliminates iOS Safari Range-seek stalls, GOP jumps,
 * Low Power Mode video freezes, and overlapping currentTime lockups.
 */
(function (global, factory) {
  var api = factory(global);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (global) global.WardrobeIntroSequence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (global) {
  'use strict';

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  function parsePack(arrayBuffer) {
    if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 16) {
      throw new Error('Invalid intro sequence buffer');
    }
    var bytes = new Uint8Array(arrayBuffer);
    if (bytes[0] !== 0x57 || bytes[1] !== 0x53 || bytes[2] !== 0x45 || bytes[3] !== 0x51) {
      throw new Error('Bad intro sequence magic');
    }
    var view = new DataView(arrayBuffer);
    var count = view.getUint16(4, true);
    var width = view.getUint16(6, true);
    var height = view.getUint16(8, true);
    var headerSize = 12 + (count + 1) * 4;
    if (count < 1 || width < 1 || height < 1 || headerSize > arrayBuffer.byteLength) {
      throw new Error('Malformed intro sequence header');
    }
    var offsets = new Uint32Array(count + 1);
    for (var i = 0; i <= count; i++) {
      var off = view.getUint32(12 + i * 4, true);
      if (off < headerSize || off > arrayBuffer.byteLength || (i > 0 && off < offsets[i - 1])) {
        throw new Error('Corrupt frame offset at ' + i);
      }
      offsets[i] = off;
    }
    return { count: count, width: width, height: height, offsets: offsets, bytes: bytes };
  }

  function create(options) {
    options = options || {};
    var canvas = options.canvas || null;
    var url = options.url || '';
    var onReady = typeof options.onReady === 'function' ? options.onReady : null;
    var isCompactViewport = !!(global && (
      (typeof global.innerWidth === 'number' && global.innerWidth > 0 && global.innerWidth <= 820) ||
      (typeof global.matchMedia === 'function' && (
        global.matchMedia('(max-width: 820px)').matches ||
        global.matchMedia('(pointer: coarse)').matches
      ))
    ));
    var defaultMaxCache = isCompactViewport ? 18 : 36;
    var maxCache = Math.max(8, Number(options.maxCache) || defaultMaxCache);
    var fetchImpl = options.fetch || (global && global.fetch ? global.fetch.bind(global) : null);
    var createBitmapImpl = options.createImageBitmap ||
      (global && typeof global.createImageBitmap === 'function' ? global.createImageBitmap.bind(global) : null);

    var ctx = canvas && typeof canvas.getContext === 'function'
      ? canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d')
      : null;

    var pack = null;
    var ready = false;
    var destroyed = false;
    var failed = false;
    var lastRequestedIdx = 0;
    var lastPaintedIdx = -1;
    var lastU = 0;
    var lastOpacity = 1;
    var lastHidden = false;
    var scrollDir = 1;
    var activeDecodes = 0;
    var MAX_CONCURRENT_DECODES = 4;

    // LRU cache: Map preserves insertion order; delete+set refreshes recency.
    var cache = new Map();
    var inflight = new Set();
    var pendingQueue = [];
    var abortController = typeof AbortController === 'function' ? new AbortController() : null;
    var cachedRectW = 0;
    var cachedRectH = 0;
    var resizeObserver = null;
    var idleHandle = null;
    var idleUsesRic = false;

    function measureCanvasRect() {
      if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return;
      var rect = canvas.getBoundingClientRect();
      if (rect && rect.width > 1 && rect.height > 1) {
        cachedRectW = rect.width;
        cachedRectH = rect.height;
      }
    }

    measureCanvasRect();
    if (canvas && global && typeof global.ResizeObserver === 'function') {
      try {
        resizeObserver = new global.ResizeObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            var cr = entries[i] && entries[i].contentRect;
            if (cr && cr.width > 1 && cr.height > 1) {
              cachedRectW = cr.width;
              cachedRectH = cr.height;
            }
          }
        });
        resizeObserver.observe(canvas);
      } catch (_e) {
        resizeObserver = null;
      }
    }

    function cancelIdleWarmup() {
      if (idleHandle === null) return;
      if (idleUsesRic && global && typeof global.cancelIdleCallback === 'function') {
        try { global.cancelIdleCallback(idleHandle); } catch (_e) {}
      } else if (global && typeof global.clearTimeout === 'function') {
        try { global.clearTimeout(idleHandle); } catch (_e) {}
      }
      idleHandle = null;
    }

    function scheduleKeyframeWarmup() {
      if (destroyed || !pack || pack.count < 6) return;
      var keyframes = [];
      var slots = 6;
      for (var s = 1; s <= slots; s++) {
        var idx = Math.round((s / (slots + 1)) * (pack.count - 1));
        if (idx > 0 && idx < pack.count && keyframes.indexOf(idx) === -1) keyframes.push(idx);
      }
      var cursor = 0;
      function scheduleNext() {
        if (destroyed || cursor >= keyframes.length) { idleHandle = null; return; }
        var run = function () {
          idleHandle = null;
          if (destroyed || !pack || lastHidden) return;
          if (cache.size < maxCache) {
            enqueue(keyframes[cursor]);
            pumpQueue();
          }
          cursor++;
          if (cursor < keyframes.length) scheduleNext();
        };
        if (global && typeof global.requestIdleCallback === 'function') {
          idleUsesRic = true;
          idleHandle = global.requestIdleCallback(run, { timeout: 600 });
        } else if (global && typeof global.setTimeout === 'function') {
          idleUsesRic = false;
          idleHandle = global.setTimeout(run, 120);
        }
      }
      scheduleNext();
    }

    function closeBitmap(bmp) {
      if (bmp && typeof bmp.close === 'function') {
        try { bmp.close(); } catch (_e) {}
      }
    }

    function putCache(idx, bmp) {
      if (destroyed) { closeBitmap(bmp); return; }
      if (cache.has(idx)) {
        var old = cache.get(idx);
        if (old !== bmp) closeBitmap(old);
        cache.delete(idx);
      }
      cache.set(idx, bmp);
      while (cache.size > maxCache) {
        var oldestKey = null;
        var iter = cache.keys();
        var step = iter.next();
        while (!step.done) {
          var k = step.value;
          // Never evict frame 0 or the currently displayed frame.
          if (k !== 0 && k !== lastRequestedIdx && k !== lastPaintedIdx) {
            oldestKey = k;
            break;
          }
          step = iter.next();
        }
        if (oldestKey === null) break;
        closeBitmap(cache.get(oldestKey));
        cache.delete(oldestKey);
      }
    }

    function syncCanvasSize() {
      if (!canvas || !pack) return false;
      var dpr = Math.min((global && global.devicePixelRatio) || 1, 2);
      var cssW = cachedRectW > 1 ? cachedRectW : pack.width;
      var cssH = cachedRectH > 1 ? cachedRectH : pack.height;
      // Cap backing store to pack's native 1280px width on desktop/portrait so drawImage stays <0.3ms.
      var targetW = Math.max(1, Math.min(pack.width, Math.round(cssW * dpr)));
      var targetH = Math.max(1, Math.min(Math.round(pack.width * 2.2), Math.round(cssH * dpr)));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        return true;
      }
      return false;
    }

    function drawBitmapCover(bmp) {
      if (!ctx || !canvas || !bmp) return;
      syncCanvasSize();
      var cw = canvas.width;
      var ch = canvas.height;
      var iw = bmp.width || (pack && pack.width) || cw;
      var ih = bmp.height || (pack && pack.height) || ch;
      if (!cw || !ch || !iw || !ih) return;
      var scale = Math.max(cw / iw, ch / ih);
      var dw = iw * scale;
      var dh = ih * scale;
      var dx = (cw - dw) * 0.5;
      var dy = (ch - dh) * 0.5;
      ctx.drawImage(bmp, dx, dy, dw, dh);
    }

    function decodeFrameFallback(blob) {
      return new Promise(function (resolve, reject) {
        if (!global || typeof global.Image !== 'function' || !global.URL || !global.URL.createObjectURL) {
          reject(new Error('No image decoder available'));
          return;
        }
        var objUrl = global.URL.createObjectURL(blob);
        var img = new global.Image();
        img.decoding = 'async';
        img.onload = function () {
          global.URL.revokeObjectURL(objUrl);
          resolve(img);
        };
        img.onerror = function () {
          global.URL.revokeObjectURL(objUrl);
          reject(new Error('Frame image decode failed'));
        };
        img.src = objUrl;
      });
    }

    function decodeFrame(idx) {
      if (destroyed || !pack || idx < 0 || idx >= pack.count) return Promise.resolve(null);
      if (cache.has(idx)) return Promise.resolve(cache.get(idx));
      var start = pack.offsets[idx];
      var end = pack.offsets[idx + 1];
      var blob = new Blob([pack.bytes.subarray(start, end)], { type: 'image/webp' });
      var p = createBitmapImpl ? createBitmapImpl(blob) : decodeFrameFallback(blob);
      return p.then(function (bmp) {
        if (destroyed) { closeBitmap(bmp); return null; }
        putCache(idx, bmp);
        return bmp;
      });
    }

    function findNearestCached(targetIdx) {
      if (cache.has(targetIdx)) {
        var exact = cache.get(targetIdx);
        cache.delete(targetIdx);
        cache.set(targetIdx, exact);
        return { idx: targetIdx, bmp: exact };
      }
      var bestIdx = -1;
      var bestDist = Infinity;
      cache.forEach(function (_bmp, k) {
        var d = Math.abs(k - targetIdx);
        if (d < bestDist) { bestDist = d; bestIdx = k; }
      });
      return bestIdx >= 0 ? { idx: bestIdx, bmp: cache.get(bestIdx) } : null;
    }

    function pumpQueue() {
      if (destroyed || !pack) return;
      while (activeDecodes < MAX_CONCURRENT_DECODES && pendingQueue.length > 0) {
        // Always prioritize the frame closest to lastRequestedIdx.
        var bestPos = 0;
        var bestDist = Math.abs(pendingQueue[0] - lastRequestedIdx);
        for (var i = 1; i < pendingQueue.length; i++) {
          var d = Math.abs(pendingQueue[i] - lastRequestedIdx);
          if (d < bestDist) { bestDist = d; bestPos = i; }
        }
        var idx = pendingQueue.splice(bestPos, 1)[0];
        if (cache.has(idx) || inflight.has(idx)) continue;
        inflight.add(idx);
        activeDecodes++;
        (function (frameIdx) {
          decodeFrame(frameIdx).then(function (bmp) {
            inflight.delete(frameIdx);
            activeDecodes--;
            if (destroyed || !bmp) { pumpQueue(); return; }
            if (!lastHidden && (frameIdx === lastRequestedIdx || Math.abs(frameIdx - lastRequestedIdx) < Math.abs(lastPaintedIdx - lastRequestedIdx))) {
              drawBitmapCover(bmp);
              lastPaintedIdx = frameIdx;
            }
            pumpQueue();
          }).catch(function () {
            inflight.delete(frameIdx);
            activeDecodes--;
            pumpQueue();
          });
        })(idx);
      }
    }

    function enqueue(idx) {
      if (!pack || idx < 0 || idx >= pack.count) return;
      if (cache.has(idx) || inflight.has(idx)) return;
      if (pendingQueue.indexOf(idx) === -1) pendingQueue.push(idx);
    }

    function render(u, opacity, hidden) {
      lastU = clamp01(u);
      lastOpacity = opacity;
      lastHidden = !!hidden;
      if (!canvas) return false;
      if (lastHidden) {
        if (!canvas.hidden) {
          canvas.hidden = true;
          canvas.style.opacity = '0';
        }
        return ready;
      }
      if (!ready || !pack) return false;
      if (canvas.hidden) canvas.hidden = false;
      canvas.style.opacity = Number(opacity).toFixed(4);
      var targetIdx = Math.round(lastU * (pack.count - 1));
      if (targetIdx !== lastRequestedIdx) {
        scrollDir = targetIdx > lastRequestedIdx ? 1 : -1;
        lastRequestedIdx = targetIdx;
      }
      var hit = findNearestCached(targetIdx);
      if (hit && hit.idx !== lastPaintedIdx) {
        drawBitmapCover(hit.bmp);
        lastPaintedIdx = hit.idx;
      }
      // Queue exact target + directional lookahead so continuous scrubbing stays 100% cache-hot.
      enqueue(targetIdx);
      enqueue(targetIdx + scrollDir);
      enqueue(targetIdx + scrollDir * 2);
      enqueue(targetIdx + scrollDir * 3);
      enqueue(targetIdx + scrollDir * 4);
      enqueue(targetIdx - scrollDir);
      if (pendingQueue.length > 16) {
        pendingQueue.sort(function (a, b) {
          if (a === targetIdx) return -1;
          if (b === targetIdx) return 1;
          return Math.abs(a - targetIdx) - Math.abs(b - targetIdx);
        });
        pendingQueue.length = 16;
      }
      pumpQueue();
      return true;
    }

    function resize() {
      if (!resizeObserver) measureCanvasRect();
      if (!ready || !pack || lastHidden) return;
      var hit = findNearestCached(lastRequestedIdx);
      if (hit) {
        syncCanvasSize();
        drawBitmapCover(hit.bmp);
        lastPaintedIdx = hit.idx;
      }
    }

    function start() {
      if (!fetchImpl || !url || !ctx) { failed = true; return Promise.resolve(false); }
      var init = abortController ? { signal: abortController.signal } : undefined;
      return fetchImpl(url, init)
        .then(function (resp) {
          if (!resp || !resp.ok) throw new Error('HTTP ' + (resp ? resp.status : 'err'));
          return resp.arrayBuffer();
        })
        .then(function (buf) {
          if (destroyed) return false;
          pack = parsePack(buf);
          var firstIdx = Math.round(lastU * (pack.count - 1));
          lastRequestedIdx = firstIdx;
          return decodeFrame(firstIdx).then(function (bmp) {
            if (destroyed || !bmp) return false;
            ready = true;
            if (!lastHidden) {
              canvas.hidden = false;
              canvas.style.opacity = Number(lastOpacity).toFixed(4);
              drawBitmapCover(bmp);
              lastPaintedIdx = firstIdx;
            }
            // Pre-warm first 12 frames ahead so the very first swipe is 100% instantaneous.
            for (var k = 1; k <= 12; k++) enqueue(Math.min(pack.count - 1, firstIdx + k));
            if (firstIdx !== 0) enqueue(0);
            pumpQueue();
            scheduleKeyframeWarmup();
            if (onReady) onReady();
            return true;
          });
        })
        .catch(function () {
          failed = true;
          return false;
        });
    }

    var readyPromise = start();

    return {
      ready: readyPromise,
      isReady: function () { return ready; },
      hasFailed: function () { return failed; },
      render: render,
      resize: resize,
      state: function () {
        return {
          ready: ready,
          failed: failed,
          count: pack ? pack.count : 0,
          requestedIdx: lastRequestedIdx,
          paintedIdx: lastPaintedIdx,
          cacheSize: cache.size
        };
      },
      destroy: function () {
        destroyed = true;
        cancelIdleWarmup();
        if (resizeObserver) {
          try { resizeObserver.disconnect(); } catch (_e) {}
          resizeObserver = null;
        }
        pendingQueue.length = 0;
        if (abortController) {
          try { abortController.abort(); } catch (_e) {}
        }
        cache.forEach(closeBitmap);
        cache.clear();
        inflight.clear();
      }
    };
  }

  return Object.freeze({ create: create, parsePack: parsePack });
});
