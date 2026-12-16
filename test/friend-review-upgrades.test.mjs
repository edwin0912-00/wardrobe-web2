import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const CYRILLIC_RE = /[А-Яа-яЁёІіЇїЄєҐґ]/;

const [uiJs, indexHtml, styleCss, mobileCss] = await Promise.all([
  readFile(new URL('../ui.js', import.meta.url), 'utf8'),
  readFile(new URL('../b/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../style.css', import.meta.url), 'utf8'),
  readFile(new URL('../mobile.css', import.meta.url), 'utf8'),
]);

function stripJsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let lastSig = '';
  const regexPrev = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '\n']);

  function lastKeyword(buf) {
    const m = buf.match(/([A-Za-z_$][\w$]*)\s*$/);
    return m ? m[1] : '';
  }

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\'' || ch === '"' || ch === '`') {
      const q = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === q) break;
      }
      lastSig = q;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && (regexPrev.has(lastSig) || ['return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete'].includes(lastKeyword(out)))) {
      out += ch;
      i += 1;
      let inClass = false;
      while (i < n) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) {
            out += source[i];
            i += 1;
          }
          break;
        }
        i += 1;
      }
      lastSig = '/';
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) lastSig = ch;
    else if (ch === '\n') lastSig = '\n';
    i += 1;
  }
  return out;
}

function stripHtmlAndScriptComments(html) {
  const withoutHtmlComments = html.replace(/<!--[\s\S]*?-->/g, '');
  return withoutHtmlComments.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_, open, body, close) => {
    return open + stripJsComments(body) + close;
  });
}

function createHarness({ sfx = null, fakeClockStart = 1_700_000_000_000 } = {}) {
  let now = fakeClockStart;
  let intervalSeq = 0;
  const intervals = new Map();
  let showInnerHtmlWrites = 0;
  let elapsedNode = null;
  let liveOrbNode = null;
  let canvasNode = null;
  let stageNode = null;
  let barNode = null;

  function makeEl(attrs = {}, classes = []) {
    const map = new Map(Object.entries(attrs));
    const classSet = new Set(classes);
    const el = {
      hidden: false,
      disabled: false,
      textContent: '',
      style: { width: '', setProperty() {} },
      dataset: {},
      classList: {
        add(c) { classSet.add(c); },
        remove(c) { classSet.delete(c); },
        contains(c) { return classSet.has(c); }
      },
      parentNode: { insertBefore() {}, appendChild() {} },
      getAttribute(k) { return map.get(k) ?? null; },
      setAttribute(k, v) { map.set(k, String(v)); },
      removeAttribute(k) { map.delete(k); },
      hasAttribute(k) { return map.has(k); },
      matches(sel) {
        return sel.split(',').map((s) => s.trim()).some((part) => {
          if (part.startsWith('.')) return classSet.has(part.slice(1));
          if (part.startsWith('[') && part.endsWith(']')) return map.has(part.slice(1, -1));
          return false;
        });
      },
      closest(sel) {
        if (sel.startsWith('[') && sel.endsWith(']')) {
          const inner = sel.slice(1, -1);
          const eq = inner.indexOf('=');
          if (eq >= 0) {
            const k = inner.slice(0, eq);
            const v = inner.slice(eq + 1).replace(/^["']|["']$/g, '');
            return map.get(k) === v ? el : null;
          }
          return map.has(inner) ? el : null;
        }
        return null;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
    };
    return el;
  }

  const askRoot = makeEl({ 'data-ui-ask': '' });
  askRoot.innerHTML = '';

  let rawShowHtml = '';
  const showRoot = makeEl({ 'data-ui-show': '' });
  Object.defineProperty(showRoot, 'innerHTML', {
    get() { return rawShowHtml; },
    set(val) {
      rawShowHtml = String(val);
      showInnerHtmlWrites += 1;
      const elapsedMatch = rawShowHtml.match(/data-pending-elapsed[^>]*>([^<]*)<\/span>/);
      const liveMatch = rawShowHtml.match(/data-orb-live="([^"]+)"/);
      if (elapsedMatch) {
        elapsedNode = { textContent: elapsedMatch[1] };
      } else {
        elapsedNode = null;
      }
      if (liveMatch) {
        const canonMatch = rawShowHtml.match(/data-orb-canon="([^"]+)"/);
        const stageMatch = rawShowHtml.match(/data-orb-stage[^>]*>([^<]*)<\/span>/);
        const barMatch = rawShowHtml.match(/data-orb-bar style="width:([^"]+)"/);
        canvasNode = makeEl({ 'data-orb-canvas': '', 'data-orb-canon': canonMatch ? canonMatch[1] : 'listening' });
        stageNode = { textContent: stageMatch ? stageMatch[1] : '' };
        barNode = { style: { width: barMatch ? barMatch[1] : '' } };
        liveOrbNode = {
          kind: liveMatch[1],
          querySelector(sel) {
            if (sel === '[data-orb-canvas]') return canvasNode;
            if (sel === '[data-orb-stage]') return stageNode;
            if (sel === '[data-orb-bar]') return barNode;
            if (sel === '[data-pending-elapsed]') return elapsedNode;
            return null;
          }
        };
      } else {
        liveOrbNode = null;
        canvasNode = null;
        stageNode = null;
        barNode = null;
      }
    }
  });
  showRoot.querySelector = (sel) => {
    if (sel === '[data-pending-elapsed]') return elapsedNode;
    const m = sel.match(/^\[data-orb-live="([^"]+)"\]$/);
    if (m && liveOrbNode && liveOrbNode.kind === m[1]) return liveOrbNode;
    return null;
  };
  showRoot.querySelectorAll = (sel) => (sel === '[data-orb-canvas]' && canvasNode ? [canvasNode] : []);

  const stage = makeEl({ 'data-stage': '', 'data-station': '1', 'data-leg': '0' });
  const docListeners = new Map();
  const doc = {
    body: makeEl(),
    documentElement: makeEl(),
    createComment() { return {}; },
    createElement() { return makeEl(); },
    querySelector(sel) {
      if (sel === '[data-ui-ask]') return askRoot;
      if (sel === '[data-ui-show]') return showRoot;
      if (sel === '[data-stage]') return stage;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-orb-canvas]' && canvasNode) return [canvasNode];
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    emit(type, ev) {
      for (const fn of docListeners.get(type) || []) fn(ev);
    },
  };

  const orbStates = [];
  const bridgeSubscribers = [];
  let bridgeState = { availability: 'ready', phase: 'idle', activeKind: null, releaseSha: 'testsha' };
  const bridge = {
    state: () => bridgeState,
    subscribe(cb) {
      bridgeSubscribers.push(cb);
      return () => {};
    },
    emit(next) {
      bridgeState = next;
      for (const cb of bridgeSubscribers.slice()) cb(next);
    },
    canStartLook: () => true,
    createLook: () => Promise.resolve({ run_id: 'run_42' }),
    createShoot: () => Promise.resolve(),
    createBackground: () => Promise.resolve(),
    createVideo: () => Promise.resolve(),
  };

  class FakeDate extends Date {
    static now() { return now; }
  }

  const win = {
    document: doc,
    innerWidth: 1000,
    location: { href: 'https://site.madeforthisjob.com/', origin: 'https://site.madeforthisjob.com', search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    setInterval(fn, ms) {
      const id = ++intervalSeq;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    WardrobeThinkingOrb: {
      create(canvas, initialState) {
        return {
          setState(state) {
            orbStates.push({ canvas, state });
          },
          destroy() {},
          initialState,
        };
      }
    },
    wardrobeAudio: sfx ? { sfx } : null,
  };

  const sandbox = {
    window: win,
    globalThis: win,
    document: doc,
    Date: FakeDate,
    URL,
    MutationObserver: class { observe() {} },
    Promise,
    setTimeout: win.setTimeout,
    clearTimeout: win.clearTimeout,
    setInterval: win.setInterval,
    clearInterval: win.clearInterval,
    navigator: {},
    console,
  };

  vm.runInNewContext(uiJs, sandbox, { filename: 'ui.js' });
  const ui = win.WardrobeUI.create({ bridge });

  return {
    ui,
    WardrobeUI: win.WardrobeUI,
    bridge,
    askRoot,
    showRoot,
    doc,
    makeEl,
    orbStates,
    intervals,
    get showInnerHtmlWrites() { return showInnerHtmlWrites; },
    get elapsedNode() { return elapsedNode; },
    get stageNode() { return stageNode; },
    get barNode() { return barNode; },
    get canvasNode() { return canvasNode; },
    advanceSeconds(sec) {
      now += sec * 1000;
      for (const entry of Array.from(intervals.values())) {
        entry.fn();
      }
    },
    advanceMs(ms) {
      now += ms;
    },
  };
}

test('1. live stage-by-stage look progress maps all 5 stages, morphs orb without recreating canvas, and ticks elapsed timer non-destructively', () => {
  const h = createHarness();

  // Pure mapping check across all 5 stages
  const s1 = h.WardrobeUI.pendingLookProgress({ phase: 'QUEUED' });
  assert.deepEqual({ step: s1.step, label: s1.label, orbState: s1.orbState }, {
    step: 1, label: 'Preparing photo & garments', orbState: 'listening'
  });
  const s1Default = h.WardrobeUI.pendingLookProgress(null);
  assert.equal(s1Default.step, 1);

  const s2 = h.WardrobeUI.pendingLookProgress({ visual_checkpoint: { stage: 'GARMENT_CUTOUT' } });
  assert.deepEqual({ step: s2.step, label: s2.label, orbState: s2.orbState }, {
    step: 2, label: 'Isolating garments', orbState: 'searching'
  });

  const s3 = h.WardrobeUI.pendingLookProgress({ visual_checkpoint: { stage: 'AVATAR_GENERATION' } });
  assert.deepEqual({ step: s3.step, label: s3.label, orbState: s3.orbState }, {
    step: 3, label: 'Building studio avatar', orbState: 'shaping'
  });

  const s4 = h.WardrobeUI.pendingLookProgress({ visual_checkpoint: { stage: 'TRY_ON_DRESSING' } });
  assert.deepEqual({ step: s4.step, label: s4.label, orbState: s4.orbState }, {
    step: 4, label: 'Fitting your look', orbState: 'composing'
  });

  const s5 = h.WardrobeUI.pendingLookProgress({ visual_checkpoint: { stage: 'OUTFIT_QA' } });
  assert.deepEqual({ step: s5.step, label: s5.label, orbState: s5.orbState }, {
    step: 5, label: 'Studio quality check', orbState: 'working'
  });

  // Drive live bridge pending run through stages and ticks
  h.bridge.emit({
    availability: 'ready',
    phase: 'uploading',
    activeKind: 'look',
    run: { run_id: 'run_stage_1', phase: 'UPLOADING' }
  });

  assert.match(h.showRoot.innerHTML, /01 \/ 05 · Preparing photo &amp; garments/);
  assert.match(h.showRoot.innerHTML, /class="orbfield__track"/);
  assert.match(h.showRoot.innerHTML, /data-pending-elapsed>0:00<\/span>/);
  assert.match(h.showRoot.innerHTML, /Usually 1–2 min · stays saved in Looks/);
  assert.equal(h.intervals.size, 1, '1000ms elapsed timer must start while pending');
  assert.equal(h.orbStates.at(-1)?.state, 'listening');

  const writesAfterMount = h.showInnerHtmlWrites;

  // Tick 75 seconds -> updates ONLY [data-pending-elapsed] in place (ZERO innerHTML replacement!)
  h.advanceSeconds(75);
  assert.equal(h.showInnerHtmlWrites, writesAfterMount, 'Elapsed timer tick must NEVER call setShowHtml');
  assert.equal(h.elapsedNode.textContent, '1:15');

  // Advance backend stage -> updates stage label, bar width, and orb canon in place without tearing down canvas!
  h.bridge.emit({
    availability: 'ready',
    phase: 'running',
    activeKind: 'look',
    run: { run_id: 'run_stage_1', phase: 'RUNNING', visual_checkpoint: { stage: 'AVATAR' } }
  });
  assert.equal(h.showInnerHtmlWrites, writesAfterMount, 'Stage transition updates mounted orb in place');
  assert.equal(h.stageNode.textContent, '03 / 05 · Building studio avatar');
  assert.equal(h.barNode.style.width, '58%');
  assert.equal(h.canvasNode.getAttribute('data-orb-canon'), 'shaping');
  assert.equal(h.orbStates.at(-1)?.state, 'shaping');

  // Complete look -> clears interval cleanly
  h.bridge.emit({
    availability: 'ready',
    phase: 'completed',
    activeKind: 'look',
    run: { run_id: 'run_stage_1', phase: 'COMPLETED' },
    savedLook: { look_id: 'look_stage_1' },
    result: { kind: 'look', mediaUrl: '/api/runs/run_stage_1/image', urls: ['/api/runs/run_stage_1/image'] }
  });
  assert.equal(h.intervals.size, 0, 'Elapsed timer must clean up automatically on completion');

  // Pending action (shoot / bg / fash) also gets non-destructive elapsed timer & cleanup
  h.bridge.emit({
    availability: 'ready',
    phase: 'running',
    activeKind: 'shoot',
    requestedAspect: '9:16',
    run: { run_id: 'run_stage_1', phase: 'COMPLETED' }
  });
  assert.match(h.showRoot.innerHTML, /Creating frames/);
  assert.match(h.showRoot.innerHTML, /data-pending-elapsed>0:00<\/span>/);
  assert.equal(h.intervals.size, 1);
  const writesDuringAction = h.showInnerHtmlWrites;
  h.advanceSeconds(12);
  assert.equal(h.showInnerHtmlWrites, writesDuringAction);
  assert.equal(h.elapsedNode.textContent, '0:12');

  h.bridge.emit({
    availability: 'ready',
    phase: 'failed',
    activeKind: 'shoot',
    error: { code: 'RETRY_AVAILABLE' }
  });
  assert.equal(h.intervals.size, 0, 'Elapsed timer must clean up automatically on action failure');
});

test('2. zero Cyrillic characters in ui.js and b/index.html code/markup', () => {
  assert.equal(CYRILLIC_RE.test(stripJsComments(uiJs)), false, 'ui.js must contain zero Cyrillic');
  assert.equal(CYRILLIC_RE.test(stripHtmlAndScriptComments(indexHtml)), false, 'b/index.html must contain zero Cyrillic');
});

test('3. Telegram WebView vertical swipe guard, overscroll-behavior-y: none, and atmospheric 4D rack veil', () => {
  assert.match(indexHtml, /window\.Telegram\s*&&\s*window\.Telegram\.WebApp/);
  assert.match(indexHtml, /disableVerticalSwipes/);
  assert.match(indexHtml, /window\.wardrobeAudio\s*=\s*audio/);
  assert.match(styleCss, /overscroll-behavior-y:\s*none/);
  assert.match(mobileCss, /overscroll-behavior-y:\s*none/);
  assert.match(styleCss, /\.rack-layer\s*\{[\s\S]*background:\s*#0f100f[\s\S]*scale\(1\.016\)[\s\S]*380ms\s+cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)/);
  assert.match(styleCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.rack-layer[\s\S]*transform:\s*none/);

  // Behavioral check on Telegram WebApp guard inside b/index.html's last script
  let expanded = 0;
  let disabledSwipes = 0;
  const tgGuardMatch = indexHtml.match(/if\s*\(window\.Telegram\s*&&\s*window\.Telegram\.WebApp\)\s*\{[\s\S]*?catch\s*\(_\)\s*\{\s*\}\s*\}/);
  assert.ok(tgGuardMatch, 'Telegram WebApp guard block must exist in b/index.html');
  vm.runInNewContext(tgGuardMatch[0], {
    window: {
      Telegram: {
        WebApp: {
          expand() { expanded += 1; },
          disableVerticalSwipes() { disabledSwipes += 1; },
        }
      }
    }
  });
  assert.equal(expanded, 1);
  assert.equal(disabledSwipes, 1);
});

test('4. face-safe object-position 50% 22% framing and close-up selfie reassurance copy in Step 01 / 03', () => {
  const h = createHarness();
  assert.match(
    h.askRoot.innerHTML,
    /Portraits and close-up selfies work — proportions balance automatically\./,
    'Step 01 / 03 askPerson() must render calm close-up selfie reassurance copy'
  );
  assert.match(
    styleCss,
    /\.pslot--main\s+\.pslot__img[\s\S]*\.slot--main\s+img\s*\{[\s\S]*object-fit:\s*cover;[\s\S]*object-position:\s*50%\s+22%;/,
    'style.css must frame person preview images with object-fit: cover and object-position: 50% 22%'
  );
});

test('5. spatial SFX hooks wire touch, fabric, arrival, and throttled mouse hover with clamped stereo pan', () => {
  const calls = [];
  const sfx = {
    playTouch(pan) { calls.push(['touch', pan]); },
    playFabric(pan, weight) { calls.push(['fabric', pan, weight]); },
    playArrival(pan) { calls.push(['arrival', pan]); },
    playHoverTick(pan) { calls.push(['hover', pan]); },
  };
  const h = createHarness({ sfx });

  // Touch on mirror button with right-side clientX (1000px / 1000px -> +0.7)
  h.doc.emit('click', { target: h.makeEl({ 'data-presets': '' }), clientX: 1000 });
  assert.equal(calls.at(-1)[0], 'touch');
  assert.ok(Math.abs(calls.at(-1)[1] - 0.7) < 0.001);

  // Fabric on preset click with left-side clientX (0px -> -0.7)
  h.doc.emit('click', { target: h.makeEl({ 'data-preset': '0' }), clientX: 0 });
  assert.equal(calls.at(-1)[0], 'fabric');
  assert.ok(Math.abs(calls.at(-1)[1] - (-0.7)) < 0.001);
  assert.equal(calls.at(-1)[2], 0.65);

  // Arrival on opening 4D Wardrobe ([data-rack-open])
  h.doc.emit('click', { target: h.makeEl({ 'data-rack-open': '' }), clientX: 500 });
  assert.deepEqual(calls.at(-1), ['arrival', 0]);

  // Arrival on look completion
  const callsBeforeArrival = calls.length;
  h.bridge.emit({
    availability: 'ready',
    phase: 'completed',
    activeKind: 'look',
    run: { run_id: 'run_sfx_1' },
    savedLook: { look_id: 'look_sfx_1' },
    result: { kind: 'look', mediaUrl: '/api/runs/run_sfx_1/image', urls: ['/api/runs/run_sfx_1/image'] }
  });
  assert.equal(calls.length, callsBeforeArrival + 1);
  assert.deepEqual(calls.at(-1), ['arrival', 0]);

  // Hover tick: mouse only, throttled >= 140ms
  const ctaBtn = h.makeEl({}, ['glass__cta']);
  h.doc.emit('pointerenter', { pointerType: 'touch', target: ctaBtn, clientX: 500 });
  assert.equal(calls.filter((c) => c[0] === 'hover').length, 0, 'touch pointerenter must not trigger hover SFX');

  h.doc.emit('pointerenter', { pointerType: 'mouse', target: ctaBtn, clientX: 500 });
  assert.equal(calls.filter((c) => c[0] === 'hover').length, 1);

  // Within 140ms -> throttled
  h.advanceMs(80);
  h.doc.emit('pointerenter', { pointerType: 'mouse', target: ctaBtn, clientX: 500 });
  assert.equal(calls.filter((c) => c[0] === 'hover').length, 1, 'rapid hover within 140ms must be throttled');

  // After >= 140ms -> fires again
  h.advanceMs(100);
  h.doc.emit('pointerenter', { pointerType: 'mouse', target: ctaBtn, clientX: 250 });
  assert.equal(calls.filter((c) => c[0] === 'hover').length, 2);

  // Safe no-op when audio is absent or throws
  const silent = createHarness({ sfx: null });
  assert.doesNotThrow(() => {
    silent.doc.emit('click', { target: silent.makeEl({ 'data-rack-open': '' }), clientX: 100 });
    silent.doc.emit('click', { target: silent.makeEl({ 'data-preset': '0' }), clientX: 100 });
  });
});

test('6. normalizeRackDemoUrl accepts expanded 12-piece studio & sample garment URLs and blocks traversal', () => {
  const h = createHarness();
  const norm = h.WardrobeUI.normalizeRackDemoUrl;

  const validCases = [
    ['../demo/garment-trousers.jpg', '/b/demo/garment-trousers.jpg'],
    ['/b/demo/garment-trench.jpg', '/b/demo/garment-trench.jpg'],
    ['../demo/garment-boots.jpg', '/b/demo/garment-boots.jpg'],
    ['../demo/garment-tote.jpg', '/b/demo/garment-tote.jpg'],
    ['../demo/garment-overshirt.jpg', '/b/demo/garment-overshirt.jpg'],
    ['../demo/sample/sample-hoodie.jpg', '/b/demo/sample/sample-hoodie.jpg'],
    ['/b/demo/sample/sample-sneaker.jpg', '/b/demo/sample/sample-sneaker.jpg'],
    ['./demo/garment-blazer.jpg', '/b/demo/garment-blazer.jpg'],
  ];
  for (const [input, expected] of validCases) {
    assert.equal(norm(input), expected, `Expected ${input} -> ${expected}`);
  }

  assert.equal(norm('../demo/../secret.jpg'), null);
  assert.equal(norm('https://evil.example/demo/garment-tote.jpg'), null);
  assert.equal(norm('../demo/%2e%2e/secret.jpg'), null);
  assert.equal(norm(''), null);
});
