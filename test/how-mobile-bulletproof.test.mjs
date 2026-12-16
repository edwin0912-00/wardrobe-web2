import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const mediaStrategy = require('../media-strategy.js');
const screenSurfacesMod = require('../screen-surfaces.js');

const [engineSource, deckSource, htmlSource, mobileCssSource, howBytes] = await Promise.all([
  readFile(new URL('../engine.js', import.meta.url), 'utf8'),
  readFile(new URL('../b/pipeline-deck.js', import.meta.url), 'utf8'),
  readFile(new URL('../b/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../mobile.css', import.meta.url), 'utf8'),
  readFile(new URL('../b/zeely-pipeline-clients.html', import.meta.url)),
]);

const inlineBootstrap = [...htmlSource.matchAll(/<script(?:[^>]*)>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
if (!inlineBootstrap) throw new Error('Inline journey bootstrap missing in b/index.html');

function makeEngineEl() {
  const attrs = new Map();
  const props = new Map();
  const listeners = new Map();
  return {
    hidden: false,
    style: {
      opacity: '',
      zIndex: '',
      height: '',
      width: '',
      setProperty(k, v) { props.set(k, String(v)); },
      getPropertyValue(k) { return props.get(k) ?? ''; },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(type, fn, opts = {}) {
      const list = listeners.get(type) ?? [];
      list.push({ fn, once: opts.once === true });
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((entry) => entry.fn !== fn));
    },
    emit(type, ev = {}) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((entry) => !entry.once));
      for (const entry of list) entry.fn({ type, target: this, ...ev });
    },
  };
}

function makeEngineVideo(duration = 15) {
  const el = makeEngineEl();
  el.duration = duration;
  el.currentTime = 0;
  el.seeking = false;
  el.src = 'blob:room.mp4';
  el.buffered = { length: 1, start: () => 0, end: () => duration };
  return el;
}

function bootEngine(overrides = {}) {
  const root = makeEngineEl();
  root.scrollHeight = 13120;
  root.clientHeight = 852;
  const body = makeEngineEl();
  const stage = makeEngineEl();
  stage.clientWidth = 393;
  const track = makeEngineEl();
  const film = makeEngineEl();
  const introEl = makeEngineVideo(8);
  const videos = [makeEngineVideo(15), makeEngineVideo(15), makeEngineVideo(15), makeEngineVideo(15)];

  const doc = {
    documentElement: root,
    body,
    querySelector(sel) {
      if (sel === '[data-stage]') return stage;
      if (sel === '[data-track]') return track;
      if (sel === '[data-film]') return film;
      if (sel === '[data-intro]') return introEl;
      const m = sel.match(/^video\[data-leg="(\d+)"\]$/);
      return m ? videos[Number(m[1])] : null;
    },
  };

  const winListeners = new Map();
  const rafQueue = [];
  let rafId = 0;
  const win = {
    innerHeight: 852,
    innerWidth: 393,
    scrollY: 0,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    scrollTo(_x, y) { this.scrollY = y; },
  };
  const sandbox = {
    window: win,
    document: doc,
    console,
    Math,
    Promise,
    isFinite,
    setTimeout() { return 0; },
    clearTimeout() {},
    requestAnimationFrame(fn) { rafQueue.push(fn); rafId += 1; return rafId; },
    fetch: async () => ({ ok: false }),
  };
  vm.runInNewContext(engineSource, sandbox, { filename: 'engine.js' });

  const frames = [];
  const journey = win.WardrobeJourney.create({
    preloaded: true,
    inertia: 0.25,
    screensPerLeg: 3.4,
    seamWindow: 0,
    intro: { screens: 1.8, handoverAt: 0.94, fadeFrom: 0.98 },
    legs: [
      { id: 0, name: 'l0' },
      { id: 1, name: 'l1' },
      { id: 2, name: 'l2' },
      { id: 3, name: 'l3' },
    ],
    onFrame(frame) { frames.push(frame); },
    ...overrides,
  });
  journey.forceOpen();

  function flushFrames(max = 1) {
    for (let i = 0; i < max && rafQueue.length; i += 1) {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const fn of batch) fn(16.7);
    }
  }

  return {
    journey, root, stage, introEl, videos, win, frames,
    flushFrames,
    fireResize(newHeight, newScrollHeight) {
      win.innerHeight = newHeight;
      root.clientHeight = newHeight;
      root.scrollHeight = newScrollHeight;
      for (const fn of winListeners.get('resize') ?? []) fn({ type: 'resize' });
    },
  };
}

test('engine: advanceTo forces seek on arrival and onSeekedFlush re-publishes onFrame with final videoTime', async () => {
  const ctx = bootEngine({ inertia: 1 });
  const leg3 = ctx.videos[3];

  // Simulate Safari mid-seek deferral on leg 3 before arrival
  leg3.seeking = true;
  ctx.journey.seek(0.95);
  // Now simulate normal deferred seeked flush
  leg3.seeking = false;
  const countBeforeFlush = ctx.frames.length;
  leg3.emit('seeked');
  ctx.flushFrames(3);
  assert.ok(ctx.frames.length > countBeforeFlush, 'onSeekedFlush must reschedule and re-emit onFrame');

  // Now simulate advanceToVideoTime(3, 14.145) arriving while leg3.seeking is still true
  leg3.seeking = true;
  const arrival = ctx.journey.advanceToVideoTime(3, 14.145, { ease: 1 });
  ctx.flushFrames(4);
  const outcome = await arrival;
  assert.equal(outcome, 'arrived');
  assert.ok(Math.abs(leg3.currentTime - 14.145) < 0.05, `expected forced seek to ~14.145s, got ${leg3.currentTime}`);
  const lastFrame = ctx.frames.at(-1);
  assert.equal(lastFrame.leg, 3);
  assert.ok(Math.abs(lastFrame.videoTime - 14.145) < 0.05);
});

test('engine: jumping from Intro directly to Leg 3 never traps introOpacity=1 over the room', async () => {
  const ctx = bootEngine({ inertia: 1 });
  // Ensure videos[0] never advanced past 0.02s (firstLegPainted starts false)
  assert.equal(ctx.videos[0].currentTime, 0);
  const arrival = ctx.journey.advanceToVideoTime(3, 14.145, { ease: 1 });
  ctx.flushFrames(6);
  const outcome = await arrival;
  assert.equal(outcome, 'arrived');
  assert.equal(ctx.introEl.hidden, true, 'intro video must be hidden once journey is in leg 3');
  assert.equal(ctx.stage.getAttribute('data-intro'), 'gone');
  assert.equal(ctx.videos[3].hidden, false);
});

test('engine: mobile URL-bar resize mid-flight recalculates autoDrive.dest from destProgress and lands accurately', async () => {
  const ctx = bootEngine({ inertia: 0.25 });
  const arrival = ctx.journey.advanceToVideoTime(3, 14.145, { ease: 0.25 });

  // Advance a few frames, then simulate iOS/Android address bar collapsing mid-flight
  ctx.flushFrames(3);
  ctx.fireResize(932, 14352);
  ctx.flushFrames(80);

  const outcome = await arrival;
  assert.equal(outcome, 'arrived', 'resize mid-flight must not cancel or mis-land autoDrive');
  const state = ctx.journey.state();
  assert.equal(state.leg, 3);
  assert.ok(Math.abs(state.videoTime - 14.145) < 0.08, `expected ~14.145s after resize, got ${state.videoTime}`);
});

test('b/index.html: iOS certifyIOSRoom breaks loadedmetadata prime-then-pause rVFC deadlock and mounts seg4 directly after leg 0', async () => {
  let now = 0;
  const timers = [];
  const nextTimerId = () => timers.length + 1;

  function makeNode(attrs = {}) {
    const listeners = new Map();
    const map = new Map(Object.entries(attrs));
    const dataset = {};
    return {
      style: { setProperty() {} },
      dataset,
      hidden: false,
      textContent: '',
      duration: 15,
      readyState: 0,
      currentTime: 0,
      paused: true,
      src: '',
      playCalls: 0,
      loadCalls: 0,
      getAttribute(k) { return map.get(k) ?? null; },
      setAttribute(k, v) { map.set(k, String(v)); },
      removeAttribute(k) { map.delete(k); },
      addEventListener(type, fn, opts = {}) {
        const list = listeners.get(type) ?? [];
        list.push({ fn, once: opts.once === true });
        listeners.set(type, list);
      },
      emit(type) {
        const list = listeners.get(type) ?? [];
        listeners.set(type, list.filter((e) => !e.once));
        for (const e of list) e.fn({ type, target: this, preventDefault() {}, stopPropagation() {} });
      },
      load() { this.loadCalls += 1; },
      play() { this.playCalls += 1; this.paused = false; return Promise.resolve(); },
      pause() { this.paused = true; },
      requestVideoFrameCallback(cb) { this.frameCallback = cb; return 1; },
    };
  }

  const intro = makeNode({ 'data-src': 'assets/intro.mp4?v=media-20260804-1' });
  const rooms = [0, 1, 2, 3].map((i) => makeNode({
    'data-leg': String(i),
    'data-src': i === 0 ? 'assets/seg1.mp4?v=seg1-d-20260730' : `assets/seg${i + 1}.mp4?v=media-20260804-1`,
  }));
  const how = makeNode();
  const looks = makeNode();
  const sound = makeNode();
  const laptop = makeNode();
  const film = makeNode({ 'data-intro-pending': '1' });
  const root = makeNode();
  const loader = makeNode();
  const loaderBar = makeNode();
  const loaderPct = makeNode();
  const loaderBytes = makeNode();
  const loaderFiles = makeNode();
  const gateText = makeNode();
  const stage = makeNode();
  const track = makeNode();
  const allVideos = [intro, ...rooms];
  const windowListeners = new Map();

  let journeyState = { leg: 0, videoTime: 0.5, current: 0.1, local: 0.1, eased: 0.1, videoDuration: 15 };
  const videoAdvanceCalls = [];
  let resolveTravel = null;
  let onTerminalSettleRef = null;
  const terminalLockCalls = [];
  const surfaceUpdateCalls = [];
  const requestScrollCalls = [];
  let deckMode = 'camera';
  let deckReadyResolve = null;
  let laptopMountedHost = null;

  const doc = {
    documentElement: root,
    querySelector(sel) {
      if (sel === '[data-loader]') return loader;
      if (sel === '[data-loader-bar]') return loaderBar;
      if (sel === '[data-loader-pct]') return loaderPct;
      if (sel === '[data-loader-bytes]') return loaderBytes;
      if (sel === '[data-loader-files]') return loaderFiles;
      if (sel === '[data-sound]') return sound;
      if (sel === '[data-looks]') return looks;
      if (sel === '[data-how]') return how;
      if (sel === '[data-laptop-surface]') return laptop;
      if (sel === '[data-intro]') return intro;
      if (sel === '[data-film]') return film;
      if (sel === '[data-gate-text]') return gateText;
      if (sel === '[data-stage]') return stage;
      if (sel === '[data-track]') return track;
      const m = sel.match(/^video\[data-leg="(\d+)"\]$/);
      return m ? rooms[Number(m[1])] : null;
    },
    querySelectorAll(sel) { return sel === 'video[data-src]' ? allVideos : []; },
  };

  const win = {
    addEventListener(type, fn, opts = {}) {
      const list = windowListeners.get(type) ?? [];
      list.push({ fn, once: opts.once === true });
      windowListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type) ?? [];
      windowListeners.set(type, list.filter((e) => e.fn !== fn));
    },
    WardrobeMediaStrategy: mediaStrategy,
    WardrobeLoader: {
      load(urls, onProgress) {
        const files = urls.map((url) => ({ url, blobUrl: `blob:${url}`, done: true }));
        onProgress?.({ ratio: 1, loaded: 100, total: 100, files });
        return Promise.resolve({
          blobs: Object.fromEntries(urls.map((u) => [u, `blob:${u}`])),
          bytes: 100,
          unmeasurable: [],
          files,
        });
      },
    },
    WardrobeAudio: {
      create: () => ({
        unlock() {}, start: () => Promise.resolve(true),
        state: () => ({ muted: false, activeIndex: 0, paused: [false] }),
        setMuted() {}, toggleMute: () => false, setSpeed() {},
      }),
    },
    WardrobeScreenSurfaces: {
      create: () => ({
        update(frame) { surfaceUpdateCalls.push(frame); },
        addResult() {},
        wakeTelevision() {},
        mountLaptop(host) { laptopMountedHost = host; return true; },
        setLaptopTerminalLock(val) { terminalLockCalls.push(val); return val; },
      }),
    },
    WardrobePipelineDeck: {
      create(opts) {
        onTerminalSettleRef = opts.onTerminalSettle;
        const host = makeNode();
        const controller = {
          host,
          ready: new Promise((resolve) => { deckReadyResolve = () => resolve(controller); }),
          setProgress() { return 0; },
          requestScreenScroll() { requestScrollCalls.push(true); return true; },
          exitScreenScroll() { deckMode = 'camera'; },
          onCameraFrame(frame) { if (frame && frame.leg === 3 && frame.videoTime >= 14.125) deckMode = 'screen'; },
          state() { return { mode: deckMode, ready: true }; },
        };
        return controller;
      },
    },
    WardrobeJourney: {
      create: () => ({
        refreshGate() {},
        releaseAndAdvance() {},
        advanceTo() { return Promise.resolve('arrived'); },
        advanceToVideoTime(leg, seconds) {
          videoAdvanceCalls.push({ leg, seconds });
          return new Promise((resolve) => { resolveTravel = resolve; });
        },
        state: () => journeyState,
      }),
    },
    WardrobeUI: { create: () => ({ canAdvance: () => true, openLookLibrary() {} }) },
    score: null,
  };

  const sandbox = {
    window: win,
    document: doc,
    WardrobeMediaStrategy: win.WardrobeMediaStrategy,
    WardrobeLoader: win.WardrobeLoader,
    WardrobeAudio: win.WardrobeAudio,
    WardrobeScreenSurfaces: win.WardrobeScreenSurfaces,
    WardrobePipelineDeck: win.WardrobePipelineDeck,
    WardrobeJourney: win.WardrobeJourney,
    WardrobeUI: win.WardrobeUI,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
    performance: { now: () => now },
    Promise,
    MutationObserver: class { observe() {} },
    setTimeout(cb, delay = 0) {
      const id = nextTimerId();
      timers.push({ id, cb, due: now + delay, cancelled: false });
      return id;
    },
    clearTimeout(id) {
      const entry = timers.find((t) => t.id === id);
      if (entry) entry.cancelled = true;
    },
    console,
    Math,
    isFinite,
  };

  function advanceTime(ms) {
    const target = now + ms;
    while (true) {
      const due = timers.filter((t) => !t.cancelled && t.due <= target).sort((a, b) => a.due - b.due);
      if (!due.length) break;
      const next = due[0];
      next.cancelled = true;
      now = next.due;
      next.cb();
    }
    now = target;
  }

  async function flushMicrotasks(n = 10) {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  }

  vm.runInNewContext(inlineBootstrap, sandbox, { filename: 'b/index.inline.js' });
  await flushMicrotasks();

  // Certify leg 0 via rVFC -> starts leg 1 prewarm
  rooms[0].readyState = 2;
  rooms[0].emit('loadeddata');
  rooms[0].readyState = 4;
  rooms[0].emit('canplaythrough');
  rooms[0].frameCallback(0, { mediaTime: 0.001 });
  assert.equal(rooms[1].src, 'assets/seg2.mp4?v=media-20260804-1');

  // Simulate user gesture early -> iosWakeRequested = true
  for (const entry of windowListeners.get('touchstart') ?? []) entry.fn({ type: 'touchstart' });

  // User clicks HOW while seg2 (rooms[1]) is STILL uncertified -> seg4 MUST mount immediately!
  how.emit('click');
  await flushMicrotasks();
  assert.equal(rooms[3].src, 'assets/seg4.mp4?v=media-20260804-1', 'HOW must mount seg4 immediately once leg 0 is certified');

  // Simulate loadedmetadata priming & pausing rooms[3] BEFORE loadeddata fires (classic iOS deadlock!)
  rooms[3].emit('loadedmetadata');
  await flushMicrotasks();
  advanceTime(130); // primeIOSFilm pauses rooms[3] and sets dataset.iosPrime = 'done'
  assert.equal(rooms[3].dataset.iosPrime, 'done');
  assert.equal(rooms[3].paused, true);

  const playsBeforeLoadedData = rooms[3].playCalls;
  rooms[3].readyState = 2;
  rooms[3].emit('loadeddata');
  rooms[3].readyState = 4;
  rooms[3].emit('canplaythrough');
  assert.ok(rooms[3].playCalls > playsBeforeLoadedData, 'certifyIOSRoom must re-prime an already-paused room after registering rVFC');

  // Even if WebKit STILL never invokes rVFC, advancing past 600ms + next poll tick breaks the deadlock cleanly!
  advanceTime(750);
  await flushMicrotasks();
  assert.equal(rooms[3].dataset.iosPrewarm, undefined, 'bounded 600ms fallback must certify rooms[3] and clear iosPrewarm');

  // Travel should now be active (1 call)
  assert.equal(videoAdvanceCalls.length, 1);
  assert.deepEqual(videoAdvanceCalls[0], { leg: 3, seconds: 14.145 });

  // Verify onTerminalSettle during active howTravelPending does NOT issue a competing advanceToVideoTime!
  assert.equal(typeof onTerminalSettleRef, 'function');
  const settlePromise = onTerminalSettleRef({ leg: 3, videoTime: 14.10 });
  assert.equal(videoAdvanceCalls.length, 1, 'onTerminalSettle must not supersede active howBtn flight');

  // Arrival occurs while videoTime is still settling at 13.98s (within 0.25s) AND before deckReadyResolve!
  journeyState = { leg: 3, videoTime: 13.98, current: 0.99, local: 0.99, eased: 0.99, videoDuration: 15 };
  resolveTravel('arrived');
  await flushMicrotasks();
  // Reveal must wait until pipelineDeck.ready finishes mounting
  assert.equal(laptop.getAttribute('data-how-visible'), null, 'reveal waits for pipelineDeck mount');

  // Resolve pipelineDeck.ready -> mounts laptop AND reveals cleanly!
  deckReadyResolve();
  await flushMicrotasks();
  assert.equal(await settlePromise, 'arrived');
  assert.ok(laptopMountedHost, 'pipelineDeck host must be mounted before reveal');
  assert.equal(laptop.getAttribute('data-how-visible'), '1', 'revealHowAtArrival must succeed within 0.25s settle window');
  assert.ok(terminalLockCalls.includes(true), 'revealHowAtArrival must force-lock laptop terminal');
  assert.ok(surfaceUpdateCalls.some((f) => f && f.leg === 3 && f.videoTime === 14.145), 'revealHowAtArrival must force-sync screenSurfaces.update');
  assert.equal(film.getAttribute('data-intro-pending'), null, 'arrival clears stale data-intro-pending');

  // Re-clicking HOW while already at laptop must NEVER clear data-how-visible (zero black flash!)
  journeyState = { leg: 3, videoTime: 14.145, current: 1, local: 1, eased: 1, videoDuration: 15 };
  let removedVisible = false;
  const origRemove = laptop.removeAttribute.bind(laptop);
  laptop.removeAttribute = (k) => { if (k === 'data-how-visible') removedVisible = true; origRemove(k); };
  const callsBeforeReclick = videoAdvanceCalls.length;
  const scrollsBeforeReclick = requestScrollCalls.length;
  how.emit('click');
  await flushMicrotasks();
  assert.equal(removedVisible, false, 're-clicking HOW at laptop must never clear data-how-visible');
  assert.equal(laptop.getAttribute('data-how-visible'), '1');
  assert.equal(videoAdvanceCalls.length, callsBeforeReclick, 're-clicking HOW at laptop does not restart flight');
  assert.ok(requestScrollCalls.length > scrollsBeforeReclick, 're-clicking HOW keeps screen scroll requested');
});

test('b/pipeline-deck.js: activates all 10 panels, disables scroll-snap, preserves mobile taps, scrolls on drag, and protects settling', async () => {
  const appendedStyles = [];
  const panels = Array.from({ length: 10 }, () => {
    const classes = new Set(['panel']);
    return {
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
    };
  });
  let scrollEvents = 0;
  const deckEl = {
    scrollTop: 0,
    scrollHeight: 8000,
    clientHeight: 800,
    dispatchEvent(ev) { if (ev && ev.type === 'scroll') scrollEvents += 1; },
  };
  const shadow = {
    innerHTML: '',
    host: null,
    ownerDocument: null,
    appendChild(node) {
      if (node && node.tagName === 'STYLE') appendedStyles.push(node.textContent || '');
      return node;
    },
    querySelector(sel) { return sel === '#deck' ? deckEl : null; },
    querySelectorAll(sel) { return sel === '.panel' ? panels : []; },
    addEventListener() {},
  };
  const hostAttrs = new Map();
  const host = {
    className: '',
    tabIndex: 0,
    setAttribute(k, v) { hostAttrs.set(k, String(v)); },
    removeAttribute(k) { hostAttrs.delete(k); },
    getAttribute(k) { return hostAttrs.get(k) ?? null; },
    focus() {},
    getBoundingClientRect() { return { height: 200 }; },
    attachShadow() { shadow.host = host; return shadow; },
  };
  const doc = {
    createElement(tag) {
      if (tag === 'div') return host;
      return { tagName: tag.toUpperCase(), textContent: '', setAttribute() {} };
    },
  };
  shadow.ownerDocument = doc;

  const winListeners = new Map();
  const scrollTos = [];
  const win = {
    document: doc,
    innerHeight: 852,
    scrollY: 10000,
    scrollTo(_x, y) { this.scrollY = y; scrollTos.push(y); },
    addEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      winListeners.set(type, list.filter((f) => f !== fn));
    },
    requestAnimationFrame(cb) { cb(); return 1; },
  };

  function dispatchWin(type, event) {
    for (const fn of winListeners.get(type) ?? []) fn(event);
  }

  function makeTouchEvent(y, path = []) {
    let prevented = false;
    let stopped = false;
    return {
      touches: [{ clientY: y }],
      composedPath: () => path,
      target: path[0] || null,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      get prevented() { return prevented; },
      get stopped() { return stopped; },
    };
  }

  const parsedMock = {
    head: { querySelectorAll: () => [{ textContent: '.deck{scroll-snap-type:y mandatory}.panel .node{opacity:0}' }] },
    body: {
      childNodes: [],
      querySelectorAll: () => [{ getAttribute: () => '', textContent: '/* ok */' }],
    },
  };
  const sandbox = {
    window: win,
    globalThis: win,
    document: doc,
    crypto: globalThis.crypto,
    TextDecoder,
    Uint8Array,
    Promise,
    Event: class { constructor(t) { this.type = t; } },
    DOMParser: class { parseFromString() { return parsedMock; } },
    fetch: async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => howBytes.buffer.slice(howBytes.byteOffset, howBytes.byteOffset + howBytes.byteLength),
    }),
  };

  vm.runInNewContext(deckSource, sandbox, { filename: 'b/pipeline-deck.js' });

  const lockCalls = [];
  let resolveSettle = null;
  const controller = win.WardrobePipelineDeck.create({
    surface: {
      laptopWindow: () => ({ leg: 3, first: 11.5, last: 14.145 }),
      setLaptopTerminalLock: (v) => { lockCalls.push(v); return v; },
    },
    onTerminalSettle: () => new Promise((r) => { resolveSettle = r; }),
  });
  await controller.ready;

  // 1. All 10 panels marked .on + CSS forces visibility and disables scroll-snap
  assert.equal(panels.every((p) => p.classList.contains('on')), true, 'all 10 panels must have .on at mount');
  assert.ok(appendedStyles.some((s) => /scroll-snap-type:none !important/.test(s)), 'scroll-snap-type must be disabled');
  assert.ok(appendedStyles.some((s) => /\.panel \.node,\.panel \.fail,\.panel \.sheet,\.panel \.bp g\.u\{opacity:1 !important/.test(s)),
    'all panel children must be forced visible in ShadowRoot CSS');

  // 2. setProgress(0) dispatches scroll so #count/#prog/#dots stay in sync
  const beforeScroll = scrollEvents;
  controller.setProgress(0);
  assert.ok(scrollEvents > beforeScroll, 'setProgress must dispatch scroll event');

  // 3. Enter settling mode -> pointerdown on stage stops propagation, pointerdown on chrome nav passes through
  controller.onCameraFrame({ leg: 3, videoTime: 14.145 });
  assert.equal(controller.state().mode, 'settling');

  const stagePointer = makeTouchEvent(200, [{ nodeType: 1, tagName: 'DIV', classList: { contains: () => false }, hasAttribute: () => false }]);
  dispatchWin('pointerdown', stagePointer);
  assert.equal(stagePointer.stopped, true, 'non-nav pointerdown during settling must stop propagation');

  const navBtnNode = { nodeType: 1, tagName: 'BUTTON', classList: { contains: () => false }, hasAttribute: (a) => a === 'data-looks' };
  const navPointer = makeTouchEvent(800, [navBtnNode]);
  dispatchWin('pointerdown', navPointer);
  assert.equal(navPointer.stopped, false, 'chrome nav pointerdown during settling must NOT be blocked');

  // Finish settling -> screen mode
  resolveSettle('arrived');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(controller.state().mode, 'screen');
  assert.equal(lockCalls.at(-1), true);

  // 4. Tap (<= 4px move) on a deck node MUST NOT call preventDefault() so click fires on mobile!
  const deckNode = { nodeType: 1, tagName: 'BUTTON', classList: { contains: () => false }, hasAttribute: () => false };
  const tapStart = makeTouchEvent(300, [deckNode]);
  const tapTinyMove = makeTouchEvent(298, [deckNode]);
  dispatchWin('touchstart', tapStart);
  dispatchWin('touchmove', tapTinyMove);
  dispatchWin('touchend', {});
  assert.equal(tapStart.prevented, false, 'touchstart must never call preventDefault()');
  assert.equal(tapTinyMove.prevented, false, 'micro-jitter <= 4px must not prevent synthetic click');
  assert.equal(deckEl.scrollTop, 0);

  // 5. Tap on #drawer-close and .scrim and .chrome-actions must never be prevented
  const drawerCloseNode = { nodeType: 1, id: 'drawer-close', classList: { contains: (c) => c === 'drawer-close' }, hasAttribute: () => false };
  const closeTouch = makeTouchEvent(100, [drawerCloseNode]);
  dispatchWin('touchstart', closeTouch);
  assert.equal(closeTouch.prevented, false);

  const navTouch = makeTouchEvent(800, [navBtnNode]);
  dispatchWin('touchstart', navTouch);
  assert.equal(navTouch.prevented, false);

  // 6. Real vertical drag > 4px scrolls the deck and calls preventDefault on touchmove
  const dragStart = makeTouchEvent(400, [deckNode]);
  const dragMove = makeTouchEvent(320, [deckNode]); // delta = 80, scaled by 800/200 = 4 -> +320
  dispatchWin('touchstart', dragStart);
  dispatchWin('touchmove', dragMove);
  dispatchWin('touchend', {});
  assert.equal(dragStart.prevented, false);
  assert.equal(dragMove.prevented, true, 'real drag > 4px must prevent page scroll');
  assert.equal(deckEl.scrollTop, 320);

  // 7. Clean reverse-release from top returns to camera without stranding
  deckEl.scrollTop = 0;
  const revStart = makeTouchEvent(200, [deckNode]);
  const revMove = makeTouchEvent(240, [deckNode]); // delta = -40 * 4 = -160 > 72px threshold
  dispatchWin('touchstart', revStart);
  dispatchWin('touchmove', revMove);
  dispatchWin('touchend', {});
  assert.equal(controller.state().mode, 'camera', 'reverse pull past threshold must return to camera mode');
  assert.equal(lockCalls.at(-1), false, 'reverse release must unlock laptop terminal');
  assert.ok(scrollTos.length > 0 && scrollTos.at(-1) < 10000, 'reverse release must step scroll back cleanly');

  controller.destroy();
});

test('mobile.css: suppresses .mobile-attention flicker during auto-flight and HOW reveal', () => {
  assert.match(mobileCssSource, /html\[data-auto="1"\]\s+\.stage\[data-leg="0"\]\[data-station="1"\]\s+\.mobile-attention:not\(\[hidden\]\)/);
  assert.match(mobileCssSource, /html\[data-how-reveal="1"\]\s+\.stage\[data-leg="0"\]\[data-station="1"\]\s+\.mobile-attention:not\(\[hidden\]\)/);
  assert.match(mobileCssSource, /\.stage:has\(\.laptop-surface\[data-how-reveal="1"\]\)\s+\.mobile-attention:not\(\[hidden\]\)/);
});

test('screen-surfaces.js: clearResults and resetResults cleanly empty TV results and hide TV surface', () => {
  const tvGallery = { innerHTML: '' };
  const tvContent = { style: { setProperty() {} } };
  const tv = {
    hidden: false,
    dataset: { wake: '1' },
    style: {},
    setAttribute() {},
    querySelector(sel) {
      if (sel === '[data-tv-gallery]') return tvGallery;
      if (sel === '.tv-surface__content') return tvContent;
      return null;
    },
  };
  const laptopPage = { innerHTML: '', appendChild() {} };
  const laptop = {
    hidden: true,
    style: {},
    classList: { add() {}, remove() {} },
    setAttribute() {},
    querySelector(sel) { return sel === '[data-laptop-page]' ? laptopPage : null; },
  };
  const film = {
    clientWidth: 1920,
    clientHeight: 1080,
    querySelector(sel) {
      if (sel === '[data-tv-surface]') return tv;
      if (sel === '[data-laptop-surface]') return laptop;
      return null;
    },
  };

  const instance = screenSurfacesMod.create({ film });
  assert.equal(typeof instance.clearResults, 'function');
  assert.equal(typeof instance.resetResults, 'function');

  instance.addResult({ kind: 'look', aspect: '9:16', urls: ['sample-look.png'] });
  assert.equal(instance.state().results.length, 1);
  assert.ok(tvGallery.innerHTML.includes('sample-look.png'));

  assert.equal(instance.clearResults(), true);
  assert.equal(instance.state().results.length, 0);
  assert.equal(instance.state().activeResult, -1);
  assert.equal(tvGallery.innerHTML, '');
  assert.equal(tv.hidden, true);
  assert.equal(tv.dataset.wake, '0');

  instance.addResult({ kind: 'look', aspect: '9:16', urls: ['sample-look-2.png'] });
  assert.equal(instance.state().results.length, 1);
  assert.equal(instance.resetResults(), true);
  assert.equal(instance.state().results.length, 0);
  assert.equal(tvGallery.innerHTML, '');
  assert.equal(tv.hidden, true);
});
