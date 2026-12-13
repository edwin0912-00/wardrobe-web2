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
    var maxCache = Math.max(8, Number(options.maxCache) || 28);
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
      var rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      var dpr = Math.min((global && global.devicePixelRatio) || 1, 2);
      var cssW = rect && rect.width > 1 ? rect.width : pack.width;
      var cssH = rect && rect.height > 1 ? rect.height : pack.height;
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
      if (pendingQueue.length > 16) pendingQueue.length = 16;
      pumpQueue();
      return true;
    }

    function resize() {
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
