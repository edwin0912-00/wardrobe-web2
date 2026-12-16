import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import preview from '../media-preview.js';

function createImage(width, height, fill = [255, 255, 255, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    data[p] = fill[0];
    data[p + 1] = fill[1];
    data[p + 2] = fill[2];
    data[p + 3] = fill[3];
  }
  return { width, height, data };
}

function setPixel(img, x, y, rgba) {
  const p = (y * img.width + x) * 4;
  img.data[p] = rgba[0];
  img.data[p + 1] = rgba[1];
  img.data[p + 2] = rgba[2];
  img.data[p + 3] = rgba[3];
}

function getPixel(img, x, y) {
  const p = (y * img.width + x) * 4;
  return [img.data[p], img.data[p + 1], img.data[p + 2], img.data[p + 3]];
}

function fillRect(img, x0, y0, x1, y1, rgba) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      setPixel(img, x, y, rgba);
    }
  }
}

function extractFunctionSource(html, fnName) {
  const start = html.indexOf(`function ${fnName}(`);
  assert.ok(start >= 0, `Could not find function ${fnName}`);
  let braceStart = html.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < html.length; i++) {
    const ch = html[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces for function ${fnName}`);
}

test('removes trapped pure-white triangle pocket between arm and jeans when removePureWhiteHoles is enabled', () => {
  const img = createImage(48, 48, [255, 255, 255, 255]);
  const denim = [32, 58, 102, 255];
  const skin = [212, 166, 136, 255];

  // Upper hoodie/shoulder bridge connecting arm & torso across top (y=6..11)
  fillRect(img, 8, 6, 36, 11, [26, 54, 38, 255]);
  // Dark denim jeans body (x=22..36, y=12..42)
  fillRect(img, 22, 12, 36, 42, denim);
  // Skin-tone arm down the left side (x=8..13, y=12..34), touching jeans at bottom wrist (x=13..22, y=31..34)
  fillRect(img, 8, 12, 13, 34, skin);
  fillRect(img, 13, 31, 22, 34, skin);

  // Enclosed pure-white triangle/pocket between arm (x=14..21) and jeans (y=12..30) -> 8x19 = 152 px
  assert.deepEqual(getPixel(img, 17, 20), [255, 255, 255, 255]);

  preview.removeEdgeBackground(img, {
    whiteThreshold: 238,
    whiteChroma: 18,
    featherAlpha: 0,
    removePureWhiteHoles: true,
    softEdge: true,
    defringe: true,
  });

  // Outer studio white removed
  assert.equal(getPixel(img, 0, 0)[3], 0, 'outer border background must be transparent');
  // Trapped pure-white pocket between arm and jeans completely removed
  assert.equal(getPixel(img, 17, 20)[3], 0, 'enclosed pure-white pocket between arm and jeans must be alpha === 0');
  assert.equal(getPixel(img, 15, 14)[3], 0, 'upper trapped pocket must be alpha === 0');
  assert.equal(getPixel(img, 20, 29)[3], 0, 'lower trapped pocket must be alpha === 0');
  // Denim jeans and skin arm interior remain fully opaque
  assert.equal(getPixel(img, 29, 25)[3], 255, 'denim interior must remain opaque');
  assert.equal(getPixel(img, 10, 22)[3], 255, 'skin arm interior must remain opaque');
});

test('computes smooth intermediate alpha and defringes white halo on anti-aliased boundary pixels', () => {
  const img = createImage(20, 20, [255, 255, 255, 255]);
  const darkDenim = [28, 42, 74, 255];
  // Solid denim core at x=6..14, y=6..14
  fillRect(img, 6, 6, 14, 14, darkDenim);
  // Anti-aliased 40%-opaque boundary column on left edge (x=5, y=6..14): 0.4 * denim + 0.6 * white
  const blended = [
    Math.round(0.4 * 28 + 0.6 * 255), // 164
    Math.round(0.4 * 42 + 0.6 * 255), // 170
    Math.round(0.4 * 74 + 0.6 * 255), // 183
    255,
  ];
  fillRect(img, 5, 6, 5, 14, blended);

  // Also add a neutral grey-blended pixel on right boundary (x=15, y=10)
  const greyBlend = [185, 185, 185, 255];
  setPixel(img, 15, 10, greyBlend);

  preview.removeEdgeBackground(img, {
    whiteThreshold: 238,
    whiteChroma: 18,
    featherAlpha: 0,
    removePureWhiteHoles: true,
    softEdge: true,
    defringe: true,
  });

  const leftPx = getPixel(img, 5, 10);
  assert.ok(leftPx[3] > 0 && leftPx[3] < 255, `expected smooth intermediate alpha on blended denim edge, got ${leftPx[3]}`);
  assert.ok(leftPx[3] >= 70 && leftPx[3] <= 135, `expected ~40% alpha (~102), got ${leftPx[3]}`);
  assert.ok(leftPx[0] < blended[0] - 40, `expected defringed red < ${blended[0] - 40}, got ${leftPx[0]}`);
  assert.ok(leftPx[1] < blended[1] - 40, `expected defringed green < ${blended[1] - 40}, got ${leftPx[1]}`);
  assert.ok(leftPx[2] < blended[2] - 40, `expected defringed blue < ${blended[2] - 40}, got ${leftPx[2]}`);

  const rightPx = getPixel(img, 15, 10);
  assert.ok(rightPx[3] > 0 && rightPx[3] < 255, `expected smooth intermediate alpha on grey boundary pixel, got ${rightPx[3]}`);
  assert.ok(rightPx[0] < greyBlend[0], `expected defringed grey pixel darker than ${greyBlend[0]}, got ${rightPx[0]}`);

  // Deep interior stays opaque and untouched
  assert.deepEqual(getPixel(img, 10, 10), darkDenim);
});

test('preserves shaded off-white shirt interior (RGB 232..242 with variance) at full opacity', () => {
  const img = createImage(40, 40, [255, 255, 255, 255]);
  // Dark blazer lapel framing a shaded off-white shirt interior
  fillRect(img, 6, 6, 33, 33, [30, 32, 36, 255]);
  for (let y = 10; y <= 29; y++) {
    for (let x = 12; x <= 27; x++) {
      // Natural cloth shading across RGB 232..242 with subtle warm fold variance
      const shade = 232 + ((x * 3 + y * 5) % 11);
      setPixel(img, x, y, [shade, shade - 1, shade - 3, 255]);
    }
  }
  // Small specular shirt highlight (< 24 px, e.g. 3x3 = 9 px)
  fillRect(img, 18, 16, 20, 18, [252, 252, 252, 255]);

  preview.removeEdgeBackground(img, {
    whiteThreshold: 238,
    whiteChroma: 18,
    featherAlpha: 0,
    removePureWhiteHoles: true,
    softEdge: true,
    defringe: true,
  });

  // Outer white removed
  assert.equal(getPixel(img, 1, 1)[3], 0);
  // Every pixel of the shaded off-white shirt interior stays fully opaque
  for (let y = 10; y <= 29; y++) {
    for (let x = 12; x <= 27; x++) {
      assert.equal(getPixel(img, x, y)[3], 255, `off-white shirt pixel (${x},${y}) must remain opaque`);
    }
  }
});

test('keeps default removeEdgeBackground backward compatible (enclosed white stays opaque unless opt-in)', () => {
  const img = createImage(24, 24, [255, 255, 255, 255]);
  fillRect(img, 4, 4, 19, 19, [20, 20, 20, 255]);
  fillRect(img, 7, 7, 16, 16, [255, 255, 255, 255]); // 100px enclosed white

  preview.removeEdgeBackground(img);
  assert.equal(getPixel(img, 0, 0)[3], 0);
  assert.equal(getPixel(img, 11, 11)[3], 255, 'default call must preserve interior white when removePureWhiteHoles is false');
});

test('master-cutout.js enables studio hole removal, softEdge, and defringe while preserving cache contract', async () => {
  const src = await readFile(new URL('../master-cutout.js', import.meta.url), 'utf8');
  assert.match(src, /CACHE_NAME = 'wardrobe-cutout-native-v2'/);
  assert.match(src, /removeEdgeBackground\(pixels,/);
  assert.match(src, /removePureWhiteHoles:\s*true/);
  assert.match(src, /softEdge:\s*true/);
  assert.match(src, /defringe:\s*true/);
});

test('tier0.html and tier1.html bump MAX_UPLOAD_DIM to 1024, fix effBg soft edge, remove interior white holes, and defringe', async () => {
  const [tier0, tier1] = await Promise.all([
    readFile(new URL('../b/rack/tier0.html', import.meta.url), 'utf8'),
    readFile(new URL('../b/rack/tier1.html', import.meta.url), 'utf8'),
  ]);

  assert.match(tier0, /const MAX_UPLOAD_DIM = 1024;/);
  assert.match(tier1, /const MAX_UPLOAD_DIM = 1024;/);

  const tier0FnSrc = extractFunctionSource(tier0, 'floodFillWhiteBg');
  const tier1FnSrc = extractFunctionSource(tier1, 'floodFillNearWhiteBackground');

  // Verify the soft-edge pass uses effBgR/effBgG/effBgB (not raw bgR/bgG/bgB)
  assert.doesNotMatch(tier0FnSrc, /d\[p\]\s*-\s*bgR/);
  assert.doesNotMatch(tier1FnSrc, /data\[p\]\s*-\s*bgR/);
  assert.match(tier0FnSrc, /effBgR/);
  assert.match(tier1FnSrc, /effBgR/);

  const tier0Ctx = vm.createContext({
    clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
    Uint8Array,
    Int32Array,
    Math,
  });
  vm.runInContext(tier0FnSrc, tier0Ctx);

  const tier1Ctx = vm.createContext({
    Uint8Array,
    Int32Array,
    Math,
  });
  vm.runInContext(tier1FnSrc, tier1Ctx);

  const buildGarmentScene = () => {
    const img = createImage(64, 64, [255, 255, 255, 255]);
    const denim = [30, 56, 98, 255];
    const skin = [210, 165, 134, 255];
    // Touch bottom border at center (simulates cropped jeans touching border, exercising effBg path)
    fillRect(img, 14, 10, 48, 16, [25, 48, 36, 255]);
    fillRect(img, 28, 16, 48, 63, denim);
    fillRect(img, 14, 16, 19, 44, skin);
    fillRect(img, 19, 40, 28, 44, skin);
    // Trapped pure-white pocket at x=20..27, y=17..39 (8x23 = 184 px)
    // Anti-aliased boundary strip along right edge of jeans (x=49, y=20..50): 40% denim + 60% white
    const blended = [
      Math.round(0.4 * 30 + 0.6 * 255),
      Math.round(0.4 * 56 + 0.6 * 255),
      Math.round(0.4 * 98 + 0.6 * 255),
      255,
    ];
    fillRect(img, 49, 20, 49, 50, blended);
    // Shaded off-white interior pocket detail inside denim (x=33..42, y=24..34)
    for (let y = 24; y <= 34; y++) {
      for (let x = 33; x <= 42; x++) {
        const v = 232 + ((x * 5 + y * 3) % 10);
        setPixel(img, x, y, [v, v - 1, v - 3, 255]);
      }
    }
    return { img, blended };
  };

  for (const [label, runFn] of [
    ['tier0', (img) => tier0Ctx.floodFillWhiteBg(img, img.width, img.height)],
    ['tier1', (img) => tier1Ctx.floodFillNearWhiteBackground(img.data, img.width, img.height)],
  ]) {
    const { img, blended } = buildGarmentScene();
    runFn(img);

    assert.equal(getPixel(img, 0, 0)[3], 0, `${label}: outer white corner must become transparent`);
    assert.equal(getPixel(img, 23, 28)[3], 0, `${label}: trapped pure-white pocket between arm & jeans must become transparent`);
    assert.equal(getPixel(img, 38, 45)[3], 255, `${label}: denim interior must stay opaque`);
    assert.equal(getPixel(img, 37, 29)[3], 255, `${label}: shaded off-white interior detail must stay opaque`);

    const edgePx = getPixel(img, 49, 35);
    assert.ok(edgePx[3] > 0 && edgePx[3] < 255, `${label}: anti-aliased boundary must have intermediate alpha, got ${edgePx[3]}`);
    assert.ok(edgePx[0] < blended[0] - 40, `${label}: defringed edge red must drop sharply from ${blended[0]}, got ${edgePx[0]}`);
    assert.ok(edgePx[1] < blended[1] - 40, `${label}: defringed edge green must drop sharply from ${blended[1]}, got ${edgePx[1]}`);
  }
});
