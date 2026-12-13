import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {
  MATERIAL_PROFILES,
  STUDIO_GARMENTS,
  inferGarmentProfile,
  isSafeGarmentUrl,
  isSafeGlbUrl,
  normalizeUserGarments,
  planLiveReferenceCells,
  resolveRackGarments
} from '../b/rack/garment-catalog.js';
import {
  deserializeDraftMedia,
  serializeDraftMedia
} from '../draft-media-store.js';

const RACK_SHELL_PATH = new URL('../b/rack/rack-shell.js', import.meta.url);
const FOLEY_PATH = new URL('../b/rack/wardrobe-foley.js', import.meta.url);
const UI_PATH = new URL('../ui.js', import.meta.url);
const INDEX_PATH = new URL('../b/index.html', import.meta.url);
const STYLE_PATH = new URL('../style.css', import.meta.url);
const MOBILE_STYLE_PATH = new URL('../mobile.css', import.meta.url);
const TIER0_PATH = new URL('../b/rack/tier0.html', import.meta.url);
const TIER1_PATH = new URL('../b/rack/tier1.html', import.meta.url);

function createMockElement(tagName, initialAttrs = {}) {
  const attrs = new Map(Object.entries(initialAttrs));
  const listeners = new Map();
  const children = [];
  let focused = false;
  const el = {
    tagName: tagName.toUpperCase(),
    hidden: Object.prototype.hasOwnProperty.call(initialAttrs, 'hidden'),
    inert: false,
    isConnected: true,
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    innerHTML: '',
    textContent: '',
    children,
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains(cls) {
        return (attrs.get('class') || '').split(/\s+/).includes(cls);
      }
    },
    get src() {
      return attrs.get('src') || '';
    },
    set src(val) {
      el.srcHistory.push(val);
      attrs.set('src', String(val));
    },
    srcHistory: [],
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    querySelector(sel) {
      if (el._queryMap && el._queryMap[sel]) return el._queryMap[sel];
      return null;
    },
    querySelectorAll(sel) {
      if (el._queryAllMap && el._queryAllMap[sel]) return el._queryAllMap[sel];
      return [];
    },
    closest(sel) {
      if (sel.startsWith('[') && sel.endsWith(']')) {
        const attr = sel.slice(1, -1);
        return attrs.has(attr) ? el : null;
      }
      return null;
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(node, ref) {
      node.parentNode = el;
      const idx = children.indexOf(ref);
      if (idx >= 0) children.splice(idx, 0, node);
      else children.push(node);
      return node;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    contains(other) {
      return other === el || children.includes(other);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    focus() {
      focused = true;
      el.focusCount += 1;
    },
    isFocused() {
      return focused;
    },
    focusCount: 0,
    contentWindow: {
      posted: [],
      postMessage(data, targetOrigin) {
        this.posted.push({ data, targetOrigin });
      }
    }
  };
  return el;
}

async function bootRackShell({
  reducedMotion = false,
  syncState = null,
  journeyState = null,
  wearHandler = null
} = {}) {
  const code = await readFile(RACK_SHELL_PATH, 'utf8');
  const layer = createMockElement('section', {
    'data-rack-layer': '',
    'aria-hidden': 'true',
    hidden: ''
  });
  const fallback = createMockElement('div', {
    'data-rack-fallback': '',
    'aria-hidden': 'true',
    hidden: ''
  });
  const closeBtn = createMockElement('button', { 'data-rack-close': '' });
  const frame = createMockElement('iframe', { 'data-rack-frame': '' });
  layer._queryMap = { '[data-rack-fallback]': fallback };

  const triggerBtn = createMockElement('button', {
    class: 'rackbtn',
    'data-rack-open': '',
    'aria-pressed': 'false'
  });
  const stageEl = createMockElement('main', { 'data-stage': '' });
  const trackEl = createMockElement('div', { 'data-track': '' });
  const brandEl = createMockElement('div', { class: 'brand' });
  const navEl = createMockElement('nav', { class: 'nav' });
  const docEl = createMockElement('html');
  const windowListeners = new Map();
  const docListeners = new Map();
  const wearCalls = [];
  const advanceCalls = [];
  const scheduledTimers = [];
  let timerSeq = 0;

  const mockDocument = {
    readyState: 'complete',
    documentElement: docEl,
    body: createMockElement('body'),
    activeElement: triggerBtn,
    querySelector(sel) {
      if (sel === '[data-rack-layer]') return layer;
      if (sel === '[data-rack-frame]') return frame;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-rack-open]') return [triggerBtn];
      if (sel === '[data-stage]') return [stageEl];
      if (sel === '[data-track]') return [trackEl];
      if (sel === '.brand') return [brandEl];
      if (sel === '.nav') return [navEl];
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };

  let currentJourneyState = journeyState || { leg: 1, station: false };

  const mockWindow = {
    document: mockDocument,
    location: { origin: 'https://site.madeforthisjob.com' },
    matchMedia(query) {
      return {
        matches: query.includes('prefers-reduced-motion') ? reducedMotion : false
      };
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    setTimeout(fn, delay) {
      const id = ++timerSeq;
      scheduledTimers.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = scheduledTimers.find((t) => t.id === id);
      if (entry) entry.cleared = true;
    },
    ui: {
      getRackSyncState() {
        return syncState || { hasUserModel: false, items: [] };
      },
      wearFromRack(garment) {
        wearCalls.push(garment);
        if (wearHandler) return wearHandler(garment);
        return Promise.resolve({ ok: true, id: garment.id });
      }
    },
    journey: {
      state() {
        return currentJourneyState;
      },
      advanceTo(leg) {
        advanceCalls.push(leg);
      }
    },
    AbortController: globalThis.AbortController
  };
  mockWindow.window = mockWindow;

  vm.runInNewContext(code, mockWindow, { filename: 'rack-shell.js' });

  return {
    window: mockWindow,
    document: mockDocument,
    layer,
    fallback,
    closeBtn,
    frame,
    triggerBtn,
    siblings: { stageEl, trackEl, brandEl, navEl },
    wearCalls,
    advanceCalls,
    scheduledTimers,
    setJourneyState(st) {
      currentJourneyState = st;
    },
    fireAllTimers() {
      for (const t of scheduledTimers.slice()) {
        if (!t.cleared) {
          t.cleared = true;
          t.fn();
        }
      }
    },
    click(target) {
      for (const fn of docListeners.get('click') || []) {
        fn({ target, preventDefault() {} });
      }
    },
    sendMessage(ev) {
      for (const fn of windowListeners.get('message') || []) fn(ev);
    },
    pressKey(key) {
      for (const fn of windowListeners.get('keydown') || []) fn({ key });
    }
  };
}

async function bootWardrobeUI({ fetchImpl, bridge } = {}) {
  const code = await readFile(UI_PATH, 'utf8');
  const askEl = createMockElement('aside', { 'data-ui-ask': '' });
  const showEl = createMockElement('aside', { 'data-ui-show': '' });
  const stageEl = createMockElement('main', { 'data-stage': '', 'data-station': '1', 'data-leg': '0' });
  const filmEl = createMockElement('div', { 'data-film': '' });
  const mobileEl = createMockElement('div', { 'data-mobile-attention': '', hidden: '' });
  const docEl = createMockElement('html');
  filmEl.appendChild(askEl);
  filmEl.appendChild(showEl);
  stageEl.appendChild(filmEl);
  stageEl.appendChild(mobileEl);
  let blobSeq = 0;
  const revokedUrls = [];

  const docListeners = new Map();
  const mockDocument = {
    documentElement: docEl,
    body: createMockElement('body'),
    activeElement: null,
    querySelector(sel) {
      if (sel === '[data-ui-ask]') return askEl;
      if (sel === '[data-ui-show]') return showEl;
      if (sel === '[data-stage]') return stageEl;
      if (sel === '[data-film]') return filmEl;
      if (sel === '[data-mobile-attention]') return mobileEl;
      return null;
    },
    querySelectorAll() { return []; },
    createElement(tag) { return createMockElement(tag); },
    createComment(text) { return { nodeType: 8, textContent: text, parentNode: null }; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of docListeners.get(type) || []) fn(ev);
    }
  };

  class MockFile extends Blob {
    constructor(parts, name, opts = {}) {
      super(parts, opts);
      this.name = name;
      this.lastModified = opts.lastModified || Date.now();
    }
  }

  class MockMutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    document: mockDocument,
    location: { origin: 'https://site.madeforthisjob.com', href: 'https://site.madeforthisjob.com/' },
    navigator: { userAgent: 'NodeTest' },
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; },
    MutationObserver: MockMutationObserver,
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    setTimeout,
    clearTimeout,
    Blob,
    File: MockFile,
    crypto: globalThis.crypto,
    URL: {
      createObjectURL() { return `blob:https://site.madeforthisjob.com/mock-${++blobSeq}`; },
      revokeObjectURL(url) { revokedUrls.push(url); }
    },
    fetch: fetchImpl || (async (url) => ({
      ok: true,
      status: 200,
      async blob() { return new Blob([`bytes:${url}`], { type: 'image/jpeg' }); }
    }))
  };
  sandbox.window = sandbox;

  vm.runInNewContext(code, sandbox, { filename: 'ui.js' });
  const ui = sandbox.WardrobeUI.create({ bridge: bridge || null, onGateChange() {} });
  return { ui, sandbox, askEl, showEl, mockDocument, revokedUrls, MockFile };
}

test('garment-catalog exports 6 luxury studio garments (including 2 volumetric GLB pieces) and all 5 material profiles', () => {
  assert.equal(STUDIO_GARMENTS.length, 6);
  assert.deepEqual(
    STUDIO_GARMENTS.map((g) => g.id),
    ['navy-longsleeve', 'blazer', 'dress', 'jacket', 'knit', 'palm-cap']
  );

  for (const key of ['wool', 'silk', 'cotton', 'leather', 'cashmere']) {
    assert.ok(MATERIAL_PROFILES[key], `missing material profile: ${key}`);
    assert.equal(typeof MATERIAL_PROFILES[key].physics.bendCompliance, 'number');
    assert.equal(typeof MATERIAL_PROFILES[key].physics.massKg, 'number');
    assert.equal(typeof MATERIAL_PROFILES[key].physics.drag, 'number');
    assert.equal(typeof MATERIAL_PROFILES[key].pbr.sheen, 'number');
    assert.equal(typeof MATERIAL_PROFILES[key].pbr.roughness, 'number');
  }

  let glbCount = 0;
  for (const g of STUDIO_GARMENTS) {
    assert.ok(g.title && g.subtitle);
    assert.ok(g.category && g.mountType);
    assert.equal(isSafeGarmentUrl(g.cutoutUrl), true);
    assert.equal(isSafeGarmentUrl(g.demoUrl), true);
    if (g.glbUrl !== null) {
      assert.equal(isSafeGlbUrl(g.glbUrl), true);
      glbCount += 1;
    }
    assert.ok(g.railNormX >= 0.435 && g.railNormX <= 0.672);
    assert.ok(g.widthRatio > 0 && g.heightRatio > 0);
  }
  assert.ok(glbCount >= 2, 'expected at least 2 GLB showcase pieces in STUDIO_GARMENTS');
});

test('isSafeGarmentUrl blocks traversal, encoded slashes/dots, SVG/HTML data URLs, remote origins, and blob:null', () => {
  const rejected = [
    '',
    '../../api/health',
    '/%2e%2e/api/health',
    '/%2E%2E/api/health',
    '/api/profile/media/%2fsecret',
    '/api/profile/media/../../secret',
    '../demo/../../etc/passwd',
    'javascript:alert(1)',
    '  JAVASCRIPT:void(0)',
    'https://evil.com/x.png',
    'http://evil.com/x.png',
    '//evil.com/x.png',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'data:image/png,raw-not-base64',
    'blob:null/1111-2222',
    'blob:file:///tmp/x',
    '/b/demo/foo\\bar.jpg',
    './assets/studio-blazer.png\n'
  ];
  for (const url of rejected) {
    assert.equal(isSafeGarmentUrl(url), false, `expected reject: ${JSON.stringify(url)}`);
  }

  const accepted = [
    'blob:https://site.madeforthisjob.com/1111-2222',
    'data:image/png;base64,iVBORw0KGgo=',
    'data:image/jpeg;base64,/9j/4AAQ',
    'data:image/webp;base64,UklGRg==',
    'data:image/avif;base64,AAAAFGZ0eXA=',
    './assets/studio-blazer.png',
    '../demo/garment-jacket.jpg',
    '/b/demo/garment-blazer.jpg?v=20261212',
    '/b/rack/assets/studio-knit.png',
    '/api/profile/looks/look_abc-123/garments/0?preview=1',
    '/api/runs/run_01/garments/0?preview=1',
    '/api/runs/run_01/visual-assets/asset_01?preview=1'
  ];
  for (const url of accepted) {
    assert.equal(isSafeGarmentUrl(url), true, `expected accept: ${JSON.stringify(url)}`);
  }
  assert.equal(isSafeGarmentUrl('/api/profile/looks/look_abc-123/live-reference.png'), false, 'composite sheet must not be treated as an individual wearable garment');
});

test('normalizeUserGarments rejects unsafe URLs, skips fromStudioRack, infers materials, and caps at 5', () => {
  const raw = [
    { id: 'bad-js', title: 'XSS', previewUrl: 'javascript:alert(1)' },
    { id: 'bad-trav', title: 'Trav', previewUrl: '../../api/health' },
    { id: 'bad-svg', title: 'DataSVG', previewUrl: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { id: 'studio-dup', title: 'Blazer', previewUrl: '/b/demo/garment-blazer.jpg', fromStudioRack: true },
    { id: 'u1', title: 'My Trench', previewUrl: 'blob:https://site.madeforthisjob.com/1111-2222' },
    { id: 'u2', title: 'Silk Slip Dress', previewUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    { id: 'u3', title: 'Linen Shirt', previewUrl: '/api/runs/run_01/garments/0?preview=1' },
    { id: 'u4', title: 'Biker Leather Jacket', previewUrl: '/api/profile/looks/lk-1/garments/0?preview=1', sourceKind: 'saved-profile', needsMatting: false },
    { id: 'u5', title: 'Cashmere Sweater', previewUrl: '../demo/garment-knit.jpg' },
    { id: 'u6', title: 'Overflow Item', previewUrl: '../demo/garment-jacket.jpg' }
  ];

  const normalized = normalizeUserGarments(raw);
  assert.equal(normalized.length, 5);
  assert.deepEqual(
    normalized.map((g) => g.id),
    ['u1', 'u2', 'u3', 'u4', 'u5']
  );

  assert.equal(normalized[0].material, 'wool');
  assert.equal(normalized[1].material, 'silk');
  assert.equal(normalized[1].silhouette, 'dress');
  assert.equal(normalized[2].material, 'cotton');
  assert.equal(normalized[3].material, 'leather');
  assert.equal(normalized[3].sourceKind, 'saved-profile');
  assert.equal(normalized[3].needsMatting, false);
  assert.equal(normalized[4].material, 'cashmere');
  for (const item of normalized) {
    assert.equal(item.isUserUpload, true);
    assert.deepEqual(item.physics, MATERIAL_PROFILES[item.material].physics);
    assert.deepEqual(item.pbr, MATERIAL_PROFILES[item.material].pbr);
  }
});

test('resolveRackGarments places user items first, caps at 6, and evenly distributes railNormX in [0.435, 0.672]', () => {
  const studioOnly = resolveRackGarments([]);
  assert.equal(studioOnly.length, 6);
  assert.equal(studioOnly[0].railNormX, 0.435);
  assert.equal(studioOnly[studioOnly.length - 1].railNormX, 0.672);

  const mixed = resolveRackGarments([
    { id: 'u1', title: 'User Coat', previewUrl: 'blob:https://site.madeforthisjob.com/a' },
    { id: 'u2', title: 'User Top', previewUrl: 'data:image/jpeg;base64,/9j/4AAQ' }
  ]);
  assert.equal(mixed.length, 6);
  assert.equal(mixed[0].id, 'u1');
  assert.equal(mixed[1].id, 'u2');
  assert.equal(mixed[2].isUserUpload, false);

  const expectedStep = (0.672 - 0.435) / (mixed.length - 1);
  mixed.forEach((g, idx) => {
    assert.ok(g.railNormX >= 0.435 && g.railNormX <= 0.672);
    assert.ok(Math.abs(g.railNormX - (0.435 + expectedStep * idx)) < 0.0005);
  });
});

test('rack-shell enforces closed/origin/source/navToken guards, inert containment, handshake timeout, and parent close', async () => {
  const env = await bootRackShell({
    reducedMotion: true,
    syncState: {
      hasUserModel: true,
      items: [{ id: 'uuid-1', title: 'My Coat', previewUrl: 'blob:https://site.madeforthisjob.com/1' }]
    },
    journeyState: { leg: 0, station: true }
  });

  const rack = env.window.wardrobeRack;
  assert.equal(rack.version, '20261212-mvp3');

  // While closed, messages must be completely ignored
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:switch', tier: 'tier1', token: '' }
  });
  assert.equal(rack.isOpen(), false);
  assert.equal(env.frame.getAttribute('src'), null);

  rack.open('tier0');
  assert.equal(rack.isOpen(), true);
  const token0 = rack.activeNavToken();
  assert.match(token0, /^nav_1_/);
  assert.equal(env.frame.getAttribute('src'), `rack/tier0.html?v=20261212-mvp3&token=${token0}`);

  // Sibling regions are marked inert while modal is open (fallback selector path excludes ancestor [data-stage])
  assert.equal(env.siblings.trackEl.inert, true);
  assert.equal(env.siblings.brandEl.inert, true);
  assert.equal(env.siblings.navEl.inert, true);

  // Handshake timeout reveals fallback bar if ready never arrives
  assert.equal(env.fallback.hidden, true);
  env.fireAllTimers();
  assert.equal(env.fallback.hidden, false);

  // Stale/missing token, spoofed origin, or wrong source are ignored
  for (const badEv of [
    { origin: 'https://evil.example', source: env.frame.contentWindow, data: { type: 'wardrobe:rack:ready', token: token0 } },
    { origin: 'https://site.madeforthisjob.com', source: {}, data: { type: 'wardrobe:rack:ready', token: token0 } },
    { origin: 'https://site.madeforthisjob.com', source: env.frame.contentWindow, data: { type: 'wardrobe:rack:ready', token: 'nav_stale_000' } },
    { origin: 'https://site.madeforthisjob.com', source: env.frame.contentWindow, data: { type: 'wardrobe:rack:ready' } }
  ]) {
    env.sendMessage(badEv);
  }
  assert.equal(env.frame.contentWindow.posted.length, 0);

  // Valid ready hides fallback, marks ready, and posts init with token
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', token: token0 }
  });
  assert.equal(env.fallback.hidden, true);
  assert.equal(env.layer.getAttribute('data-rack-ready'), '1');
  assert.equal(env.frame.contentWindow.posted.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(env.frame.contentWindow.posted[0].data)), {
    type: 'wardrobe:rack:init',
    token: token0,
    selectedId: null,
    muted: false,
    reducedMotion: true,
    hasUserModel: true,
    userItems: [{ id: 'uuid-1', title: 'My Coat', previewUrl: 'blob:https://site.madeforthisjob.com/1' }],
    materialOverrides: {}
  });

  // Switch tier generates a fresh navToken and invalidates the old token
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:state', token: token0, selectedId: 'dress', muted: true }
  });
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:switch', token: token0, tier: 'tier1' }
  });
  const token1 = rack.activeNavToken();
  assert.notEqual(token1, token0);

  // Late message with old token0 is ignored
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:close', token: token0 }
  });
  assert.equal(rack.isOpen(), true);

  // Parent escape hatch [data-rack-close] closes rack, restores inert & focus, and tears down iframe
  env.click(env.closeBtn);
  assert.equal(rack.isOpen(), false);
  assert.equal(env.siblings.stageEl.inert, false);
  assert.equal(env.siblings.trackEl.inert, false);
  assert.equal(env.siblings.brandEl.inert, false);
  assert.equal(env.siblings.navEl.inert, false);
  assert.ok(env.frame.srcHistory.includes('about:blank'));
  assert.equal(env.frame.getAttribute('src'), null);
  assert.equal(env.triggerBtn.focusCount, 1);
});

test('rack-shell consumes concurrent wear once, awaits failed wear without closing, and checks st.station on success', async () => {
  let resolveWear;
  let callCount = 0;
  const env = await bootRackShell({
    journeyState: { leg: 0, station: true },
    wearHandler() {
      callCount += 1;
      return new Promise((resolve) => { resolveWear = resolve; });
    }
  });

  const rack = env.window.wardrobeRack;
  rack.open('tier0');
  const token = rack.activeNavToken();

  // Rapid double-click wear -> second call ignored while in flight
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:wear', token, garment: { id: 'blazer', demoUrl: '../demo/garment-blazer.jpg' } }
  });
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:wear', token, garment: { id: 'dress', demoUrl: '../demo/garment-dress.jpg' } }
  });
  assert.equal(callCount, 1);
  assert.equal(rack.isOpen(), true);

  // Resolve with capacity_full failure -> rack MUST stay open and post wear-result error
  resolveWear({ ok: false, code: 'capacity_full', message: 'All 5 slots full' });
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(rack.isOpen(), true);
  const errPost = env.frame.contentWindow.posted.find((p) => p.data.type === 'wardrobe:rack:wear-result');
  assert.ok(errPost);
  assert.deepEqual(JSON.parse(JSON.stringify(errPost.data)), {
    type: 'wardrobe:rack:wear-result',
    token,
    ok: false,
    code: 'capacity_full',
    message: 'All 5 slots full'
  });

  // Retry succeeds while ALREADY at { leg: 0, station: true } -> closes WITHOUT calling advanceTo(0)
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:wear', token, garment: { id: 'blazer', demoUrl: '../demo/garment-blazer.jpg' } }
  });
  assert.equal(callCount, 2);
  resolveWear({ ok: true, id: 'uuid-blazer' });
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(rack.isOpen(), false);
  assert.deepEqual(env.advanceCalls, []);

  // Open again while NOT at station ({ leg: 0, station: false }) -> DOES call advanceTo(0)
  env.setJourneyState({ leg: 0, station: false });
  rack.open('tier0');
  const token2 = rack.activeNavToken();
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:wear', token: token2, garment: { id: 'jacket', demoUrl: '../demo/garment-jacket.jpg' } }
  });
  resolveWear({ ok: true, id: 'uuid-jacket' });
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(rack.isOpen(), false);
  assert.deepEqual(env.advanceCalls, [0]);
});

test('draft-media-store preserves durable garment IDs and provenance, and upgrades legacy drafts with unique UUIDs', () => {
  const fileA = new File(['a'], 'blazer.jpg', { type: 'image/jpeg' });
  const fileB = new File(['b'], 'coat.jpg', { type: 'image/jpeg' });

  const serialized = serializeDraftMedia({
    items: [
      { id: 'durable-uuid-1', rackId: null, title: 'My Blazer', fromStudioRack: false, name: 'blazer.jpg', file: fileA },
      { id: 'durable-uuid-2', rackId: 'blazer', title: 'Double-Breasted Wool Coat', fromStudioRack: true, name: 'blazer.jpg', file: fileB }
    ]
  });
  const restored = deserializeDraftMedia(serialized);
  assert.equal(restored.items[0].id, 'durable-uuid-1');
  assert.equal(restored.items[0].fromStudioRack, false);
  assert.equal(restored.items[1].id, 'durable-uuid-2');
  assert.equal(restored.items[1].rackId, 'blazer');
  assert.equal(restored.items[1].fromStudioRack, true);

  // Legacy draft without id/provenance gets unique durable IDs (never user-item-0)
  const legacyRecord = {
    schemaVersion: 1,
    savedAt: Date.now(),
    main: null,
    face: null,
    items: [
      { name: 'a.jpg', file: { blob: fileA, name: 'a.jpg', type: 'image/jpeg', lastModified: 1 } },
      { name: 'b.jpg', file: { blob: fileB, name: 'b.jpg', type: 'image/jpeg', lastModified: 2 } }
    ]
  };
  const legacyRestored = deserializeDraftMedia(legacyRecord);
  assert.ok(legacyRestored.items[0].id && legacyRestored.items[1].id);
  assert.notEqual(legacyRestored.items[0].id, legacyRestored.items[1].id);
  assert.doesNotMatch(legacyRestored.items[0].id, /^user-item-\d+$/);
});

test('ui.js wearFromRack enforces provenance dedup, no eviction at capacity 5, concurrency lock, and user-upload model prerequisite', async () => {
  const fetchedUrls = [];
  let releasePendingFetch = null;
  const { ui } = await bootWardrobeUI({
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      if (releasePendingFetch) {
        await new Promise((resolve) => {
          const prev = releasePendingFetch;
          releasePendingFetch = null;
          prev(resolve);
        });
      }
      return {
        ok: true,
        status: 200,
        async blob() { return new Blob([`img:${url}`], { type: 'image/jpeg' }); }
      };
    }
  });

  // 1. Add a personal item named "blazer.jpg" via preset / sync check, or test via loadDemoGarment + studio wear
  // Use addPreset to fill slot 1 with "blazer.jpg" (not fromStudioRack)
  ui.addPreset('blazer.jpg');
  const syncAfterPersonal = ui.getRackSyncState();
  assert.equal(syncAfterPersonal.items.length, 1);
  assert.ok(syncAfterPersonal.items[0].id);
  assert.equal(syncAfterPersonal.items[0].fromStudioRack, false);

  // Wearing user upload when !hasMain() must ensure studio model prerequisite!
  const wearUserRes = await ui.wearFromRack({ id: syncAfterPersonal.items[0].id, isUserUpload: true });
  assert.equal(wearUserRes.ok, true);
  assert.equal(ui.getRackSyncState().hasUserModel, true);
  assert.ok(fetchedUrls.some((u) => u.includes('studio-model.jpg')));

  // Wearing unknown user upload returns missing_upload
  const missingRes = await ui.wearFromRack({ id: 'nonexistent-uuid', isUserUpload: true });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.code, 'missing_upload');

  // 2. Wearing studio "blazer" must NOT falsely deduplicate against personal "blazer.jpg"
  fetchedUrls.length = 0;
  const studioBlazer1 = await ui.wearFromRack({ id: 'blazer', demoUrl: '../demo/garment-blazer.jpg' });
  assert.equal(studioBlazer1.ok, true);
  assert.equal(ui.getRackSyncState().items.length, 2);
  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedUrls[0], '/b/demo/garment-blazer.jpg');

  // Wearing studio "blazer" a second time DOES deduplicate by provenance without re-fetching
  fetchedUrls.length = 0;
  const studioBlazer2 = await ui.wearFromRack({ id: 'blazer', demoUrl: '../demo/garment-blazer.jpg' });
  assert.equal(studioBlazer2.ok, true);
  assert.equal(ui.getRackSyncState().items.length, 2);
  assert.equal(fetchedUrls.length, 0);

  // 3. Concurrency lock serializes overlapping wearFromRack calls
  let resumeFetch;
  releasePendingFetch = (resolve) => { resumeFetch = resolve; };
  const firstCall = ui.wearFromRack({ id: 'dress', demoUrl: '../demo/garment-dress.jpg' });
  const secondCall = await ui.wearFromRack({ id: 'knit', demoUrl: '../demo/garment-knit.jpg' });
  assert.equal(secondCall.ok, false);
  assert.equal(secondCall.code, 'busy');
  resumeFetch();
  const firstResult = await firstCall;
  assert.equal(firstResult.ok, true);
  assert.equal(ui.getRackSyncState().items.length, 3);

  // 4. Fill remaining 2 slots to MAX_ITEMS = 5; wearing a new studio piece must NOT evict any item!
  ui.addPreset('User Scarf');
  ui.addPreset('User Boots');
  assert.equal(ui.getRackSyncState().items.length, 5);
  const beforeIds = ui.getRackSyncState().items.map((i) => i.id);

  fetchedUrls.length = 0;
  const capRes = await ui.wearFromRack({ id: 'jacket', demoUrl: '../demo/garment-jacket.jpg' });
  assert.equal(capRes.ok, false);
  assert.equal(capRes.code, 'capacity_full');
  assert.equal(fetchedUrls.length, 0, 'capacity_full must return before fetching');
  assert.deepEqual(
    ui.getRackSyncState().items.map((i) => i.id),
    beforeIds,
    'capacity_full must preserve all 5 existing items without eviction'
  );
});

test('wardrobe-foley dispose() removes unlock listeners, disconnects master nodes, and closes AudioContext', async () => {
  const added = [];
  const removed = [];
  let disconnectedCount = 0;
  let closedCount = 0;

  class MockAudioNode {
    constructor() {
      this.gain = { value: 0, cancelScheduledValues() {}, setTargetAtTime() {} };
      this.frequency = { value: 0 };
      this.Q = { value: 0 };
      this.threshold = { value: 0 };
      this.knee = { value: 0 };
      this.ratio = { value: 0 };
      this.attack = { value: 0 };
      this.release = { value: 0 };
    }
    connect() {}
    disconnect() { disconnectedCount += 1; }
  }

  class MockAudioContext {
    constructor() {
      this.sampleRate = 8000;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = new MockAudioNode();
    }
    createGain() { return new MockAudioNode(); }
    createConvolver() { return new MockAudioNode(); }
    createBiquadFilter() { return new MockAudioNode(); }
    createDynamicsCompressor() { return new MockAudioNode(); }
    createBuffer(ch, len) {
      return { getChannelData() { return new Float32Array(len); } };
    }
    resume() { return Promise.resolve(); }
    close() {
      this.state = 'closed';
      closedCount += 1;
      return Promise.resolve();
    }
  }

  const prevWindow = globalThis.window;
  globalThis.window = {
    AudioContext: MockAudioContext,
    addEventListener(type, fn, opts) { added.push({ type, fn, opts }); },
    removeEventListener(type, fn, cap) { removed.push({ type, fn, cap }); }
  };

  try {
    const mod = await import(`${FOLEY_PATH.href}?t=${Date.now()}`);
    const foley = mod.createWardrobeFoley();
    assert.equal(added.length, 2);
    assert.equal(foley.unlock(), true);

    foley.dispose();
    assert.equal(removed.length, 2);
    assert.ok(disconnectedCount >= 7, `expected master nodes disconnected, got ${disconnectedCount}`);
    assert.equal(closedCount, 1);
    assert.equal(foley.unlock(), false, 'unlock must be a no-op after dispose');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('all studio cutout PNG assets exist and are strictly under 360 KB each', async () => {
  const maxBytes = 360 * 1024;
  for (const g of STUDIO_GARMENTS) {
    const assetUrl = new URL(`../b/rack/${g.cutoutUrl.replace(/^\.\//, '')}`, import.meta.url);
    const info = await stat(assetUrl);
    assert.ok(info.size > 0, `${g.cutoutUrl} must be non-empty`);
    assert.ok(
      info.size < maxBytes,
      `${g.cutoutUrl} is ${(info.size / 1024).toFixed(1)} KB, expected < 360 KB`
    );
  }
});

test('ui.js, b/index.html, and CSS wire the 4D Rack dialog, escape hatch, fallback bar, sync bridge, and reduced-motion fade', async () => {
  const [uiCode, indexHtml, styleCss, mobileCss] = await Promise.all([
    readFile(UI_PATH, 'utf8'),
    readFile(INDEX_PATH, 'utf8'),
    readFile(STYLE_PATH, 'utf8'),
    readFile(MOBILE_STYLE_PATH, 'utf8')
  ]);

  assert.match(uiCode, /function getRackSyncState\(\)/);
  assert.match(uiCode, /getRackSyncState:\s*getRackSyncState/);
  assert.match(uiCode, /garment\.isUserUpload/);
  assert.match(uiCode, /normalizeRackDemoUrl/);
  assert.match(uiCode, /createDurableGarmentId/);
  assert.match(uiCode, /capacity_full/);

  assert.match(indexHtml, /data-rack-layer[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(indexHtml, /data-rack-close/);
  assert.match(indexHtml, /data-rack-fallback/);
  assert.match(indexHtml, /ui\.js\?v=20261212-mvp2/);
  assert.match(indexHtml, /rack\/rack-shell\.js\?v=20261212-mvp2/);

  assert.match(styleCss, /\.rackbtn:focus-visible/);
  assert.match(styleCss, /\.rack-layer\[data-rack-ready="1"\]\s+\.rack-layer__close:not\(:focus-visible\)/);
  assert.match(styleCss, /\.rack-layer__fallback/);
  assert.match(styleCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(styleCss, /rackLayerFadeIn/);
  assert.match(mobileCss, /\.rackbtn:focus-visible/);
  assert.match(mobileCss, /\.rack-layer__close/);
});

test('production hygiene & WebGL2 fallback: tier0.html and tier1.html contain no prototype/R&D labels and tier0 guards null WebGL2', async () => {
  const [tier0, tier1] = await Promise.all([
    readFile(TIER0_PATH, 'utf8'),
    readFile(TIER1_PATH, 'utf8')
  ]);

  for (const forbidden of ['PROTO A', 'PROTO B', 'R&D Hub', 'Prototype A']) {
    assert.equal(tier0.includes(forbidden), false, `tier0.html still contains "${forbidden}"`);
    assert.equal(tier1.includes(forbidden), false, `tier1.html still contains "${forbidden}"`);
  }

  const glIdx = tier0.indexOf("getContext('webgl2'");
  const altGlIdx = glIdx >= 0 ? glIdx : tier0.indexOf('getContext("webgl2"');
  assert.ok(altGlIdx > 0, 'tier0.html must request webgl2 context');
  assert.match(tier0, /if\s*\(\s*!gl\s*\)/, 'tier0.html must handle null WebGL2 context safely');
  assert.equal(tier0.includes("addEventListener('beforeunload'"), false, 'tier0 must not dispose unconditionally on beforeunload');
  assert.equal(tier1.includes("addEventListener('beforeunload'"), false, 'tier1 must not dispose unconditionally on beforeunload');
  assert.match(tier1, /if\s*\(\s*!g\.loaded\s*\)/, 'tier1 must block Wear while garment texture is still loading');
});

test('isSafeGarmentUrl allows adapter garment preview routes and rejects SVG under static preview paths', () => {
  assert.equal(isSafeGarmentUrl('/api/runs/run_abc-123/garments/0'), true);
  assert.equal(isSafeGarmentUrl('/api/runs/run_abc-123/garments/2?preview=1'), true);
  assert.equal(isSafeGarmentUrl('/b/demo/garment-blazer.jpg'), true);
  assert.equal(isSafeGarmentUrl('/b/demo/test.svg'), false);
  assert.equal(isSafeGarmentUrl('/b/rack/assets/exploit.svg'), false);
  assert.equal(isSafeGarmentUrl('/api/runs/../health/garments/0'), false);
  assert.equal(isSafeGarmentUrl('/api/runs/run_1/garments/0?evil=1'), false);
});

test('rack-shell ancestor-safe inert containment never marks [data-stage] or [data-rack-layer] inert while isolating .skip and siblings', async () => {
  const makeNode = (tag) => {
    const attrs = new Map();
    const node = {
      tag,
      inert: false,
      hidden: false,
      parentElement: null,
      children: [],
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentElement;
        }
        return false;
      }
    };
    return node;
  };

  const body = makeNode('body');
  const skip = makeNode('a.skip');
  const stage = makeNode('main.stage');
  const film = makeNode('div.film');
  const layer = makeNode('section.rack-layer');
  const chrome = makeNode('div.chrome-actions');
  const frame = makeNode('iframe');
  frame.contentWindow = { postMessage() {} };
  frame.addEventListener = () => {};
  frame.focus = () => {};
  layer.hidden = true;
  layer.children = [frame];
  frame.parentElement = layer;

  stage.children = [film, layer, chrome];
  film.parentElement = stage;
  layer.parentElement = stage;
  chrome.parentElement = stage;

  body.children = [skip, stage];
  skip.parentElement = body;
  stage.parentElement = body;

  const doc = {
    readyState: 'complete',
    body,
    activeElement: null,
    documentElement: makeNode('html'),
    querySelector(sel) {
      if (sel === '[data-rack-layer]') return layer;
      if (sel === '[data-rack-frame]') return frame;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {}
  };

  const shellCode = await readFile(RACK_SHELL_PATH, 'utf8');
  const win = {
    document: doc,
    location: { origin: 'https://madeforthisjob.com' },
    addEventListener() {},
    setTimeout,
    clearTimeout,
    matchMedia: () => ({ matches: false })
  };
  new Function('window', 'document', shellCode)(win, doc);

  win.wardrobeRack.open('tier0');
  assert.equal(stage.inert, false, 'ancestor [data-stage] must NEVER be inert');
  assert.equal(layer.inert, false, '[data-rack-layer] must NEVER be inert');
  assert.equal(film.inert, true, 'sibling .film inside stage must be inert');
  assert.equal(chrome.inert, true, 'sibling .chrome-actions must be inert');
  assert.equal(skip.inert, true, 'body sibling .skip must be inert');

  win.wardrobeRack.close();
  assert.equal(film.inert, false);
  assert.equal(chrome.inert, false);
  assert.equal(skip.inert, false);
});

test('ui.js atomic Wear cancellation: aborting during garment fetch persists zero model and immediately unlocks subsequent Wear', async () => {
  let resolveGarmentFetch;
  let garmentFetchCalls = 0;
  const uiEnv = await bootWardrobeUI({
    fetchImpl(url, init) {
      if (String(url).includes('studio-model')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
        });
      }
      garmentFetchCalls += 1;
      if (garmentFetchCalls === 1) {
        return new Promise((resolve, reject) => {
          resolveGarmentFetch = resolve;
          if (init && init.signal) {
            init.signal.addEventListener('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            }, { once: true });
          }
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([4, 5, 6])], { type: 'image/jpeg' })
      });
    }
  });

  const ac = new AbortController();
  const p1 = uiEnv.ui.wearFromRack(
    { id: 'blazer', title: 'Double-Breasted Wool Coat', demoUrl: '../demo/garment-blazer.jpg' },
    { signal: ac.signal, isCancelled: () => ac.signal.aborted }
  );

  // Wait until model fetch resolves and garment fetch #1 is in flight
  for (let i = 0; i < 10 && garmentFetchCalls === 0; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(garmentFetchCalls, 1);
  // Model must NOT be committed yet while garment fetch is still pending
  assert.equal(uiEnv.ui.getRackSyncState().hasUserModel, false);

  // Abort during garment fetch: locks must release immediately with zero partial state
  ac.abort();
  const res1 = await p1;
  assert.equal(res1.ok, false);
  assert.equal(res1.code, 'cancelled');
  assert.equal(uiEnv.ui.getRackSyncState().hasUserModel, false, 'cancelled wear must leave zero persisted studio model');
  assert.equal(uiEnv.ui.getRackSyncState().items.length, 0);

  // Immediately after cancellation, a new Wear succeeds without returning busy
  const res2 = await uiEnv.ui.wearFromRack({
    id: 'dress',
    title: 'Obsidian Silk Slip Dress',
    demoUrl: '../demo/garment-dress.jpg'
  });
  assert.equal(res2.ok, true);
  assert.equal(uiEnv.ui.getRackSyncState().hasUserModel, true);
  assert.equal(uiEnv.ui.getRackSyncState().items.length, 1);
  assert.equal(uiEnv.ui.getRackSyncState().items[0].title, 'Obsidian Silk Slip Dress');
  if (resolveGarmentFetch) resolveGarmentFetch({ ok: true, status: 200, blob: async () => new Blob([]) });
});

test('ui.js atomic Wear 503 failure on garment fetch commits zero studio model', async () => {
  const uiEnv = await bootWardrobeUI({
    fetchImpl(url) {
      if (String(url).includes('studio-model')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
        });
      }
      return Promise.resolve({ ok: false, status: 503, blob: async () => new Blob([]) });
    }
  });
  const res = await uiEnv.ui.wearFromRack({
    id: 'blazer',
    title: 'Double-Breasted Wool Coat',
    demoUrl: '../demo/garment-blazer.jpg'
  });
  assert.equal(res.ok, false);
  assert.equal(uiEnv.ui.getRackSyncState().hasUserModel, false, 'failed garment fetch must not persist studio model');
  assert.equal(uiEnv.ui.getRackSyncState().items.length, 0);
});

test('two-run behavioral regression: delayed look:saved keeps step=items and failed second submission preserves full draft', async () => {
  let bridgeListener = null;
  let bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: null,
    deliveries: []
  };
  let submitCount = 0;
  let lastSubmittedGarments = [];

  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; return () => {}; },
    canStartLook: () => true,
    createLook(payload) {
      submitCount += 1;
      lastSubmittedGarments = payload.garments.slice();
      if (submitCount === 1) {
        bridgeState = {
          ...bridgeState,
          phase: 'completed',
          run: {
            run_id: 'run_first',
            garments: [{ source_index: 0, preview_url: '/api/runs/run_first/garments/0?preview=1' }]
          },
          result: { masterUrl: '/api/runs/run_first/result.png', urls: ['/api/runs/run_first/result.png'] }
        };
        if (bridgeListener) bridgeListener(bridgeState);
        return Promise.resolve(bridgeState.run);
      }
      // Second submission: bridge emits look:submitting while STILL holding prior state.run, then fails!
      bridgeState = {
        ...bridgeState,
        phase: 'submitting',
        run: {
          run_id: 'run_first',
          garments: [{ source_index: 0, preview_url: '/api/runs/run_first/garments/0?preview=1' }]
        },
        result: null
      };
      if (bridgeListener) bridgeListener(bridgeState);
      return Promise.reject(new Error('network_503'));
    }
  };

  const { ui, mockDocument } = await bootWardrobeUI({ bridge: mockBridge });

  // 1) Wear first garment & complete first look
  const r1 = await ui.wearFromRack({ id: 'overshirt', title: 'Raw-Milk Poplin Overshirt', demoUrl: '../demo/garment-overshirt.jpg' });
  assert.equal(r1.ok, true);
  mockDocument.dispatch('click', { target: { closest: (s) => (s === '[data-next]' ? {} : null) } });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(ui.state().stepId, 'looks');
  assert.equal(ui.getRackSyncState().items.length, 0);

  // 2) Wear new blazer from rack -> moves to step=items with [blazer]
  const r2 = await ui.wearFromRack({ id: 'blazer', title: 'Double-Breasted Wool Coat', demoUrl: '../demo/garment-blazer.jpg' });
  assert.equal(r2.ok, true);
  assert.equal(ui.state().stepId, 'items');
  assert.equal(ui.getRackSyncState().items.length, 1);

  // 3) Delayed look:saved for run_first arrives -> must preserve BOTH [blazer] AND stepId='items'
  bridgeState = {
    ...bridgeState,
    phase: 'completed',
    savedLook: { look_id: 'saved_first' },
    run: {
      run_id: 'run_first',
      garments: [{ source_index: 0, preview_url: '/api/runs/run_first/garments/0?preview=1' }]
    },
    result: { masterUrl: '/api/runs/run_first/result.png', urls: ['/api/runs/run_first/result.png'] }
  };
  bridgeListener(bridgeState);
  assert.equal(ui.state().stepId, 'items', 'delayed look:saved must not flip stepId back to looks');
  assert.equal(ui.getRackSyncState().items.length, 1);
  assert.equal(ui.getRackSyncState().items[0].title, 'Double-Breasted Wool Coat');

  // 4) Add second garment (knit) so draft has [blazer, knit], submit second look which fails while state.run still holds run_first
  const r3 = await ui.wearFromRack({ id: 'knit', title: 'Graphite Cashmere Knit', demoUrl: '../demo/garment-knit.jpg' });
  assert.equal(r3.ok, true);
  assert.equal(ui.getRackSyncState().items.length, 2);

  mockDocument.dispatch('click', { target: { closest: (s) => (s === '[data-next]' ? {} : null) } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lastSubmittedGarments.length, 2);
  assert.equal(
    ui.getRackSyncState().items.length,
    2,
    'failed second submission must preserve BOTH garments without stale run_first hydration overwriting the draft'
  );
  assert.deepEqual(
    Array.from(ui.getRackSyncState().items, (it) => it.title),
    ['Double-Breasted Wool Coat', 'Graphite Cashmere Knit']
  );
});

test('planLiveReferenceCells matches beta deterministic 1024x1024 cell grid for 1..5 items', () => {
  const c1 = planLiveReferenceCells(1);
  assert.equal(c1.length, 1);
  assert.deepEqual(c1[0], { left: 48, top: 48, width: 928, height: 928 });

  const c2 = planLiveReferenceCells(2);
  assert.equal(c2.length, 2);
  assert.deepEqual(c2[0], { left: 48, top: 48, width: 452, height: 928 });
  assert.deepEqual(c2[1], { left: 524, top: 48, width: 452, height: 928 });

  const c4 = planLiveReferenceCells(4);
  assert.equal(c4.length, 4);
  assert.deepEqual(c4[3], { left: 524, top: 524, width: 452, height: 452 });

  const c5 = planLiveReferenceCells(5);
  assert.equal(c5.length, 5);
  assert.equal(c5[0].width, 293);
  assert.equal(c5[0].height, 452);
});

test('inferGarmentProfile infers material & silhouette from observed metadata and titles', () => {
  assert.equal(inferGarmentProfile({ title: 'Vintage Moto', observed: { material: ['calfskin'] } }).material, 'leather');
  const silkDress = inferGarmentProfile({ category: 'one_piece', observed: { garment_type: 'satin slip dress' } });
  assert.equal(silkDress.material, 'silk');
  assert.equal(silkDress.silhouette, 'dress');
  assert.equal(inferGarmentProfile({ title: 'Chunky Cardigan' }).material, 'cashmere');
  assert.equal(inferGarmentProfile({ category: 'outerwear', title: 'Overcoat' }).material, 'wool');
  assert.equal(inferGarmentProfile({ title: 'White Tee' }).material, 'cotton');
});

test('saved profile looks sync into getRackSyncState and wearFromRack fetches saved pieces cleanly', async () => {
  let bridgeListener = null;
  let fetchedUrls = [];
  const savedProfile = {
    profile_id: 'prof_1',
    looks: [
      {
        look_id: 'look_saved_01',
        image_url: '/api/profile/looks/look_saved_01/image',
        garments: [
          {
            id: 'saved-look_saved_01-0',
            category: 'outerwear',
            observed: { garment_type: 'Espresso Leather Biker Jacket', material: ['leather'] },
            preview_url: '/api/profile/looks/look_saved_01/garments/0?preview=1'
          }
        ]
      }
    ]
  };
  const bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: savedProfile,
    deliveries: []
  };
  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; fn(bridgeState); return () => {}; },
    canStartLook: () => true
  };

  const { ui } = await bootWardrobeUI({
    bridge: mockBridge,
    fetchImpl: async (url) => {
      fetchedUrls.push(String(url));
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
      };
    }
  });

  // Saved profile garment appears in rack sync even with empty active draft!
  const syncBefore = ui.getRackSyncState();
  assert.equal(syncBefore.items.length, 1);
  assert.equal(syncBefore.items[0].id, 'saved-look_saved_01-0');
  assert.equal(syncBefore.items[0].sourceKind, 'saved-profile');
  assert.equal(syncBefore.items[0].needsMatting, false);

  // Wear the saved profile garment -> stages model + fetches garment -> commits to active draft
  const res = await ui.wearFromRack({
    id: 'saved-look_saved_01-0',
    title: 'Espresso Leather Biker Jacket',
    isUserUpload: true,
    sourceKind: 'saved-profile'
  });
  assert.equal(res.ok, true);
  assert.equal(ui.state().stepId, 'items');
  assert.ok(fetchedUrls.some((u) => u.includes('/api/profile/looks/look_saved_01/garments/0?preview=1')));
  assert.equal(ui.getRackSyncState().hasUserModel, true);

  // Wearing the same saved garment a second time deduplicates cleanly
  const countBeforeDup = ui.getRackSyncState().items.length;
  const resDup = await ui.wearFromRack({
    id: 'saved-look_saved_01-0',
    title: 'Espresso Leather Biker Jacket',
    isUserUpload: true,
    sourceKind: 'saved-profile'
  });
  assert.equal(resDup.ok, true);
  assert.equal(ui.getRackSyncState().items.length, countBeforeDup);
});

test('rack-shell persists materialOverrides across tier switches and hydrates async prepareRackSyncState with token guard', async () => {
  let asyncItems = [];
  let resolvePrep = null;
  const env = await bootRackShell({
    syncState: { hasUserModel: true, items: [] }
  });
  env.window.ui.getRackSyncState = () => ({ hasUserModel: true, items: asyncItems });
  env.window.ui.prepareRackSyncState = () => new Promise((r) => { resolvePrep = r; });

  const rack = env.window.wardrobeRack;
  rack.open('tier0');
  const tok1 = rack.activeNavToken();

  // Trigger ready -> sends initial init + kicks off prepareRackSyncState
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', tier: 'tier0', token: tok1 }
  });
  const posted = () => env.frame.contentWindow.posted.map((entry) => entry.data);
  const initCountBeforePrep = posted().filter((m) => m.type === 'wardrobe:rack:init').length;
  assert.equal(initCountBeforePrep, 1);

  // Resolve async saved-profile hydration -> sends updated init with saved items
  asyncItems = [{ id: 'saved-lk1-0', title: 'Saved Outerwear', previewUrl: 'data:image/png;base64,iVBORw0KGgo=', sourceKind: 'saved-profile' }];
  resolvePrep({ hasUserModel: true, items: asyncItems });
  await new Promise((r) => setTimeout(r, 10));
  const initsAfterPrep = posted().filter((m) => m.type === 'wardrobe:rack:init');
  assert.equal(initsAfterPrep.length, 2);
  assert.equal(initsAfterPrep[1].userItems[0].id, 'saved-lk1-0');

  // Switch material to silk on tier0, then switch to tier1 -> materialOverrides preserved in tier1 init!
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:state', tier: 'tier0', selectedId: 'saved-lk1-0', material: 'silk', token: tok1 }
  });
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:switch', tier: 'tier1', selectedId: 'saved-lk1-0', material: 'silk', token: tok1 }
  });
  const tok2 = rack.activeNavToken();
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', tier: 'tier1', token: tok2 }
  });
  const tier1Init = posted().filter((m) => m.type === 'wardrobe:rack:init').pop();
  assert.equal(tier1Init.selectedId, 'saved-lk1-0');
  assert.equal(tier1Init.materialOverrides['saved-lk1-0'], 'silk');
});

test('saved-profile isolation, bounded live-reference cache, visual-assets parity, and canonical savedGarmentId dedup', async () => {
  // 1) Draft schema preserves savedGarmentId, category, and material across reload
  const rawFile = new File([new Uint8Array([137, 80, 78, 71])], 'dress.png', { type: 'image/png' });
  const serialized = serializeDraftMedia({
    items: [{
      id: 'draft-uuid-1',
      savedGarmentId: 'saved-lkA-0',
      title: 'Saved Silk Dress',
      category: 'one_piece',
      material: 'silk',
      name: 'dress.png',
      file: rawFile
    }]
  });
  const restored = deserializeDraftMedia(serialized, File);
  assert.equal(restored.items[0].savedGarmentId, 'saved-lkA-0');
  assert.equal(restored.items[0].category, 'one_piece');
  assert.equal(restored.items[0].material, 'silk');

  // 2) Live UI probes: deduplication after Wear, visual-assets Wear parity, and profile switch isolation
  let bridgeListener = null;
  let releasePendingWearFetch = null;
  let fetchMode = 'normal';
  const profileA = {
    profile_id: 'prof_A',
    looks: [
      {
        look_id: 'lkA_1',
        image_url: '/api/profile/looks/lkA_1/image',
        garments: [
          {
            id: 'saved-lkA_1-0',
            category: 'one_piece',
            observed: { garment_type: 'Silk Slip Dress', material: ['silk'] },
            preview_url: '/api/runs/r1/visual-assets/asset_01?preview=1'
          },
          {
            id: 'saved-lkA_1-1',
            category: 'outerwear',
            observed: { garment_type: 'Wool Coat', material: ['wool'] },
            preview_url: '/api/profile/looks/lkA_1/garments/1?preview=1'
          }
        ]
      }
    ]
  };
  let bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: profileA,
    deliveries: []
  };
  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; fn(bridgeState); return () => {}; },
    canStartLook: () => true
  };

  const { ui } = await bootWardrobeUI({
    bridge: mockBridge,
    fetchImpl: async (url) => {
      const s = String(url);
      if (fetchMode === 'hold_garment' && s.includes('/garments/1')) {
        await new Promise((r) => { releasePendingWearFetch = r; });
      }
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
      };
    }
  });

  // Wear visual-assets saved dress -> accepted (parity with garment-catalog) and NO duplicate rack entry!
  assert.equal(ui.getRackSyncState().items.length, 2);
  const w1 = await ui.wearFromRack({ id: 'saved-lkA_1-0', title: 'Silk Slip Dress', isUserUpload: true });
  assert.equal(w1.ok, true, 'visual-assets saved garment must be wearable');
  const syncAfterWear = ui.getRackSyncState();
  assert.equal(syncAfterWear.items.length, 2, 'wearing a saved dress must not produce a duplicate rack entry');
  assert.equal(syncAfterWear.items.filter((it) => it.id === 'saved-lkA_1-0' || it.savedGarmentId === 'saved-lkA_1-0').length, 1);

  // Start wearing second saved garment from Profile A, then switch to empty Profile B mid-flight
  fetchMode = 'hold_garment';
  const pendingWear = ui.wearFromRack({ id: 'saved-lkA_1-1', title: 'Wool Coat', isUserUpload: true });
  await new Promise((r) => setTimeout(r, 10));

  bridgeState = { ...bridgeState, profile: { profile_id: 'prof_B', looks: [] } };
  bridgeListener(bridgeState);
  if (releasePendingWearFetch) releasePendingWearFetch();
  const w2 = await pendingWear;
  assert.equal(w2.ok, false, 'profile switch must cancel in-flight saved garment wear from previous profile');
  assert.equal(w2.code, 'cancelled');

  // Profile A's un-worn saved garments are gone; only independent local draft survives
  const syncProfileB = ui.getRackSyncState();
  assert.equal(syncProfileB.items.some((it) => it.id === 'saved-lkA_1-1'), false, 'obsolete profile A saved garments must not leak into profile B');
  assert.equal(syncProfileB.items.length, 1, 'independent local draft item stays intact');
});

test('prepareRackSyncState stops fetching once rack is full (5 items) and retries transient HTTP 503', async () => {
  let metaCalls = 0;
  let failOnceWith503 = true;
  const twelveLooks = Array.from({ length: 12 }, (_, idx) => ({
    look_id: `lk_${idx + 1}`,
    image_url: `/api/profile/looks/lk_${idx + 1}/image`
  }));
  const bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: { profile_id: 'prof_12', looks: twelveLooks },
    deliveries: []
  };
  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { fn(bridgeState); return () => {}; },
    canStartLook: () => true
  };

  const { ui, sandbox, mockDocument, revokedUrls } = await bootWardrobeUI({
    bridge: mockBridge,
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.endsWith('/live-reference')) {
        metaCalls += 1;
        if (failOnceWith503) {
          failOnceWith503 = false;
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            look_id: 'lk',
            width: 1024,
            height: 1024,
            items: [
              { order: 0, category: 'outerwear' },
              { order: 1, category: 'top' },
              { order: 2, category: 'bottom' }
            ]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
      };
    }
  });

  // Provide minimal Image + canvas stubs on sandbox/mockDocument for live-reference slicing
  sandbox.Image = class FakeImg {
    set src(v) {
      this._src = v;
      this.naturalWidth = 1024;
      this.naturalHeight = 1024;
      queueMicrotask(() => this.onload && this.onload());
    }
  };
  const origCreateEl = mockDocument.createElement.bind(mockDocument);
  mockDocument.createElement = (tag) => {
    if (tag === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }),
        toBlob: (cb) => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo='
      };
    }
    return origCreateEl(tag);
  };

  // First open: look 12 hits transient 503, looks 11 & 10 fill 6 slices -> rack caps at 5 -> STOPS!
  const first = await ui.prepareRackSyncState();
  assert.equal(first.items.length, 5);
  const callsAfterFirst = metaCalls;
  assert.equal(callsAfterFirst, 3, '1 transient 503 + 2 looks (6 garments >= 5) must stop without fetching all 12 looks');

  // Reopen 3 more times: rack is ALREADY full (5 items) -> ZERO additional network requests!
  await ui.prepareRackSyncState();
  await ui.prepareRackSyncState();
  await ui.prepareRackSyncState();
  assert.equal(metaCalls, callsAfterFirst, 'reopening a full rack must make 0 additional requests');
  assert.ok(revokedUrls.length >= 2, 'temporary live-reference decode blob URLs must be revoked');
});

test('removing last saved look transitions cleanly without crashing lookLede, and same-profile look deletion cancels Wear & invalidates encoding', async () => {
  let bridgeListener = null;
  let releaseWearFetch = null;
  let releaseEncode = null;
  let liveRefMetaCalls = 0;

  let bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: {
      profile_id: 'prof_same',
      looks: [
        {
          look_id: 'lk_keep',
          image_url: '/api/profile/looks/lk_keep/image',
          garments: [{ id: 'saved-lk_keep-0', category: 'top', preview_url: '/api/profile/looks/lk_keep/garments/0?preview=1' }]
        },
        {
          look_id: 'lk_del',
          image_url: '/api/profile/looks/lk_del/image',
          garments: [{ id: 'saved-lk_del-0', category: 'outerwear', preview_url: '/api/profile/looks/lk_del/garments/0?preview=1' }]
        }
      ]
    },
    deliveries: []
  };
  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; fn(bridgeState); return () => {}; },
    canStartLook: () => true
  };

  const { ui, sandbox, mockDocument, revokedUrls } = await bootWardrobeUI({
    bridge: mockBridge,
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.includes('/lk_del/garments/0')) {
        await new Promise((r) => { releaseWearFetch = r; });
      }
      if (s.endsWith('/live-reference')) {
        liveRefMetaCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            look_id: 'lk_enc',
            width: 1024,
            height: 1024,
            items: [
              { order: 0, category: 'outerwear' },
              { order: 1, category: 'top' },
              { order: 2, category: 'bottom' }
            ]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
      };
    }
  });

  // Confirm we start on the Looks screen
  assert.equal(ui.state().stepId, 'looks');

  // 1) Start Wear on lk_del, then delete lk_del from the SAME profile while lk_keep remains
  const pendingWear = ui.wearFromRack({ id: 'saved-lk_del-0', title: 'Saved Outerwear', isUserUpload: true });
  await new Promise((r) => setTimeout(r, 10));
  bridgeState = {
    ...bridgeState,
    profile: {
      profile_id: 'prof_same',
      looks: [bridgeState.profile.looks[0]]
    }
  };
  bridgeListener(bridgeState);

  // Immediately after deleting lk_del, Wear locks are released so wearing lk_keep does NOT return busy!
  const immediateKeepWear = await ui.wearFromRack({ id: 'saved-lk_keep-0', title: 'Saved Top', isUserUpload: true });
  assert.equal(immediateKeepWear.ok, true, 'deleting another look must immediately release stale Wear locks');

  if (releaseWearFetch) releaseWearFetch();
  const deletedRes = await pendingWear;
  assert.equal(deletedRes.ok, false, 'deleted look garment Wear must cancel');
  assert.equal(deletedRes.code, 'cancelled');
  assert.equal(ui.getRackSyncState().items.some((it) => it.id === 'saved-lk_del-0' || it.savedGarmentId === 'saved-lk_del-0'), false);

  // 2) Delete look mid-canvas-encoding -> revokes all 3 orphaned slices and re-adding refetches fresh!
  sandbox.Image = class FakeImg {
    set src(v) {
      this._src = v;
      this.naturalWidth = 1024;
      this.naturalHeight = 1024;
      queueMicrotask(() => this.onload && this.onload());
    }
  };
  const origCreateEl = mockDocument.createElement.bind(mockDocument);
  let holdCanvasEncode = true;
  const pendingEncodeCbs = [];
  mockDocument.createElement = (tag) => {
    if (tag === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }),
        toBlob: (cb) => {
          const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
          if (holdCanvasEncode) pendingEncodeCbs.push(() => cb(blob));
          else cb(blob);
        },
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo='
      };
    }
    return origCreateEl(tag);
  };

  bridgeState = {
    ...bridgeState,
    profile: {
      profile_id: 'prof_same',
      looks: [{ look_id: 'lk_enc', image_url: '/api/profile/looks/lk_enc/image' }]
    }
  };
  bridgeListener(bridgeState);
  const prepPromise = ui.prepareRackSyncState();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pendingEncodeCbs.length, 3);

  // Delete lk_enc while canvas encoding is in progress -> transitions off empty looks screen without throwing!
  const revokedBefore = revokedUrls.length;
  bridgeState = { ...bridgeState, profile: { profile_id: 'prof_same', looks: [] } };
  bridgeListener(bridgeState);
  assert.notEqual(ui.state().stepId, 'looks', 'removing last saved look must leave looks screen cleanly without crashing');

  // Finish stale canvas encoding -> all 3 orphaned slice URLs revoked!
  while (pendingEncodeCbs.length) pendingEncodeCbs.shift()();
  await prepPromise;
  assert.ok(revokedUrls.length >= revokedBefore + 3, 'all 3 orphaned slice URLs must be revoked');

  // Re-add lk_enc -> must fetch fresh instead of reusing evicted cache
  holdCanvasEncode = false;
  bridgeState = {
    ...bridgeState,
    profile: {
      profile_id: 'prof_same',
      looks: [{ look_id: 'lk_enc', image_url: '/api/profile/looks/lk_enc/image' }]
    }
  };
  bridgeListener(bridgeState);
  const reAdded = await ui.prepareRackSyncState();
  assert.equal(liveRefMetaCalls, 2, 're-adding a removed look must refetch fresh');
  assert.ok(reAdded.items.some((it) => it.id === 'saved-lk_enc-0'));
});

test('open rack refreshes on profile switch and Tier0->Tier1 mid-encode switch recovers saved garments', async () => {
  const env = await bootRackShell({ syncState: { hasUserModel: true, items: [{ id: 'saved-a-0', title: 'A Coat', previewUrl: 'data:image/png;base64,iVBORw0KGgo=' }] } });
  const rack = env.window.wardrobeRack;
  let currentSync = { hasUserModel: true, items: [{ id: 'saved-a-0', title: 'A Coat', previewUrl: 'data:image/png;base64,iVBORw0KGgo=' }] };
  env.window.ui.getRackSyncState = () => currentSync;

  let prepCalls = 0;
  env.window.ui.prepareRackSyncState = ({ signal } = {}) => {
    prepCalls += 1;
    const myCall = prepCalls;
    return new Promise((resolve) => {
      setTimeout(() => {
        if (signal && signal.aborted) {
          resolve({ hasUserModel: true, items: [] });
          return;
        }
        if (myCall === 2) {
          currentSync = { hasUserModel: true, items: [{ id: 'saved-b-0', title: 'B Dress', previewUrl: 'data:image/png;base64,iVBORw0KGgo=' }] };
        }
        resolve(currentSync);
      }, 15);
    });
  };

  rack.open('tier0');
  const tok0 = rack.activeNavToken();
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', tier: 'tier0', token: tok0 }
  });

  // Switch Tier0 -> Tier1 while Tier0's prepareRackSyncState is mid-flight (aborts Tier0 signal)
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:switch', tier: 'tier1', selectedId: 'saved-a-0', token: tok0 }
  });
  const tok1 = rack.activeNavToken();
  env.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: env.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', tier: 'tier1', token: tok1 }
  });
  await new Promise((r) => setTimeout(r, 30));
  const inits = () => env.frame.contentWindow.posted.map((e) => e.data).filter((m) => m.type === 'wardrobe:rack:init');
  assert.equal(inits().pop().userItems[0].id, 'saved-b-0', 'Tier 1 must start a fresh non-aborted preparation and deliver saved garments');

  // Switch profile while rack is open -> syncFromUI pushes empty profile B immediately to iframe
  currentSync = { hasUserModel: false, items: [] };
  rack.syncFromUI({ profileChanged: true });
  assert.deepEqual(inits().pop().userItems, [], 'open rack must immediately drop obsolete profile A garments');
});

test('integrated shell + UI: deleting a look mid-Wear aborts shell signal, clears shell lock, and allows immediate replacement Wear', async () => {
  let bridgeListener = null;
  let releaseDeletedFetch = null;
  let capturedDeletedSignal = null;
  let bridgeState = {
    availability: 'ready',
    available: true,
    ready: true,
    activeKind: 'look',
    phase: 'idle',
    run: null,
    result: null,
    savedLook: null,
    profile: {
      profile_id: 'prof_int',
      looks: [
        {
          look_id: 'lk_a',
          image_url: '/api/profile/looks/lk_a/image',
          garments: [{ id: 'saved-lk_a-0', category: 'outerwear', preview_url: '/api/profile/looks/lk_a/garments/0?preview=1' }]
        },
        {
          look_id: 'lk_b',
          image_url: '/api/profile/looks/lk_b/image',
          garments: [{ id: 'saved-lk_b-0', category: 'top', preview_url: '/api/profile/looks/lk_b/garments/0?preview=1' }]
        }
      ]
    },
    deliveries: []
  };
  const mockBridge = {
    state: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; fn(bridgeState); return () => {}; },
    canStartLook: () => true
  };

  const uiEnv = await bootWardrobeUI({
    bridge: mockBridge,
    fetchImpl: async (url, init) => {
      const s = String(url);
      if (s.includes('/lk_a/garments/0')) {
        capturedDeletedSignal = init && init.signal ? init.signal : null;
        await new Promise((r) => { releaseDeletedFetch = r; });
      }
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
      };
    }
  });

  // Wire REAL UI controller to REAL rack-shell!
  const shellEnv = await bootRackShell({ journeyState: { leg: 0, station: false } });
  shellEnv.window.ui = uiEnv.ui;
  uiEnv.sandbox.wardrobeRack = shellEnv.window.wardrobeRack;

  const rack = shellEnv.window.wardrobeRack;
  rack.open('tier0');
  const tok = rack.activeNavToken();
  shellEnv.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: shellEnv.frame.contentWindow,
    data: { type: 'wardrobe:rack:ready', tier: 'tier0', token: tok }
  });

  // 1) Start Wear on lk_a via shell message -> fetch pauses mid-flight
  shellEnv.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: shellEnv.frame.contentWindow,
    data: {
      type: 'wardrobe:rack:wear',
      token: tok,
      garment: { id: 'saved-lk_a-0', title: 'Saved Outerwear', isUserUpload: true }
    }
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(capturedDeletedSignal, 'shell AbortController signal must reach fetch');
  assert.equal(capturedDeletedSignal.aborted, false);

  // 2) Delete lk_a from profile while fetch is still pending -> aborts signal + releases shell lock + notifies child!
  bridgeState = {
    ...bridgeState,
    profile: { profile_id: 'prof_int', looks: [bridgeState.profile.looks[1]] }
  };
  bridgeListener(bridgeState);
  assert.equal(capturedDeletedSignal.aborted, true, 'deleting originating look must abort shell AbortController immediately');
  const cancelMsg = shellEnv.frame.contentWindow.posted
    .map((e) => e.data)
    .find((m) => m.type === 'wardrobe:rack:wear-result' && m.code === 'cancelled');
  assert.ok(cancelMsg, 'shell must reset child wearPending with silent cancelled result');

  // 3) BEFORE resolving the deleted fetch, immediately Wear lk_b through the shell -> MUST SUCCEED (not blocked by stale shell lock)!
  shellEnv.sendMessage({
    origin: 'https://site.madeforthisjob.com',
    source: shellEnv.frame.contentWindow,
    data: {
      type: 'wardrobe:rack:wear',
      token: tok,
      garment: { id: 'saved-lk_b-0', title: 'Saved Top', isUserUpload: true }
    }
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(rack.isOpen(), false, 'replacement Wear must succeed and close rack immediately');
  assert.equal(uiEnv.ui.getRackSyncState().items.some((it) => it.savedGarmentId === 'saved-lk_b-0'), true);

  // 4) Now resolve the stale deleted fetch -> must be completely ignored (no error toast, no stale mutation)
  if (releaseDeletedFetch) releaseDeletedFetch();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(uiEnv.ui.getRackSyncState().items.some((it) => it.savedGarmentId === 'saved-lk_a-0'), false);
  const errorMsgs = shellEnv.frame.contentWindow.posted
    .map((e) => e.data)
    .filter((m) => m.type === 'wardrobe:rack:wear-result' && m.code !== 'cancelled');
  assert.equal(errorMsgs.length, 0, 'stale deleted fetch settling must not emit a stale error toast');
});
