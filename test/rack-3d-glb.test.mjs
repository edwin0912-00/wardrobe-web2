import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import {
  CATEGORY_DIMENSIONS,
  CATEGORY_MOUNT_TYPE,
  GARMENT_CATEGORIES,
  STUDIO_GARMENTS,
  getMountTypeForCategory,
  getPhysicalDimensionsForCategory,
  inferGarmentProfile,
  isSafeGarmentUrl,
  isSafeGlbUrl,
  isSafeGlbNestedUri,
  normalizeCategory,
  normalizeUserGarments,
  pieceOrigin
} from '../b/rack/garment-catalog.js';

const RACK_DIR = new URL('../b/rack/', import.meta.url);
const TIER0_PATH = new URL('../b/rack/tier0.html', import.meta.url);
const TIER1_PATH = new URL('../b/rack/tier1.html', import.meta.url);

function parseGlbInfo(buf) {
  assert.ok(buf.length >= 20, 'GLB file must be at least 20 bytes');
  const magic = buf.subarray(0, 4).toString('utf8');
  const version = buf.readUInt32LE(4);
  const byteLength = buf.readUInt32LE(8);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.subarray(16, 20).toString('utf8');
  assert.equal(magic, 'glTF', 'GLB header magic must be glTF');
  assert.equal(version, 2, 'GLB version must be 2');
  assert.equal(jsonType, 'JSON', 'GLB first chunk must be JSON');
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  let triangles = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const acc = prim.indices != null
        ? json.accessors[prim.indices]
        : json.accessors[prim.attributes?.POSITION];
      triangles += Math.round((acc?.count || 0) / 3);
    }
  }
  return { magic, version, byteLength, triangles };
}

test('category -> mountType mapping routes garments to hanger, headwear/accessory to shelf, footwear to plinth', () => {
  assert.deepEqual(GARMENT_CATEGORIES, [
    'top',
    'outerwear',
    'dress',
    'bottom',
    'headwear',
    'accessory',
    'footwear'
  ]);

  assert.equal(getMountTypeForCategory('top'), 'hanger');
  assert.equal(getMountTypeForCategory('outerwear'), 'hanger');
  assert.equal(getMountTypeForCategory('dress'), 'hanger');
  assert.equal(getMountTypeForCategory('bottom'), 'hanger');
  assert.equal(getMountTypeForCategory('headwear'), 'shelf');
  assert.equal(getMountTypeForCategory('accessory'), 'shelf');
  assert.equal(getMountTypeForCategory('footwear'), 'plinth');

  // Aliases and title inference
  assert.equal(normalizeCategory('one_piece'), 'dress');
  assert.equal(normalizeCategory('shoes'), 'footwear');
  assert.equal(normalizeCategory('', 'Charcoal Baseball Cap'), 'headwear');
  assert.equal(normalizeCategory('', 'Leather Crossbody Bag'), 'accessory');
  assert.equal(normalizeCategory('', 'Chelsea Leather Boots'), 'footwear');

  const capProfile = inferGarmentProfile({ title: 'Palm Baseball Cap' });
  assert.equal(capProfile.category, 'headwear');
  assert.equal(capProfile.mountType, 'shelf');
  assert.ok(capProfile.heightRatio <= 0.16, 'tier0 headwear heightRatio must stay compact');

  const bootProfile = inferGarmentProfile({ title: 'Suede Chelsea Boots' });
  assert.equal(bootProfile.category, 'footwear');
  assert.equal(bootProfile.mountType, 'plinth');
  assert.equal(CATEGORY_MOUNT_TYPE.headwear, 'shelf');
  assert.equal(CATEGORY_MOUNT_TYPE.footwear, 'plinth');
});

test('physical dimension caps enforce true real-world scale across all categories (headwear <= 0.26m H / <= 0.30m W)', () => {
  const headwear = getPhysicalDimensionsForCategory('headwear');
  assert.ok(headwear.minHeight >= 0.15 && headwear.maxHeight <= 0.26, `headwear height range out of bounds: ${JSON.stringify(headwear)}`);
  assert.ok(headwear.targetHeight >= 0.15 && headwear.targetHeight <= 0.24);
  assert.ok(headwear.maxWidth <= 0.30, `headwear maxWidth must be <= 0.30m, got ${headwear.maxWidth}`);

  const accessory = getPhysicalDimensionsForCategory('accessory');
  assert.ok(accessory.targetHeight >= 0.24 && accessory.targetHeight <= 0.34);
  assert.ok(accessory.maxWidth <= 0.34);

  const footwear = getPhysicalDimensionsForCategory('footwear');
  assert.ok(footwear.minHeight >= 0.14 && footwear.maxHeight <= 0.22);

  for (const cat of ['top', 'outerwear', 'dress', 'bottom']) {
    const dims = CATEGORY_DIMENSIONS[cat];
    assert.ok(dims.targetHeight >= 0.68 && dims.targetHeight <= 0.92, `${cat} targetHeight must be 0.68-0.92m`);
    assert.ok(dims.maxHeight <= 0.92);
  }
});

test('isSafeGlbUrl strictly allowlists same-origin GLB asset/API paths and rejects traversal, remote origins, data/js, and SVG/HTML', () => {
  const valid = [
    './assets/demo-navy-longsleeve.glb',
    './assets/demo-palm-cap.glb',
    'assets/demo-palm-cap.glb',
    '/b/rack/assets/demo-navy-longsleeve.glb',
    '/b/rack/assets/demo-palm-cap.glb?v=2',
    '/api/profile/garments/grm_01-abc/model.glb',
    '/api/runs/run_abc-123/garments/0/model.glb',
    '/api/runs/run_abc-123/garments/4/model.glb?v=1'
  ];
  for (const u of valid) {
    assert.equal(isSafeGlbUrl(u), true, `expected valid GLB URL: ${u}`);
  }

  const invalid = [
    '',
    null,
    undefined,
    'https://evil.com/x.glb',
    'http://evil.com/x.glb',
    '//evil.com/x.glb',
    '../x.glb',
    '../../assets/demo-palm-cap.glb',
    'assets/../demo-palm-cap.glb',
    'assets/%2e%2e/secret.glb',
    'assets/%2E%2E/secret.glb',
    '/b/rack/assets/%2fsecret.glb',
    'javascript:alert(1)',
    'data:model/gltf-binary;base64,Z2xURg==',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://site.madeforthisjob.com/1111-2222',
    'assets/evil.svg',
    'assets/evil.html',
    '/b/rack/assets/evil.png',
    '/api/runs/run_01/garments/notanumber/model.glb',
    '/api/profile/garments/a/b/model.glb',
    'assets/demo-palm-cap.glb\n',
    'assets\\demo-palm-cap.glb'
  ];
  for (const u of invalid) {
    assert.equal(isSafeGlbUrl(u), false, `expected rejected GLB URL: ${JSON.stringify(u)}`);
  }

  // normalizeUserGarments keeps allowlisted glbUrl and strips unsafe glbUrl to null
  const normalized = normalizeUserGarments([
    {
      id: 'u-cap',
      title: 'My Linen Cap',
      previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
      glbUrl: '/api/profile/garments/u-cap/model.glb'
    },
    {
      id: 'u-evil',
      title: 'Bad GLB Top',
      previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
      glbUrl: 'https://evil.com/payload.glb'
    }
  ]);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].category, 'headwear');
  assert.equal(normalized[0].mountType, 'shelf');
  assert.equal(normalized[0].glbUrl, '/api/profile/garments/u-cap/model.glb');
  assert.equal(normalized[1].glbUrl, null);
});

test('bundled demo-*.glb showcase assets exist, have valid glTF 2.0 magic headers, high triangle counts, and <= 2.6 MB total footprint', async () => {
  const glbItems = STUDIO_GARMENTS.filter((g) => typeof g.glbUrl === 'string' && g.glbUrl.length > 0);
  assert.ok(glbItems.length >= 2, `expected at least 2 GLB showcase items in STUDIO_GARMENTS, got ${glbItems.length}`);

  const shirt = glbItems.find((g) => g.glbUrl.includes('demo-navy-longsleeve.glb'));
  const cap = glbItems.find((g) => g.glbUrl.includes('demo-palm-cap.glb'));
  assert.ok(shirt, 'STUDIO_GARMENTS must include demo-navy-longsleeve.glb');
  assert.ok(cap, 'STUDIO_GARMENTS must include demo-palm-cap.glb');
  assert.equal(shirt.category, 'top');
  assert.equal(shirt.mountType, 'hanger');
  assert.equal(cap.category, 'headwear');
  assert.equal(cap.mountType, 'shelf');

  let totalBytes = 0;
  for (const g of glbItems) {
    assert.equal(isSafeGlbUrl(g.glbUrl), true);
    assert.equal(isSafeGarmentUrl(g.cutoutUrl), true);
    assert.equal(isSafeGarmentUrl(g.demoUrl), true);
    const glbPath = new URL(g.glbUrl.replace(/^\.\//, ''), RACK_DIR);
    const buf = await readFile(glbPath);
    const info = parseGlbInfo(buf);
    assert.ok(info.triangles > 10000, `${g.id} GLB must be real volumetric geometry (>10k tris), got ${info.triangles}`);
    totalBytes += buf.length;
  }

  const maxTotalBytes = Math.round(2.6 * 1024 * 1024);
  assert.ok(
    totalBytes <= maxTotalBytes,
    `combined GLB footprint ${(totalBytes / 1048576).toFixed(2)} MB exceeds 2.6 MB cap`
  );
});

test('same-origin Three.js GLTFLoader vendor modules exist and tier1 wires real GLB pipeline with zero external CDN', async () => {
  for (const rel of [
    'vendor/three.module.min.js',
    'vendor/three.core.min.js',
    'vendor/jsm/loaders/GLTFLoader.js',
    'vendor/jsm/utils/BufferGeometryUtils.js',
    'vendor/jsm/utils/SkeletonUtils.js',
    'vendor/jsm/environments/RoomEnvironment.js'
  ]) {
    const info = await stat(new URL(rel, RACK_DIR));
    assert.ok(info.size > 0, `missing same-origin vendor module: ${rel}`);
  }

  const [tier0, tier1] = await Promise.all([
    readFile(TIER0_PATH, 'utf8'),
    readFile(TIER1_PATH, 'utf8')
  ]);

  // Zero external CDN links in tier0 / tier1
  assert.doesNotMatch(tier1, /https?:\/\/(?:cdn|unpkg|jsdelivr|esm\.sh)/i);
  assert.doesNotMatch(tier0, /https?:\/\/(?:cdn|unpkg|jsdelivr|esm\.sh)/i);

  // Real GLTFLoader, LoadingManager nested URI guard, empty-GLB rejection, Box3 normalization, matte GLB PBR, and __RACK_3D_STATE__
  assert.match(tier1, /"three\/addons\/":\s*"\.\/vendor\/jsm\/"/);
  assert.match(tier1, /import\s*\{\s*GLTFLoader\s*\}\s*from\s*'three\/addons\/loaders\/GLTFLoader\.js'/);
  assert.match(tier1, /new\s+THREE\.LoadingManager\(\)/);
  assert.match(tier1, /setURLModifier\(/);
  assert.match(tier1, /isSafeGlbNestedUri\(/);
  assert.match(tier1, /if\s*\(\s*triangles\s*<=\s*0\s*\|\|\s*!hasValidBounds\s*\)/);
  assert.match(tier1, /loader:\s*defaultGlbLoader/);
  assert.doesNotMatch(tier1, /loader:\s*null/);
  assert.match(tier1, /window,\s*'__RACK_3D_STATE__'/);
  assert.match(tier1, /SHELF_TOP_Y/);
  assert.match(tier1, /PLINTH_TOP_Y/);
  assert.match(tier1, /disposePlaceholderResources/);

  // tier0 physical scale fix + architectural upper display shelf beneath headwear/accessories
  assert.match(tier0, /STAGE_UNITS_PER_METER/);
  assert.match(tier0, /id="upperShelf"/);
  assert.match(tier0, /SHELF_TOP_V/);
  assert.match(tier0, /if\s*\(\s*isHanger\s*\)\s*\{\s*drawWalnutHanger/);
});

test('all 6 studio items have unique, existing, identity-matched Wear demoUrl JPEGs compatible with ui.js', async () => {
  const seenDemoUrls = new Set();
  const uiDemoRe = /^(?:\.\.\/|\/b\/)?(demo\/[A-Za-z0-9._/-]+(?:\?[A-Za-z0-9._=&-]+)?)$/;

  for (const g of STUDIO_GARMENTS) {
    assert.equal(typeof g.demoUrl, 'string', `${g.id} must have a demoUrl`);
    assert.equal(isSafeGarmentUrl(g.demoUrl), true, `${g.id} demoUrl must pass isSafeGarmentUrl`);
    assert.match(g.demoUrl, uiDemoRe, `${g.id} demoUrl must pass ui.js normalizeRackDemoUrl`);
    assert.equal(seenDemoUrls.has(g.demoUrl), false, `duplicate studio demoUrl ${g.demoUrl} on ${g.id}`);
    seenDemoUrls.add(g.demoUrl);
    assert.equal(
      g.demoUrl,
      `../demo/garment-${g.id}.jpg`,
      `${g.id} demoUrl must match its own garment identity (got ${g.demoUrl})`
    );

    const diskPath = new URL(`../b/demo/garment-${g.id}.jpg`, import.meta.url);
    const buf = await readFile(diskPath);
    assert.ok(buf.length > 5000, `${g.id} Wear JPEG must be a non-trivial image file`);
    assert.equal(buf[0], 0xff, `${g.id} Wear image must start with JPEG SOI marker`);
    assert.equal(buf[1], 0xd8, `${g.id} Wear image must start with JPEG SOI marker`);
  }
  assert.equal(seenDemoUrls.size, 6);
});

test('isSafeGlbNestedUri allows internal same-origin blobs and safe asset companions while blocking external origins, traversal, and SVG/HTML/JS', () => {
  const origin = 'https://site.madeforthisjob.com';
  const allowed = [
    `blob:${origin}/1111-2222-3333`,
    './assets/demo-navy-longsleeve.glb',
    './assets/demo-palm-cap.glb',
    '/b/rack/assets/demo-palm-cap.glb',
    `${origin}/b/rack/assets/demo-palm-cap.glb`,
    `${origin}/b/rack/assets/tex.webp`,
    './assets/buffer.bin',
    '/api/profile/garments/g_1/model.glb',
    '/api/runs/run_1/garments/0/model.glb'
  ];
  for (const u of allowed) {
    assert.equal(isSafeGlbNestedUri(u, origin), true, `expected allow nested URI: ${u}`);
  }

  const blocked = [
    '',
    'https://evil.com/tex.png',
    'http://evil.com/buf.bin',
    '//evil.com/tex.webp',
    'blob:https://evil.com/1111-2222',
    'blob:null/1111-2222',
    '../secret.bin',
    'assets/../secret.png',
    'assets/%2e%2e/secret.png',
    `${origin}/b/rack/assets/%2e%2e/secret.png`,
    'assets/evil.svg',
    `${origin}/b/rack/assets/evil.svg`,
    'assets/evil.html',
    'assets/evil.js',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz4='
  ];
  for (const u of blocked) {
    assert.equal(isSafeGlbNestedUri(u, origin), false, `expected block nested URI: ${u}`);
  }
});

test('zero Cyrillic characters anywhere in b/rack/*.{js,html,css} and editorial English labels active', async () => {
  const entries = await readdir(RACK_DIR);
  const codeFiles = entries.filter((name) => /\.(?:js|html|css)$/i.test(name));
  assert.ok(codeFiles.length >= 6, 'expected all b/rack source files present');

  for (const file of codeFiles) {
    const content = await readFile(new URL(file, RACK_DIR), 'utf8');
    const cyrillic = content.match(/[\u0400-\u04FF]+/g);
    assert.equal(
      cyrillic,
      null,
      `${file} still contains Cyrillic text: ${cyrillic ? cyrillic.slice(0, 5).join(', ') : ''}`
    );
  }

  assert.equal(pieceOrigin({ isUserUpload: false }), 'Studio collection');
  assert.equal(pieceOrigin({ isUserUpload: true }), 'Your piece');
  assert.equal(pieceOrigin({ isUserUpload: true, sourceKind: 'saved-profile' }), 'From your looks');

  const [tier0, tier1] = await Promise.all([
    readFile(TIER0_PATH, 'utf8'),
    readFile(TIER1_PATH, 'utf8')
  ]);
  for (const html of [tier0, tier1]) {
    assert.match(html, />Overview</);
    assert.match(html, />3D Studio</);
    assert.match(html, />Settings</);
    assert.match(html, />Wear in mirror</);
    assert.match(html, />Close</);
  }
});
