import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {
  isSafeGarmentUrl,
  normalizeUserGarments,
  planLiveReferenceCells,
  resolveRackGarments
} from '../b/rack/garment-catalog.js';

const UI_PATH = new URL('../ui.js', import.meta.url);
const SAMPLE_DIR = new URL('../b/demo/sample/', import.meta.url);
const uiCode = await readFile(UI_PATH, 'utf8');

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    _dump() { return Object.fromEntries(map.entries()); }
  };
}

function createMockElement(tagName, initialAttrs = {}) {
  const attrs = new Map(Object.entries(initialAttrs));
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    hidden: Object.prototype.hasOwnProperty.call(initialAttrs, 'hidden'),
    isConnected: true,
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    innerHTML: '',
    textContent: '',
    children,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
    hasAttribute(name) { return attrs.has(name); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest(sel) {
      if (sel.startsWith('[') && sel.endsWith(']')) {
        const inner = sel.slice(1, -1);
        const eqIdx = inner.indexOf('=');
        if (eqIdx >= 0) {
          const k = inner.slice(0, eqIdx);
          const v = inner.slice(eqIdx + 1).replace(/^["']|["']$/g, '');
          return attrs.get(k) === v ? el : null;
        }
        return attrs.has(inner) ? el : null;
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
    contains(other) { return other === el || children.includes(other); },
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
    focus() {}
  };
  return el;
}

function bootUI({
  localStorage = undefined,
  initialBridgeState = null,
  fetchImpl = null,
  canvasRecorder = null,
  onResult = null,
  onClearSample = null,
  onRackSync = null
} = {}) {
  const askEl = createMockElement('aside', { 'data-ui-ask': '' });
  const showEl = createMockElement('aside', { 'data-ui-show': '' });
  const stageEl = createMockElement('main', { 'data-stage': '', 'data-station': '1', 'data-leg': '0' });
  const filmEl = createMockElement('div', { 'data-film': '' });
  const mobileEl = createMockElement('div', { 'data-mobile-attention': '', hidden: '' });
  const bodyEl = createMockElement('body');
  filmEl.appendChild(askEl);
  filmEl.appendChild(showEl);
  stageEl.appendChild(filmEl);
  stageEl.appendChild(mobileEl);

  let blobSeq = 0;
  const docListeners = new Map();
  const mockDocument = {
    documentElement: createMockElement('html'),
    body: bodyEl,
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
    createElement(tag) {
      if (tag === 'canvas' && canvasRecorder) {
        return canvasRecorder();
      }
      return createMockElement(tag);
    },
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
    click(attrs) {
      const target = createMockElement('button', attrs);
      for (const fn of docListeners.get('click') || []) {
        fn({ target, preventDefault() {}, stopPropagation() {} });
      }
    }
  };

  class MockFile extends Blob {
    constructor(parts, name, opts = {}) {
      super(parts, opts);
      this.name = name;
      this.lastModified = opts.lastModified || Date.now();
    }
  }

  class MockImage {
    set src(val) {
      this._src = val;
      this.naturalWidth = 1024;
      this.naturalHeight = 1024;
      queueMicrotask(() => {
        if (typeof this.onload === 'function') this.onload();
      });
    }
    get src() { return this._src || ''; }
  }

  const serverCalls = {
    createLook: 0,
    createShoot: 0,
    createBackground: 0,
    createVideo: 0,
    startLive: 0,
    useSavedLook: 0
  };
  const bridgeSubscribers = [];
  let currentBridgeState = initialBridgeState || {
    availability: 'ready',
    phase: 'idle',
    activeKind: null,
    profile: { profile_id: 'prof_fresh', looks: [] }
  };

  const bridge = {
    state: () => currentBridgeState,
    subscribe(cb) {
      bridgeSubscribers.push(cb);
      cb(currentBridgeState);
      return () => {
        const idx = bridgeSubscribers.indexOf(cb);
        if (idx >= 0) bridgeSubscribers.splice(idx, 1);
      };
    },
    emit(nextState) {
      currentBridgeState = nextState;
      for (const cb of bridgeSubscribers.slice()) cb(nextState);
    },
    canStartLook: () => true,
    createLook: () => { serverCalls.createLook += 1; return Promise.resolve({ run_id: 'run_1' }); },
    createShoot: () => { serverCalls.createShoot += 1; return Promise.resolve(); },
    createBackground: () => { serverCalls.createBackground += 1; return Promise.resolve(); },
    createVideo: () => { serverCalls.createVideo += 1; return Promise.resolve(); },
    startLive: () => { serverCalls.startLive += 1; return Promise.resolve(); },
    useSavedLook: () => { serverCalls.useSavedLook += 1; return Promise.resolve(); }
  };

  const resultsPublished = [];
  let clearSampleCalls = 0;
  const rackSyncCalls = [];

  const sandbox = {
    document: mockDocument,
    location: { origin: 'https://site.madeforthisjob.com', href: 'https://site.madeforthisjob.com/', search: '' },
    navigator: { userAgent: 'NodeTest' },
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; },
    MutationObserver: class { observe() {} disconnect() {} },
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    setTimeout,
    clearTimeout,
    Blob,
    File: MockFile,
    Image: MockImage,
    crypto: globalThis.crypto,
    URL: {
      createObjectURL() { return `blob:https://site.madeforthisjob.com/mock-${++blobSeq}`; },
      revokeObjectURL() {}
    },
    fetch: fetchImpl || (async (url) => ({
      ok: true,
      status: 200,
      async blob() { return new Blob([`bytes:${url}`], { type: /\.png/i.test(url) ? 'image/png' : 'image/jpeg' }); }
    })),
    wardrobeRack: {
      syncFromUI(detail) {
        rackSyncCalls.push(detail || {});
        if (onRackSync) onRackSync(detail);
      }
    }
  };
  if (localStorage !== undefined) {
    sandbox.localStorage = localStorage;
  }
  sandbox.window = sandbox;

  vm.runInNewContext(uiCode, sandbox, { filename: 'ui.js' });
  const ui = sandbox.WardrobeUI.create({
    bridge,
    onGateChange() {},
    onResult(res) {
      resultsPublished.push(res);
      if (onResult) onResult(res);
    },
    onClearSample() {
      clearSampleCalls += 1;
      if (onClearSample) onClearSample();
    }
  });

  return {
    ui,
    bridge,
    sandbox,
    askEl,
    showEl,
    bodyEl,
    mockDocument,
    serverCalls,
    resultsPublished,
    rackSyncCalls,
    get clearSampleCalls() { return clearSampleCalls; }
  };
}

test('1. auto-seeds cohesive sample look on fresh device with empty profile, and skips when profile or localStorage absent', () => {
  const storage = createStorage();
  const ctx = bootUI({ localStorage: storage });

  const st = ctx.ui.state();
  assert.equal(st.step, 2);
  assert.equal(st.stepId, 'looks');
  assert.equal(st.selected, 0);
  assert.equal(st.view, 'look');
  assert.equal(st.lookVisible, true);
  assert.equal(st.sampleLookActive, true);
  assert.equal(st.looks.length, 1);
  assert.equal(st.looks[0].id, 'sample-look-1');
  assert.equal(st.looks[0].isSample, true);
  assert.equal(st.looks[0].items, 3);
  assert.match(ctx.showEl.innerHTML, /\/b\/demo\/sample\/sample-look\.png/);
  assert.match(ctx.askEl.innerHTML, /data-reset-sample/);
  assert.match(ctx.askEl.innerHTML, /Try your own photo/);
  assert.match(ctx.askEl.innerHTML, /Sample look/);
  assert.equal(ctx.resultsPublished.length, 1);
  assert.equal(ctx.resultsPublished[0].mediaUrl, '/b/demo/sample/sample-look.png');

  // Must NOT auto-seed when bridgeState.profile is absent
  const noProfile = bootUI({
    localStorage: createStorage(),
    initialBridgeState: { availability: 'ready', phase: 'idle', activeKind: null }
  });
  assert.equal(noProfile.ui.state().step, 0);
  assert.equal(noProfile.ui.state().looks.length, 0);

  // Must NOT auto-seed when localStorage is absent
  const noStorage = bootUI({ localStorage: undefined });
  assert.equal(noStorage.ui.state().step, 0);
  assert.equal(noStorage.ui.state().looks.length, 0);
});

test('2. sample look opens 5-frame Photoshoot, New Scene, Fashion Film, Lightbox, and Live notice with zero server calls', () => {
  const ctx = bootUI({ localStorage: createStorage() });

  // Photoshoot
  ctx.mockDocument.click({ 'data-act': 'shoot' });
  assert.equal(ctx.ui.state().view, 'shoot');
  assert.match(ctx.showEl.innerHTML, /5 of 5 frames ready/);
  for (let i = 1; i <= 5; i += 1) {
    assert.match(ctx.showEl.innerHTML, new RegExp(`/b/demo/sample/sample-shoot-${i}\\.jpg`));
  }
  assert.match(ctx.showEl.innerHTML, /Organic Contrast/);

  // Lightbox opens on Photoshoot frame click
  ctx.mockDocument.click({ 'data-lightbox-open': '2' });
  const lightbox = ctx.bodyEl.children.find((c) => c.getAttribute('data-lightbox') === '');
  assert.ok(lightbox, 'Lightbox dialog must be mounted in document.body');
  assert.equal(lightbox.hidden, false);
  assert.match(lightbox.innerHTML, /\/b\/demo\/sample\/sample-shoot-3\.jpg/);
  assert.match(lightbox.innerHTML, /3 \/ 5/);

  // New Scene
  ctx.mockDocument.click({ 'data-act': 'bg' });
  assert.equal(ctx.ui.state().view, 'bg');
  assert.match(ctx.showEl.innerHTML, /\/b\/demo\/sample\/sample-scene\.jpg/);
  assert.match(ctx.showEl.innerHTML, /Glass Corridor/);

  // Lightbox opens on New Scene click
  ctx.mockDocument.click({ 'data-lightbox-open': '0' });
  assert.equal(lightbox.hidden, false);
  assert.match(lightbox.innerHTML, /\/b\/demo\/sample\/sample-scene\.jpg/);

  // Fashion Film
  ctx.mockDocument.click({ 'data-act': 'fash' });
  assert.equal(ctx.ui.state().view, 'video');
  assert.match(ctx.showEl.innerHTML, /<video[^>]*src="\/b\/demo\/sample\/sample-film\.mp4"/);
  assert.match(ctx.showEl.innerHTML, /poster="\/b\/demo\/sample\/sample-film-poster\.jpg"/);

  // Live try-on friendly note without 404/server calls
  ctx.mockDocument.click({ 'data-act': 'live' });
  assert.equal(ctx.ui.state().view, 'live');
  assert.match(ctx.showEl.innerHTML, /Create your own look first to try Live mirror/);
  assert.match(ctx.showEl.innerHTML, /data-reset-sample/);

  // Zero server calls triggered across all 4 actions
  assert.equal(ctx.serverCalls.createShoot, 0);
  assert.equal(ctx.serverCalls.createBackground, 0);
  assert.equal(ctx.serverCalls.createVideo, 0);
  assert.equal(ctx.serverCalls.startLive, 0);
});

test('3. getRackSyncState exposes 3 clean sample garments, catalog allowlists sample URLs, and wearFromRack loads them', async () => {
  const fetchedUrls = [];
  const ctx = bootUI({
    localStorage: createStorage(),
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async blob() { return new Blob([`bytes:${url}`], { type: /\.png/i.test(url) ? 'image/png' : 'image/jpeg' }); }
      };
    }
  });

  const sync = ctx.ui.getRackSyncState();
  assert.equal(sync.items.length, 3);
  assert.deepEqual(
    Array.from(sync.items, (it) => ({
      id: it.id,
      title: it.title,
      category: it.category,
      previewUrl: it.previewUrl,
      sourceUrl: it.sourceUrl,
      needsMatting: it.needsMatting
    })),
    [
      {
        id: 'sample-hoodie',
        title: 'Forest Graphic Hoodie',
        category: 'top',
        previewUrl: '/b/demo/sample/sample-hoodie.png',
        sourceUrl: '/b/demo/sample/sample-hoodie.jpg',
        needsMatting: false
      },
      {
        id: 'sample-cap',
        title: 'Forest Emblem Cap',
        category: 'headwear',
        previewUrl: '/b/demo/sample/sample-cap.png',
        sourceUrl: '/b/demo/sample/sample-cap.jpg',
        needsMatting: false
      },
      {
        id: 'sample-sneaker',
        title: 'Mint Suede Sneakers',
        category: 'footwear',
        previewUrl: '/b/demo/sample/sample-sneaker.png',
        sourceUrl: '/b/demo/sample/sample-sneaker.jpg',
        needsMatting: false
      }
    ]
  );

  // garment-catalog allowlist & mountType verification
  for (const item of sync.items) {
    assert.equal(isSafeGarmentUrl(item.previewUrl), true, `previewUrl must be allowlisted: ${item.previewUrl}`);
    assert.equal(isSafeGarmentUrl(item.sourceUrl), true, `sourceUrl must be allowlisted: ${item.sourceUrl}`);
  }
  assert.equal(isSafeGarmentUrl('/b/demo/sample/evil.svg'), false, 'SVG must remain blocked under /b/demo/sample/');
  assert.equal(isSafeGarmentUrl('/b/demo/sample/../secret.png'), false, 'traversal must remain blocked');

  const normalized = normalizeUserGarments(sync.items);
  assert.equal(normalized.length, 3);
  assert.deepEqual(normalized.map((g) => g.mountType), ['hanger', 'shelf', 'plinth']);
  assert.deepEqual(normalized.map((g) => g.needsMatting), [false, false, false]);

  const resolved = resolveRackGarments(sync.items);
  assert.equal(resolved[0].id, 'sample-hoodie');
  assert.equal(resolved[1].id, 'sample-cap');
  assert.equal(resolved[2].id, 'sample-sneaker');

  // Wear in mirror works cleanly on a sample garment
  const wearRes = await ctx.ui.wearFromRack(resolved[0]);
  assert.equal(wearRes.ok, true);
  assert.equal(ctx.ui.state().step, 1);
  assert.equal(ctx.ui.state().itemCount, 1);
  assert.ok(fetchedUrls.includes('/b/demo/sample/sample-hoodie.jpg'));
});

test('4 & 5 & 6. data-reset-sample persists dismissal to localStorage, reload stays on Step 0, and data-restore-sample restores sample', () => {
  const storage = createStorage();
  const ctx = bootUI({ localStorage: storage });
  assert.equal(ctx.ui.state().step, 2);
  assert.equal(ctx.ui.state().sampleLookActive, true);

  // Click Try your own photo (reset sample)
  ctx.mockDocument.click({ 'data-reset-sample': '' });
  assert.equal(storage.getItem('wardrobe:sample-dismissed:v1'), '1');
  assert.equal(ctx.ui.state().step, 0);
  assert.equal(ctx.ui.state().stepId, 'person');
  assert.equal(ctx.ui.state().selected, -1);
  assert.equal(ctx.ui.state().looks.length, 0);
  assert.equal(ctx.ui.state().sampleLookActive, false);
  assert.equal(ctx.clearSampleCalls, 1);
  assert.ok(ctx.rackSyncCalls.some((d) => d.sampleReset === true));
  assert.match(ctx.askEl.innerHTML, /Add your photo/);
  assert.match(ctx.askEl.innerHTML, /data-restore-sample/);
  assert.match(ctx.askEl.innerHTML, /Explore sample look/);

  // Simulate full page reload with the same persisted localStorage -> stays at Step 0
  const reloaded = bootUI({ localStorage: storage });
  assert.equal(reloaded.ui.state().step, 0);
  assert.equal(reloaded.ui.state().looks.length, 0);
  assert.equal(reloaded.ui.state().sampleDismissed, true);
  assert.match(reloaded.askEl.innerHTML, /data-restore-sample/);
  assert.match(reloaded.askEl.innerHTML, /Explore sample look/);

  // Click Explore sample look -> clears dismissal & restores sample look
  reloaded.mockDocument.click({ 'data-restore-sample': '' });
  assert.equal(storage.getItem('wardrobe:sample-dismissed:v1'), null);
  assert.equal(reloaded.ui.state().step, 2);
  assert.equal(reloaded.ui.state().selected, 0);
  assert.equal(reloaded.ui.state().sampleLookActive, true);
  assert.equal(reloaded.ui.state().looks.length, 1);
  assert.equal(reloaded.ui.state().looks[0].isSample, true);
  assert.equal(reloaded.ui.getRackSyncState().items.length, 3);
});

test('7. real server look via hydrateSavedLooks or completed createLook run retires sample look cleanly', () => {
  // Path A: real server look arrives in profile
  const ctxA = bootUI({ localStorage: createStorage() });
  assert.equal(ctxA.ui.state().sampleLookActive, true);

  ctxA.bridge.emit({
    availability: 'ready',
    phase: 'idle',
    activeKind: null,
    profile: {
      profile_id: 'prof_fresh',
      looks: [{ look_id: 'real_look_1', image_url: '/api/profile/looks/real_look_1/image' }]
    }
  });

  const stA = ctxA.ui.state();
  assert.equal(stA.looks.length, 1);
  assert.equal(stA.looks[0].id, 'real_look_1');
  assert.equal(stA.looks[0].isSample, false);
  assert.equal(stA.sampleLookActive, false);

  // Path B: real createLook run completes
  const ctxB = bootUI({ localStorage: createStorage() });
  assert.equal(ctxB.ui.state().sampleLookActive, true);

  ctxB.bridge.emit({
    availability: 'ready',
    phase: 'completed',
    activeKind: 'look',
    profile: { profile_id: 'prof_fresh', looks: [] },
    run: { run_id: 'run_real_99' },
    savedLook: { look_id: 'look_real_99' },
    result: {
      kind: 'look',
      mediaUrl: '/api/runs/run_real_99/image',
      urls: ['/api/runs/run_real_99/image']
    }
  });

  const stB = ctxB.ui.state();
  assert.equal(stB.looks.length, 1);
  assert.equal(stB.looks[0].id, 'look_real_99');
  assert.equal(stB.looks[0].isSample, false);
  assert.equal(stB.sampleLookActive, false);
});

test('8. first-appearance body-crop entries are filtered out in fetchSavedLookLiveRefGarments while preserving grid coordinates', async () => {
  const drawCalls = [];
  const metaItems = [
    { order: 0, category: 'top', reference_set_id: 'set-0', role: 'garment' },
    { order: 1, category: 'headwear', reference_set_id: 'set-1', role: 'garment' },
    { order: 2, category: 'bottom', reference_set_id: 'first-appearance-bottom', role: 'first_appearance_crop' },
    { order: 3, category: 'footwear', reference_set_id: 'set-2', role: 'garment' },
    { order: 4, category: 'accessory', reference_set_id: 'set-3', is_body_crop: true }
  ];
  const expectedCells = planLiveReferenceCells(metaItems.length, 1024, 1024);

  const ctx = bootUI({
    localStorage: undefined,
    initialBridgeState: {
      availability: 'ready',
      phase: 'idle',
      activeKind: null,
      profile: {
        profile_id: 'prof_live_ref',
        looks: [{ look_id: 'look_grid_1', image_url: '/api/profile/looks/look_grid_1/image' }]
      }
    },
    canvasRecorder: () => {
      const c = {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            fillRect() {},
            drawImage(_img, sx, sy, sw, sh) {
              drawCalls.push({ sx, sy, sw, sh });
            }
          };
        },
        toDataURL() { return `data:image/png;base64,cell${drawCalls.length}AAA=`; }
      };
      return c;
    },
    fetchImpl: async (url) => {
      if (url.endsWith('/live-reference')) {
        return {
          ok: true,
          status: 200,
          async json() { return { width: 1024, height: 1024, items: metaItems }; }
        };
      }
      if (url.endsWith('/live-reference.png')) {
        return {
          ok: true,
          status: 200,
          async blob() { return new Blob(['png-bytes'], { type: 'image/png' }); }
        };
      }
      return { ok: false, status: 404 };
    }
  });

  const sync = await ctx.ui.prepareRackSyncState();
  // Only the 3 real garments (order 0, 1, 3) should survive; order 2 (first-appearance-bottom) & order 4 (is_body_crop) must be skipped
  assert.equal(sync.items.length, 3);
  assert.deepEqual(
    Array.from(sync.items, (it) => it.category),
    ['top', 'headwear', 'footwear']
  );

  // Verify drawImage used exact 5-item grid cell coordinates for indices 0, 1, and 3!
  assert.equal(drawCalls.length, 3);
  assert.deepEqual(drawCalls[0], {
    sx: expectedCells[0].left, sy: expectedCells[0].top, sw: expectedCells[0].width, sh: expectedCells[0].height
  });
  assert.deepEqual(drawCalls[1], {
    sx: expectedCells[1].left, sy: expectedCells[1].top, sw: expectedCells[1].width, sh: expectedCells[1].height
  });
  assert.deepEqual(drawCalls[2], {
    sx: expectedCells[3].left, sy: expectedCells[3].top, sw: expectedCells[3].width, sh: expectedCells[3].height
  });
});

test('9. static sample look asset pack exists under b/demo/sample/ and meets size budgets', async () => {
  const expectedFiles = [
    { name: 'sample-look.png', maxBytes: 600 * 1024 },
    { name: 'sample-hoodie.png', maxBytes: 260 * 1024 },
    { name: 'sample-hoodie.jpg', maxBytes: 200 * 1024 },
    { name: 'sample-cap.png', maxBytes: 140 * 1024 },
    { name: 'sample-cap.jpg', maxBytes: 200 * 1024 },
    { name: 'sample-sneaker.png', maxBytes: 160 * 1024 },
    { name: 'sample-sneaker.jpg', maxBytes: 200 * 1024 },
    { name: 'sample-shoot-1.jpg', maxBytes: 350 * 1024 },
    { name: 'sample-shoot-2.jpg', maxBytes: 350 * 1024 },
    { name: 'sample-shoot-3.jpg', maxBytes: 350 * 1024 },
    { name: 'sample-shoot-4.jpg', maxBytes: 350 * 1024 },
    { name: 'sample-shoot-5.jpg', maxBytes: 350 * 1024 },
    { name: 'sample-scene.jpg', maxBytes: 400 * 1024 },
    { name: 'sample-film.mp4', maxBytes: 6 * 1024 * 1024 },
    { name: 'sample-film-poster.jpg', maxBytes: 300 * 1024 }
  ];

  for (const entry of expectedFiles) {
    const info = await stat(new URL(entry.name, SAMPLE_DIR));
    assert.ok(info.size > 1024, `${entry.name} must be non-empty`);
    assert.ok(info.size <= entry.maxBytes, `${entry.name} (${info.size}B) exceeds budget ${entry.maxBytes}B`);
  }
});
