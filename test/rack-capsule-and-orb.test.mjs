import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {
  MAX_RACK_GARMENTS,
  STUDIO_ARCHIVE_GARMENTS,
  STUDIO_CAPSULES,
  STUDIO_GARMENTS,
  getCapsuleGarments,
  isSafeGarmentUrl,
  resolveRackGarments
} from '../b/rack/garment-catalog.js';

const RACK_DIR = new URL('../b/rack/', import.meta.url);
const TIER0_PATH = new URL('../b/rack/tier0.html', import.meta.url);
const TIER1_PATH = new URL('../b/rack/tier1.html', import.meta.url);
const RACK_UI_CSS_PATH = new URL('../b/rack/rack-ui.css', import.meta.url);
const RACK_SHELL_PATH = new URL('../b/rack/rack-shell.js', import.meta.url);
const FOLEY_PATH = new URL('../b/rack/wardrobe-foley.js', import.meta.url);

test('STUDIO_ARCHIVE_GARMENTS exports 6 verified Archive pieces with valid PNG cutouts, JPEG demoUrls, safe URLs, and category mountTypes', async () => {
  assert.equal(Object.isFrozen(STUDIO_ARCHIVE_GARMENTS), true);
  assert.equal(Object.isFrozen(STUDIO_CAPSULES), true);
  assert.equal(STUDIO_ARCHIVE_GARMENTS.length, 6);
  assert.deepEqual(
    STUDIO_ARCHIVE_GARMENTS.map((g) => g.id),
    ['overshirt', 'trench', 'trousers', 'hoodie', 'tote', 'boots']
  );

  const expectedMeta = {
    overshirt: { title: 'Ivory Brushed Overshirt', category: 'top', material: 'cotton', mountType: 'hanger', swatch: '#e8e3d8' },
    trench: { title: 'Stone Gabardine Trench', category: 'outerwear', material: 'cotton', mountType: 'hanger', swatch: '#c6bcab' },
    trousers: { title: 'Charcoal Wool Trousers', category: 'bottom', material: 'wool', mountType: 'hanger', swatch: '#3c3f44' },
    hoodie: { title: 'Forest Graphic Hoodie', category: 'top', material: 'cashmere', mountType: 'hanger', swatch: '#1d3528' },
    tote: { title: 'Espresso Leather Tote', category: 'accessory', material: 'leather', mountType: 'shelf', swatch: '#44322a' },
    boots: { title: 'Obsidian Chelsea Boots', category: 'footwear', material: 'leather', mountType: 'plinth', swatch: '#1c1d1f' }
  };

  for (const g of STUDIO_ARCHIVE_GARMENTS) {
    const exp = expectedMeta[g.id];
    assert.equal(Object.isFrozen(g), true);
    assert.equal(g.title, exp.title);
    assert.equal(g.category, exp.category);
    assert.equal(g.material, exp.material);
    assert.equal(g.mountType, exp.mountType);
    assert.equal(g.swatch, exp.swatch);
    assert.equal(g.cutoutUrl, `./assets/studio-${g.id}.png`);
    assert.equal(g.demoUrl, `../demo/garment-${g.id}.jpg`);
    assert.equal(isSafeGarmentUrl(g.cutoutUrl), true);
    assert.equal(isSafeGarmentUrl(g.demoUrl), true);

    const pngBuf = await readFile(new URL(g.cutoutUrl.replace(/^\.\//, ''), RACK_DIR));
    assert.ok(pngBuf.length > 5000, `${g.id} PNG cutout must be non-empty`);
    assert.deepEqual(
      Array.from(pngBuf.subarray(0, 8)),
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      `${g.id} cutout must be a valid PNG file`
    );

    const jpgBuf = await readFile(new URL(`../b/demo/garment-${g.id}.jpg`, import.meta.url));
    assert.ok(jpgBuf.length > 5000, `${g.id} demoUrl JPEG must be non-empty`);
    assert.equal(jpgBuf[0], 0xff, `${g.id} demoUrl must start with JPEG SOI`);
    assert.equal(jpgBuf[1], 0xd8, `${g.id} demoUrl must start with JPEG SOI`);
  }

  assert.equal(STUDIO_CAPSULES.signature, STUDIO_GARMENTS);
  assert.equal(STUDIO_CAPSULES.archive, STUDIO_ARCHIVE_GARMENTS);
  assert.equal(getCapsuleGarments('signature'), STUDIO_GARMENTS);
  assert.equal(getCapsuleGarments('archive'), STUDIO_ARCHIVE_GARMENTS);
  assert.equal(getCapsuleGarments('unknown'), STUDIO_GARMENTS);
});

test('resolveRackGarments supports Archive capsule while keeping default Signature backward-compatible', () => {
  const sig = resolveRackGarments([]);
  assert.equal(sig.length, 6);
  assert.deepEqual(
    sig.map((g) => g.id),
    ['navy-longsleeve', 'blazer', 'dress', 'jacket', 'knit', 'palm-cap']
  );

  const arch = resolveRackGarments([], { capsule: 'archive' });
  assert.equal(arch.length, 6);
  assert.deepEqual(
    arch.map((g) => g.id),
    ['overshirt', 'trench', 'trousers', 'hoodie', 'tote', 'boots']
  );
  assert.equal(arch[4].mountType, 'shelf');
  assert.equal(arch[5].mountType, 'plinth');

  const mixedArchive = resolveRackGarments(
    [{ id: 'u-coat', title: 'My Coat', previewUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    { capsule: 'archive' }
  );
  assert.equal(mixedArchive.length, MAX_RACK_GARMENTS);
  assert.equal(mixedArchive[0].id, 'u-coat');
  assert.equal(mixedArchive[1].id, 'overshirt');
});

test('tier0.html has silky spring #lightOrb motion, plinth floor mounting, and capsule switcher wired in tier0 & tier1', async () => {
  const [tier0, tier1, rackCss] = await Promise.all([
    readFile(TIER0_PATH, 'utf8'),
    readFile(TIER1_PATH, 'utf8'),
    readFile(RACK_UI_CSS_PATH, 'utf8')
  ]);

  assert.match(tier0, /let lightTargetAzimuth\b/);
  assert.match(tier0, /let lightTargetElevation\b/);
  assert.match(tier0, /1\s*-\s*Math\.exp\(-dt\s*\*\s*8\.5\)/);
  assert.match(tier0, /translate3d\(/);
  assert.match(tier0, /PLINTH_FLOOR_V\s*=\s*0\.805/);
  assert.match(tier0, /playOrbGlide/);
  assert.match(tier0, /playRoomBreath/);
  assert.match(tier0, /overscroll-behavior:\s*none;/);

  assert.match(tier1, /data-capsule="signature"/);
  assert.match(tier1, /data-capsule="archive"/);
  assert.match(tier1, /playRoomBreath/);
  assert.match(tier1, /overscroll-behavior:\s*none;/);

  assert.match(rackCss, /html,\s*body\s*\{\s*overscroll-behavior:\s*none;\s*\}/);
  assert.match(rackCss, /\.capsule-bar\b/);
  assert.match(rackCss, /\.capsule-pill\b/);
});

test('wardrobe-foley exports playRoomBreath and throttled playOrbGlide (>= 140ms)', async () => {
  const src = await readFile(FOLEY_PATH, 'utf8');
  assert.match(src, /function playRoomBreath\(/);
  assert.match(src, /function playOrbGlide\(/);

  let oscCount = 0;
  let nowMs = 1000;
  class MockParam {
    constructor() { this.value = 0; }
    setValueAtTime() {}
    linearRampToValueAtTime() {}
    exponentialRampToValueAtTime() {}
    cancelScheduledValues() {}
    setTargetAtTime() {}
    setValueCurveAtTime() {}
  }
  class MockNode {
    constructor() {
      this.gain = new MockParam();
      this.frequency = new MockParam();
      this.Q = new MockParam();
      this.pan = new MockParam();
      this.threshold = new MockParam();
      this.knee = new MockParam();
      this.ratio = new MockParam();
      this.attack = new MockParam();
      this.release = new MockParam();
    }
    connect() {}
    disconnect() {}
    start() {}
    stop() {}
  }
  class MockAudioContext {
    constructor() {
      this.sampleRate = 8000;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = new MockNode();
    }
    createGain() { return new MockNode(); }
    createConvolver() { return new MockNode(); }
    createBiquadFilter() { return new MockNode(); }
    createDynamicsCompressor() { return new MockNode(); }
    createStereoPanner() { return new MockNode(); }
    createBufferSource() { return new MockNode(); }
    createOscillator() { oscCount += 1; return new MockNode(); }
    createBuffer(ch, len) { return { getChannelData() { return new Float32Array(len); } }; }
    resume() { return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
  }

  const prevWindow = globalThis.window;
  const prevPerfNow = performance.now;
  globalThis.window = {
    AudioContext: MockAudioContext,
    addEventListener() {},
    removeEventListener() {}
  };
  performance.now = () => nowMs;

  try {
    const mod = await import(`${FOLEY_PATH.href}?capsule=${Date.now()}`);
    const foley = mod.createWardrobeFoley();
    assert.equal(foley.unlock(), true);

    foley.playRoomBreath(0);
    assert.equal(oscCount, 2, 'playRoomBreath must trigger 120Hz + 180Hz harmonic pair');

    foley.playOrbGlide(0.2);
    assert.equal(oscCount, 3, 'first playOrbGlide must trigger');
    nowMs += 80;
    foley.playOrbGlide(0.3);
    assert.equal(oscCount, 3, 'playOrbGlide within 140ms must be throttled');
    nowMs += 70;
    foley.playOrbGlide(0.4);
    assert.equal(oscCount, 4, 'playOrbGlide after >= 140ms must fire again');

    foley.dispose();
  } finally {
    performance.now = prevPerfNow;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('rack-shell preserves activeCapsule across tier switches, syncs host mute, and calls wardrobeAudio.sfx.playArrival on open', async () => {
  const code = await readFile(RACK_SHELL_PATH, 'utf8');
  const arrivalCalls = [];
  const windowListeners = new Map();
  const posted = [];
  const attrs = new Map();

  const makeEl = () => ({
    hidden: true,
    inert: false,
    children: [],
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener() {},
    focus() {},
    contentWindow: {
      postMessage(data) { posted.push(data); }
    }
  });
  const layer = makeEl();
  const frame = makeEl();
  const doc = {
    readyState: 'complete',
    body: makeEl(),
    documentElement: makeEl(),
    activeElement: null,
    querySelector(sel) {
      if (sel === '[data-rack-layer]') return layer;
      if (sel === '[data-rack-frame]') return frame;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const win = {
    document: doc,
    location: { origin: 'https://site.madeforthisjob.com' },
    matchMedia: () => ({ matches: false }),
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    setTimeout,
    clearTimeout,
    wardrobeAudio: {
      state: () => ({ muted: true }),
      sfx: {
        playArrival(pan) { arrivalCalls.push(pan); }
      }
    }
  };
  win.window = win;
  vm.runInNewContext(code, win, { filename: 'rack-shell.js' });

  const sendMsg = (data) => {
    for (const fn of windowListeners.get('message') || []) {
      fn({ origin: 'https://site.madeforthisjob.com', source: frame.contentWindow, data });
    }
  };

  win.wardrobeRack.open('tier0');
  assert.deepEqual(arrivalCalls, [0]);
  assert.equal(win.wardrobeRack.getState().muted, true);

  const tok0 = win.wardrobeRack.activeNavToken();
  sendMsg({ type: 'wardrobe:rack:ready', tier: 'tier0', token: tok0 });
  assert.equal(posted[0].muted, true);
  assert.equal(posted[0].capsule, undefined);

  sendMsg({ type: 'wardrobe:rack:state', tier: 'tier0', capsule: 'archive', selectedId: 'boots', token: tok0 });
  assert.equal(win.wardrobeRack.getState().activeCapsule, 'archive');

  sendMsg({ type: 'wardrobe:rack:switch', tier: 'tier1', capsule: 'archive', selectedId: 'boots', token: tok0 });
  const tok1 = win.wardrobeRack.activeNavToken();
  sendMsg({ type: 'wardrobe:rack:ready', tier: 'tier1', token: tok1 });

  const tier1Init = posted[posted.length - 1];
  assert.equal(tier1Init.type, 'wardrobe:rack:init');
  assert.equal(tier1Init.capsule, 'archive');
  assert.equal(tier1Init.selectedId, 'boots');

  win.wardrobeRack.close();
});
