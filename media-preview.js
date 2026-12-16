/* WARDROBE — small transparent media derivatives.
 *
 * Originals remain the transport/source-of-truth bytes. This module creates a cached,
 * same-origin preview only for visual surfaces: it downsizes the image, removes the
 * near-white region connected to the outer edge, and encodes a compact alpha WebP. A
 * white shirt or a white logo in the interior is never removed because it is not connected
 * to the image edge. If a browser cannot decode or encode the derivative, callers keep the
 * original URL rather than replacing a real image with a placeholder.
 */
(function (global, factory) {
  var api = factory(global || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (global) global.WardrobeMediaPreview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (global) {
  'use strict';

  var DEFAULTS = Object.freeze({
    maxEdge: 640,
    whiteThreshold: 238,
    whiteChroma: 18,
    featherAlpha: 150,
    quality: 0.84,
    removeBackground: true,
    removePureWhiteHoles: false,
    minHoleArea: 24,
    softEdge: false,
    defringe: false
  });
  var cache = new Map();

  function clamp(value, lo, hi) {
    return value < lo ? lo : value > hi ? hi : value;
  }

  function options(value) {
    value = value || {};
    var rawFeather = value.featherAlpha === undefined || value.featherAlpha === null
      ? DEFAULTS.featherAlpha
      : Number(value.featherAlpha);
    var featherAlpha = Number.isFinite(rawFeather) ? clamp(rawFeather, 0, 255) : DEFAULTS.featherAlpha;
    var rawMinHole = value.minHoleArea === undefined || value.minHoleArea === null
      ? DEFAULTS.minHoleArea
      : Number(value.minHoleArea);
    var minHoleArea = Number.isFinite(rawMinHole) ? Math.max(1, Math.round(rawMinHole)) : DEFAULTS.minHoleArea;
    var softEdge = Boolean(value.softEdge);
    var defringe = value.defringe !== undefined ? Boolean(value.defringe) : softEdge;
    return {
      maxEdge: clamp(Number(value.maxEdge) || DEFAULTS.maxEdge, 64, 1600),
      whiteThreshold: clamp(Number(value.whiteThreshold) || DEFAULTS.whiteThreshold, 200, 255),
      whiteChroma: value.whiteChroma === undefined || value.whiteChroma === null
        ? DEFAULTS.whiteChroma
        : clamp(Number(value.whiteChroma), 0, 64),
      featherAlpha: featherAlpha,
      quality: clamp(Number(value.quality) || DEFAULTS.quality, 0.4, 1),
      removeBackground: value.removeBackground !== false,
      removePureWhiteHoles: Boolean(value.removePureWhiteHoles),
      minHoleArea: minHoleArea,
      softEdge: softEdge,
      defringe: defringe
    };
  }

  function nearWhite(data, index, opts) {
    var alpha = data[index + 3];
    var red = data[index];
    var green = data[index + 1];
    var blue = data[index + 2];
    return alpha > 0 && red >= opts.whiteThreshold && green >= opts.whiteThreshold &&
      blue >= opts.whiteThreshold && Math.max(red, green, blue) - Math.min(red, green, blue) <= opts.whiteChroma;
  }

  function isPureWhiteCore(data, index) {
    var alpha = data[index + 3];
    if (alpha <= 0) return false;
    var r = data[index];
    var g = data[index + 1];
    var b = data[index + 2];
    if (r < 246 || g < 246 || b < 246) return false;
    var hi = r > g ? (r > b ? r : b) : (g > b ? g : b);
    var lo = r < g ? (r < b ? r : b) : (g < b ? g : b);
    return (hi - lo) <= 8;
  }

  /* Pure pixel operation: useful in tests and independent of Canvas APIs. */
  function removeEdgeBackground(imageData, settings) {
    if (!imageData || !imageData.data || !imageData.width || !imageData.height) {
      throw new TypeError('imageData must contain width, height and data');
    }
    var opts = options(settings);
    var width = imageData.width;
    var height = imageData.height;
    var total = width * height;
    var data = imageData.data;
    var visited = new Uint8Array(total);
    var queue = new Int32Array(total);
    var head = 0;
    var tail = 0;
    var bgSumR = 0;
    var bgSumG = 0;
    var bgSumB = 0;
    function enqueue(x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      var offset = y * width + x;
      if (visited[offset] || !nearWhite(data, offset * 4, opts)) return;
      visited[offset] = 1;
      queue[tail++] = offset;
    }
    for (var x = 0; x < width; x++) { enqueue(x, 0); enqueue(x, height - 1); }
    for (var y = 1; y < height - 1; y++) { enqueue(0, y); enqueue(width - 1, y); }
    while (head < tail) {
      var point = queue[head++];
      var p4 = point * 4;
      bgSumR += data[p4];
      bgSumG += data[p4 + 1];
      bgSumB += data[p4 + 2];
      var px = point % width;
      var py = (point - px) / width;
      enqueue(px - 1, py); enqueue(px + 1, py); enqueue(px, py - 1); enqueue(px, py + 1);
    }
    var bgR = tail > 0 ? bgSumR / tail : 255;
    var bgG = tail > 0 ? bgSumG / tail : 255;
    var bgB = tail > 0 ? bgSumB / tail : 255;
    for (var index = 0; index < total; index++) {
      if (!visited[index]) continue;
      data[index * 4 + 3] = 0;
    }

    /* Optional interior pure-white studio hole removal: removes flat #FFFFFF
     * pockets trapped between arms/hands and torso/jeans without touching shaded
     * white shirts, collars, eyes, teeth, or small chest logos. */
    if (opts.removePureWhiteHoles && tail > 0) {
      var checked = new Uint8Array(total);
      var comp = new Int32Array(total);
      var fringeA = [];
      var fringeB = [];
      for (var i = 0; i < total; i++) {
        if (visited[i] || checked[i] || !isPureWhiteCore(data, i * 4)) continue;
        var cHead = 0;
        var cTail = 0;
        var sumLum = 0;
        var sumLumSq = 0;
        checked[i] = 1;
        comp[cTail++] = i;
        while (cHead < cTail) {
          var cur = comp[cHead++];
          var cp = cur * 4;
          var lum = 0.299 * data[cp] + 0.587 * data[cp + 1] + 0.114 * data[cp + 2];
          sumLum += lum;
          sumLumSq += lum * lum;
          var cx = cur % width;
          var cy = (cur - cx) / width;
          if (cx > 0) {
            var nl = cur - 1;
            if (!visited[nl] && !checked[nl] && isPureWhiteCore(data, nl * 4)) { checked[nl] = 1; comp[cTail++] = nl; }
          }
          if (cx + 1 < width) {
            var nr = cur + 1;
            if (!visited[nr] && !checked[nr] && isPureWhiteCore(data, nr * 4)) { checked[nr] = 1; comp[cTail++] = nr; }
          }
          if (cy > 0) {
            var nu = cur - width;
            if (!visited[nu] && !checked[nu] && isPureWhiteCore(data, nu * 4)) { checked[nu] = 1; comp[cTail++] = nu; }
          }
          if (cy + 1 < height) {
            var nd = cur + width;
            if (!visited[nd] && !checked[nd] && isPureWhiteCore(data, nd * 4)) { checked[nd] = 1; comp[cTail++] = nd; }
          }
        }
        if (cTail < opts.minHoleArea) continue;
        var meanLum = sumLum / cTail;
        var variance = Math.max(0, sumLumSq / cTail - meanLum * meanLum);
        if (meanLum < 250 || variance >= 16) continue;
        fringeA.length = 0;
        for (var k = 0; k < cTail; k++) {
          var hiIdx = comp[k];
          visited[hiIdx] = 1;
          data[hiIdx * 4 + 3] = 0;
          fringeA.push(hiIdx);
        }
        /* Clear the 1-2px near-white anti-aliased fringe immediately bordering the hole. */
        for (var step = 0; step < 2 && fringeA.length > 0; step++) {
          fringeB.length = 0;
          for (var fi = 0; fi < fringeA.length; fi++) {
            var fp = fringeA[fi];
            var fx = fp % width;
            var fy = (fp - fx) / width;
            if (fx > 0) {
              var fl = fp - 1;
              if (!visited[fl] && nearWhite(data, fl * 4, opts)) { visited[fl] = 1; data[fl * 4 + 3] = 0; fringeB.push(fl); }
            }
            if (fx + 1 < width) {
              var fr = fp + 1;
              if (!visited[fr] && nearWhite(data, fr * 4, opts)) { visited[fr] = 1; data[fr * 4 + 3] = 0; fringeB.push(fr); }
            }
            if (fy > 0) {
              var fu = fp - width;
              if (!visited[fu] && nearWhite(data, fu * 4, opts)) { visited[fu] = 1; data[fu * 4 + 3] = 0; fringeB.push(fu); }
            }
            if (fy + 1 < height) {
              var fd = fp + width;
              if (!visited[fd] && nearWhite(data, fd * 4, opts)) { visited[fd] = 1; data[fd * 4 + 3] = 0; fringeB.push(fd); }
            }
          }
          var swap = fringeA;
          fringeA = fringeB;
          fringeB = swap;
        }
      }
    }

    if (opts.softEdge || opts.defringe) {
      applySoftEdgeAndDefringe(data, visited, width, height, bgR, bgG, bgB, opts);
      return imageData;
    }

    /* Legacy 1-px feather path preserved when softEdge/defringe are off. */
    for (var row = 1; row < height - 1; row++) {
      for (var column = 1; column < width - 1; column++) {
        var current = row * width + column;
        if (visited[current]) continue;
        var nearRemoved = visited[current - 1] || visited[current + 1] ||
          visited[current - width] || visited[current + width];
        if (nearRemoved && nearWhite(data, current * 4, opts)) data[current * 4 + 3] = opts.featherAlpha;
      }
    }
    return imageData;
  }

  function applySoftEdgeAndDefringe(data, visited, width, height, bgR, bgG, bgB, opts) {
    var total = width * height;
    var ring = new Uint8Array(total);
    var orig = new Uint8Array(data.length);
    orig.set(data);

    for (var i = 0; i < total; i++) {
      ring[i] = (visited[i] || data[i * 4 + 3] === 0) ? 0 : 3;
    }
    var ring1List = [];
    for (var y = 0; y < height; y++) {
      var rowOff = y * width;
      for (var x = 0; x < width; x++) {
        var idx = rowOff + x;
        if (ring[idx] === 0) continue;
        var touchesBg = (x > 0 && ring[idx - 1] === 0) ||
          (x + 1 < width && ring[idx + 1] === 0) ||
          (y > 0 && ring[idx - width] === 0) ||
          (y + 1 < height && ring[idx + width] === 0);
        if (touchesBg) {
          ring[idx] = 1;
          ring1List.push(idx);
        }
      }
    }
    var ring2List = [];
    for (var y2 = 0; y2 < height; y2++) {
      var rowOff2 = y2 * width;
      for (var x2 = 0; x2 < width; x2++) {
        var idx2 = rowOff2 + x2;
        if (ring[idx2] !== 3) continue;
        var touchesR1 = (x2 > 0 && ring[idx2 - 1] === 1) ||
          (x2 + 1 < width && ring[idx2 + 1] === 1) ||
          (y2 > 0 && ring[idx2 - width] === 1) ||
          (y2 + 1 < height && ring[idx2 + width] === 1);
        if (touchesR1) {
          ring[idx2] = 2;
          ring2List.push(idx2);
        }
      }
    }

    function sampleInterior(px, py, minRefRing) {
      for (var rad = 1; rad <= 2; rad++) {
        var sfR = 0, sfG = 0, sfB = 0, scnt = 0;
        var afR = 0, afG = 0, afB = 0, acnt = 0;
        var yLo = py - rad < 0 ? 0 : py - rad;
        var yHi = py + rad >= height ? height - 1 : py + rad;
        var xLo = px - rad < 0 ? 0 : px - rad;
        var xHi = px + rad >= width ? width - 1 : px + rad;
        for (var ny = yLo; ny <= yHi; ny++) {
          var nRow = ny * width;
          for (var nx = xLo; nx <= xHi; nx++) {
            var nIdx = nRow + nx;
            if (ring[nIdx] < minRefRing) continue;
            var np = nIdx * 4;
            var nr = orig[np], ng = orig[np + 1], nb = orig[np + 2];
            afR += nr; afG += ng; afB += nb; acnt++;
            var dr = nr - bgR, dg = ng - bgG, db = nb - bgB;
            if (dr * dr + dg * dg + db * db >= 2304) {
              sfR += nr; sfG += ng; sfB += nb; scnt++;
            }
          }
        }
        if (scnt > 0) return { r: sfR / scnt, g: sfG / scnt, b: sfB / scnt, count: scnt };
        if (acnt > 0 && rad === 2) return { r: afR / acnt, g: afG / acnt, b: afB / acnt, count: acnt };
      }
      return { r: 0, g: 0, b: 0, count: 0 };
    }

    function refineRing(list, minRefRing, isRing2) {
      for (var li = 0; li < list.length; li++) {
        var cur = list[li];
        var px = cur % width;
        var py = (cur - px) / width;
        var hasSemiR1 = true;
        if (isRing2) {
          hasSemiR1 = (px > 0 && ring[cur - 1] === 1 && data[(cur - 1) * 4 + 3] < 235) ||
            (px + 1 < width && ring[cur + 1] === 1 && data[(cur + 1) * 4 + 3] < 235) ||
            (py > 0 && ring[cur - width] === 1 && data[(cur - width) * 4 + 3] < 235) ||
            (py + 1 < height && ring[cur + width] === 1 && data[(cur + width) * 4 + 3] < 235);
        }
        var p = cur * 4;
        var cr = orig[p], cg = orig[p + 1], cb = orig[p + 2];
        var oa = data[p + 3];
        var cR = cr - bgR, cG = cg - bgG, cB = cb - bgB;
        var distBg = Math.sqrt(cR * cR + cG * cG + cB * cB);
        if (isRing2 && !hasSemiR1 && distBg >= 95) continue;

        var ref = sampleInterior(px, py, minRefRing);
        var useProj = false;
        var alphaF = 1;
        if (ref.count > 0) {
          var vR = ref.r - bgR, vG = ref.g - bgG, vB = ref.b - bgB;
          var vLenSq = vR * vR + vG * vG + vB * vB;
          var vLen = Math.sqrt(vLenSq);
          var minVLen = isRing2 ? (hasSemiR1 ? 52 : 130) : 38;
          if (vLen >= minVLen) {
            var proj = (cR * vR + cG * vG + cB * vB) / vLenSq;
            var tc = clamp(proj, 0, 1);
            var pR = cR - tc * vR, pG = cG - tc * vG, pB = cB - tc * vB;
            var perp = Math.sqrt(pR * pR + pG * pG + pB * pB);
            var maxPerp = isRing2 ? (hasSemiR1 ? 38 : 30) : 46;
            if (perp <= maxPerp) {
              useProj = true;
              if (isRing2) {
                var cap = hasSemiR1 ? 0.92 : 0.45;
                if (proj < 0.08) alphaF = 0;
                else if (proj < cap) alphaF = proj;
                else continue;
              } else {
                if (proj < 0.05) alphaF = 0;
                else if (proj > 0.97) alphaF = 1;
                else alphaF = proj;
              }
            } else if (isRing2) {
              continue;
            } else {
              alphaF = clamp((distBg - 14) / 131, 0.04, 1);
            }
          } else {
            if (isRing2) continue;
            alphaF = clamp((distBg - 8) / 26, 0.04, 1);
          }
        } else {
          if (isRing2) continue;
          alphaF = clamp((distBg - 14) / 166, 0.04, 1);
        }

        var newA = opts.softEdge ? Math.round(oa * alphaF) : oa;
        if (opts.softEdge) data[p + 3] = newA;

        if (opts.defringe && newA > 0 && newA < 252 && alphaF < 0.99) {
          var nr, ng, nb;
          if (alphaF < 0.28 && useProj) {
            nr = ref.r; ng = ref.g; nb = ref.b;
          } else {
            var ae = alphaF > 0.25 ? alphaF : 0.25;
            var ur = clamp((cr - (1 - alphaF) * bgR) / ae, 0, 255);
            var ug = clamp((cg - (1 - alphaF) * bgG) / ae, 0, 255);
            var ub = clamp((cb - (1 - alphaF) * bgB) / ae, 0, 255);
            if (useProj) {
              nr = ur * 0.72 + ref.r * 0.28;
              ng = ug * 0.72 + ref.g * 0.28;
              nb = ub * 0.72 + ref.b * 0.28;
            } else {
              nr = ur; ng = ug; nb = ub;
            }
          }
          data[p] = Math.round(clamp(nr, 0, 255));
          data[p + 1] = Math.round(clamp(ng, 0, 255));
          data[p + 2] = Math.round(clamp(nb, 0, 255));
        }
      }
    }

    refineRing(ring1List, 2, false);
    refineRing(ring2List, 3, true);
  }

  function blobFromCanvas(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      if (!canvas || typeof canvas.toBlob !== 'function') return reject(new Error('Canvas encoding unavailable'));
      canvas.toBlob(function (blob) {
        blob ? resolve(blob) : reject(new Error('Preview encoding failed'));
      }, type, quality);
    });
  }

  async function decode(blob) {
    var decoder = global.createImageBitmap;
    if (typeof decoder !== 'function') throw new Error('Image decoding unavailable');
    try { return await decoder(blob, { imageOrientation: 'from-image' }); }
    catch (_) { return decoder(blob); }
  }

  async function fromBlob(blob, settings) {
    if (!blob || !String(blob.type || '').toLowerCase().startsWith('image/')) return null;
    var opts = options(settings);
    var bitmap = await decode(blob);
    var scale = Math.min(1, opts.maxEdge / Math.max(bitmap.width, bitmap.height));
    var width = Math.max(1, Math.round(bitmap.width * scale));
    var height = Math.max(1, Math.round(bitmap.height * scale));
    var canvas = global.document && global.document.createElement('canvas');
    if (!canvas) { bitmap.close?.(); throw new Error('Canvas unavailable'); }
    canvas.width = width; canvas.height = height;
    var context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!context) { bitmap.close?.(); throw new Error('Canvas unavailable'); }
    context.clearRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    if (opts.removeBackground) {
      var pixels = context.getImageData(0, 0, width, height);
      var cutoutOpts = Object.assign({}, opts, {
        softEdge: settings && settings.softEdge !== undefined ? opts.softEdge : true,
        defringe: settings && settings.defringe !== undefined ? opts.defringe : true,
        removePureWhiteHoles: settings && settings.removePureWhiteHoles !== undefined ? opts.removePureWhiteHoles : true
      });
      removeEdgeBackground(pixels, cutoutOpts);
      context.putImageData(pixels, 0, 0);
    }
    var output;
    try { output = await blobFromCanvas(canvas, 'image/webp', opts.quality); }
    catch (_) { output = await blobFromCanvas(canvas, 'image/png'); }
    canvas.width = 1; canvas.height = 1;
    var url = global.URL && global.URL.createObjectURL ? global.URL.createObjectURL(output) : '';
    return { url: url, blob: output, width: width, height: height };
  }

  async function fromUrl(url, settings) {
    var opts = options(settings);
    var source = String(url || '');
    if (!source) return null;
    var key = source + '|' + (opts.removeBackground ? 'cutout' : 'thumb');
    if (cache.has(key)) return cache.get(key);
    var task = (async function () {
      var response = await global.fetch(source, { credentials: 'same-origin', cache: 'force-cache' });
      if (!response.ok) throw new Error('Preview source unavailable');
      return fromBlob(await response.blob(), opts);
    })().catch(function () { return null; });
    cache.set(key, task);
    return task;
  }

  function forget(url) {
    var key = String(url || '');
    var entry = cache.get(key);
    cache.delete(key);
    Promise.resolve(entry).then(function (value) {
      if (value && value.url && global.URL && global.URL.revokeObjectURL) global.URL.revokeObjectURL(value.url);
    });
  }

  return Object.freeze({
    defaults: DEFAULTS,
    nearWhite: nearWhite,
    removeEdgeBackground: removeEdgeBackground,
    fromBlob: fromBlob,
    fromUrl: fromUrl,
    forget: forget
  });
});
