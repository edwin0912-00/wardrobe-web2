import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const EXPECTED_HOW_SHA256 = '113bf975e3969f96005e086076c6756d09d10cf5fb7a1ce97e37de55074f62fd';
const CYRILLIC_RE = /[А-Яа-яЁёІіЇїЄєҐґ]/;

const [howBytes, howHtml, deckJs, indexHtml, uiJs] = await Promise.all([
  readFile(new URL('../b/zeely-pipeline-clients.html', import.meta.url)),
  readFile(new URL('../b/zeely-pipeline-clients.html', import.meta.url), 'utf8'),
  readFile(new URL('../b/pipeline-deck.js', import.meta.url), 'utf8'),
  readFile(new URL('../b/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../ui.js', import.meta.url), 'utf8'),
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

function stripHtmlCommentsAndStripScriptComments(html) {
  const withoutHtmlComments = html.replace(/<!--[\s\S]*?-->/g, '');
  return withoutHtmlComments.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_, open, body, close) => {
    return open + stripJsComments(body) + close;
  });
}

function findCyrillicLines(source) {
  const hits = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (CYRILLIC_RE.test(lines[i])) {
      hits.push(`line ${i + 1}: ${lines[i].trim()}`);
    }
  }
  return hits;
}

test('HOW deck SHA-256 matches canonical Astra-approved HTML and pipeline-deck.js export', () => {
  const actualSha = createHash('sha256').update(howBytes).digest('hex');
  assert.equal(actualSha, EXPECTED_HOW_SHA256, 'b/zeely-pipeline-clients.html SHA-256 mismatch');

  const declared = deckJs.match(/var\s+SOURCE_SHA256\s*=\s*['"]([0-9a-f]{64})['"]/);
  assert.ok(declared, 'b/pipeline-deck.js must declare SOURCE_SHA256');
  assert.equal(declared[1], actualSha, 'SOURCE_SHA256 in b/pipeline-deck.js must match b/zeely-pipeline-clients.html');

  const sandbox = { window: {} };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(deckJs, sandbox, { filename: 'b/pipeline-deck.js' });
  assert.equal(
    sandbox.window.WardrobePipelineDeck?.sourceSha256,
    actualSha,
    'WardrobePipelineDeck.sourceSha256 runtime export must match SHA-256'
  );
});

test('HOW deck has zero Higgsfield mentions, zero Cyrillic, and zero external HTTP(S) URLs', () => {
  const higgsfieldMatches = howHtml.match(/higgsfield/gi) || [];
  assert.equal(higgsfieldMatches.length, 0, `Expected 0 higgsfield occurrences, found ${higgsfieldMatches.length}`);
  assert.equal(CYRILLIC_RE.test(howHtml), false, 'HOW deck must contain zero Cyrillic characters');
  assert.doesNotMatch(howHtml, /(?:src|href)=["']https?:/i, 'HOW deck must be 100% self-contained with zero external URLs');
  assert.doesNotMatch(howHtml, /<nav\b[^>]*class="bar-nav"/i, 'Embedded HOW deck must not include cross-site .bar-nav markup');
});

test('pipeline-deck.js hides .bar-nav and .hint inside ShadowRoot and b/index.html cache-busts HOW assets', () => {
  assert.match(
    deckJs,
    /\.bar-nav\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/,
    'b/pipeline-deck.js ShadowRoot CSS must unconditionally hide .bar-nav'
  );
  assert.match(
    deckJs,
    /\.hint\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/,
    'b/pipeline-deck.js ShadowRoot CSS must unconditionally hide .hint so Panel 01 metrics stay unobstructed'
  );
  assert.match(
    deckJs,
    /section\.panel:first-of-type\s*\.hero-strip\{height:auto;overflow:visible/,
    'b/pipeline-deck.js ShadowRoot CSS must keep Panel 01 hero-strip unclipped inside the 800px laptop aperture'
  );
  assert.match(
    deckJs,
    /section\.panel:first-of-type\s*\.hero-meta\s*\.l\{/,
    'b/pipeline-deck.js ShadowRoot CSS must size Panel 01 metric captions to clear the 800px laptop bezel'
  );
  assert.match(
    indexHtml,
    /<script\s+src="pipeline-deck\.js\?v=[^"]+"><\/script>/,
    'b/index.html must cache-bust pipeline-deck.js'
  );
  assert.match(
    indexHtml,
    /sourceUrl\s*:\s*['"]zeely-pipeline-clients\.html\?v=[^'"]+['"]/,
    'b/index.html must cache-bust zeely-pipeline-clients.html'
  );
});

test('b/index.html is 100% English-first, keeps Astra chrome hygiene, and has zero eager /rack/ preloads', () => {
  assert.match(indexHtml, /<html\s+lang="en">/i, 'b/index.html must declare lang="en"');

  const cleanHtml = stripHtmlCommentsAndStripScriptComments(indexHtml);
  const cyrillicHits = findCyrillicLines(cleanHtml);
  assert.deepEqual(cyrillicHits, [], `b/index.html has Cyrillic in visible markup/strings:\n${cyrillicHits.join('\n')}`);

  assert.match(indexHtml, /class="mark__build sr-only"/, 'BUILD identifier must stay visually hidden (sr-only)');
  assert.match(indexHtml, /class="hud"\s+data-readout\s+hidden/, 'HUD readout must remain hidden');
  assert.match(indexHtml, /data-rack-open[\s\S]*?>[\s\S]*?Wardrobe\s*<\/button>/);
  assert.match(indexHtml, /data-looks[\s\S]*?>[\s\S]*?Looks\s*<\/button>/);
  assert.match(indexHtml, /data-how[\s\S]*?>[\s\S]*?How it works\s*<\/button>/);

  assert.doesNotMatch(indexHtml, /<script[^>]+src=["'][^"']*rack\//i, 'No eager <script> preload for rack/');
  assert.doesNotMatch(indexHtml, /<iframe[^>]+src=["'][^"']*rack\//i, 'No eager <iframe src> preload for rack/');
  assert.doesNotMatch(indexHtml, /<link[^>]+href=["'][^"']*rack\//i, 'No eager <link> preload for rack/');
});

test('ui.js and pipeline-deck.js have zero Cyrillic in user-facing strings and preserve English exports', () => {
  const cleanUi = stripJsComments(uiJs);
  const uiHits = findCyrillicLines(cleanUi);
  assert.deepEqual(uiHits, [], `ui.js has Cyrillic in code/strings:\n${uiHits.join('\n')}`);

  const cleanDeck = stripJsComments(deckJs);
  const deckHits = findCyrillicLines(cleanDeck);
  assert.deepEqual(deckHits, [], `b/pipeline-deck.js has Cyrillic in code/strings:\n${deckHits.join('\n')}`);

  const sandbox = { window: {} };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(uiJs, sandbox, { filename: 'ui.js' });
  const exported = sandbox.window.WardrobeUI;
  assert.ok(exported && Array.isArray(exported.STEPS) && exported.STEPS.length === 3);
  for (const step of exported.STEPS) {
    assert.equal(CYRILLIC_RE.test(JSON.stringify(step)), false, `Step ${step.id} must be English`);
  }
  assert.equal(
    CYRILLIC_RE.test(JSON.stringify(exported.LIVE_LOOK_INCOMPLETE_COPY)),
    false,
    'LIVE_LOOK_INCOMPLETE_COPY must be English'
  );
});

test('behavioral: WardrobeUI renders English-only mirror scenes across person, items, presets, and error states', () => {
  function makeEl(attrs = {}) {
    const map = new Map(Object.entries(attrs));
    return {
      innerHTML: '',
      textContent: '',
      hidden: false,
      style: { setProperty() {} },
      dataset: {},
      classList: { add() {}, remove() {} },
      parentNode: { insertBefore() {}, appendChild() {} },
      getAttribute(k) { return map.get(k) ?? null; },
      setAttribute(k, v) { map.set(k, String(v)); },
      removeAttribute(k) { map.delete(k); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
    };
  }
  const askRoot = makeEl();
  const showRoot = makeEl();
  const stage = makeEl({ 'data-station': '1', 'data-leg': '0' });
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
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    location: { href: 'https://site.madeforthisjob.com/', origin: 'https://site.madeforthisjob.com', search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout() { return 1; },
    clearTimeout() {},
  };
  const sandbox = {
    window: win,
    globalThis: win,
    document: doc,
    URL,
    MutationObserver: class { observe() {} },
    Promise,
    setTimeout: win.setTimeout,
    clearTimeout: win.clearTimeout,
    navigator: {},
    console,
  };
  vm.runInNewContext(uiJs, sandbox, { filename: 'ui.js' });
  const ui = win.WardrobeUI.create({
    bridge: {
      state: () => ({ availability: 'ready', phase: 'idle', activeKind: null, releaseSha: '4e7592d' }),
      subscribe: () => () => {},
      canStartLook: () => true,
    }
  });
  assert.ok(ui, 'WardrobeUI.create must mount');
  assert.equal(CYRILLIC_RE.test(askRoot.innerHTML), false, 'Rendered person ask mirror must have 0 Cyrillic');
  assert.equal(CYRILLIC_RE.test(showRoot.innerHTML), false, 'Rendered initial show mirror must have 0 Cyrillic');
  assert.match(askRoot.innerHTML, /Choose a photo of yourself/);
  assert.match(askRoot.innerHTML, /Add your photo/);
  assert.match(askRoot.innerHTML, /Choose garments/);
  assert.match(showRoot.innerHTML, /Your look will appear here/);
  assert.match(uiJs, /Choose where to view your result\./);

  ui.showFailure('look', '');
  assert.equal(CYRILLIC_RE.test(showRoot.innerHTML), false, 'Rendered failure mirror must have 0 Cyrillic');
  assert.match(showRoot.innerHTML, /Try again/);

  const uiWithLook = win.WardrobeUI.create({
    bridge: {
      state: () => ({
        availability: 'ready',
        phase: 'idle',
        activeKind: null,
        releaseSha: '4e7592d',
        profile: {
          profile_id: 'prof_en',
          looks: [{ look_id: 'look_1', image_url: '/api/profile/looks/look_1/image' }]
        }
      }),
      subscribe: (cb) => {
        cb({
          availability: 'ready',
          phase: 'idle',
          activeKind: null,
          releaseSha: '4e7592d',
          profile: {
            profile_id: 'prof_en',
            looks: [{ look_id: 'look_1', image_url: '/api/profile/looks/look_1/image' }]
          }
        });
        return () => {};
      },
      canStartLook: () => true,
    }
  });
  assert.ok(uiWithLook);
  assert.equal(CYRILLIC_RE.test(askRoot.innerHTML), false, 'Rendered saved-look ask mirror must have 0 Cyrillic');
  assert.equal(CYRILLIC_RE.test(showRoot.innerHTML), false, 'Rendered saved-look show mirror must have 0 Cyrillic');
  assert.match(askRoot.innerHTML, /Look 1/);
  assert.match(askRoot.innerHTML, /Change pieces/);
  assert.match(showRoot.innerHTML, /Photoshoot/);
  assert.match(showRoot.innerHTML, /Fashion film/);
  assert.match(showRoot.innerHTML, /New scene/);
  assert.match(showRoot.innerHTML, /Live try-on/);

  const liveErr = uiWithLook.setLiveError({ code: 'LIVE_REFERENCE_INCOMPLETE_LOOK' });
  assert.equal(CYRILLIC_RE.test(JSON.stringify(liveErr)), false);
  assert.equal(CYRILLIC_RE.test(showRoot.innerHTML), false, 'Rendered live error mirror must have 0 Cyrillic');
  assert.match(showRoot.innerHTML, /A complete locked look is required/);
});

test('behavioral: pipeline-deck.js verifies canonical HOW SHA-256 and injects .bar-nav hide CSS into ShadowRoot', async () => {
  const appendedStyles = [];
  const shadow = {
    innerHTML: '',
    host: null,
    ownerDocument: null,
    appendChild(node) {
      if (node && node.tagName === 'STYLE') appendedStyles.push(node.textContent || '');
      return node;
    },
    querySelector(sel) {
      if (sel === '#deck') {
        return { scrollTop: 0, scrollHeight: 1000, clientHeight: 500, dispatchEvent() {} };
      }
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const host = {
    className: '',
    tabIndex: 0,
    setAttribute() {},
    removeAttribute() {},
    focus() {},
    attachShadow() { shadow.host = host; return shadow; },
  };
  const doc = {
    createElement(tag) {
      if (tag === 'div') return host;
      return { tagName: tag.toUpperCase(), textContent: '', setAttribute() {} };
    },
  };
  shadow.ownerDocument = doc;
  const win = {
    document: doc,
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame(cb) { cb(); return 1; },
  };
  const parsedMock = {
    head: { querySelectorAll: () => [{ textContent: '.bar-nav{display:flex}' }] },
    body: {
      childNodes: [],
      querySelectorAll: () => [{ getAttribute: () => '', textContent: '/* deck init */' }],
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
  vm.runInNewContext(deckJs, sandbox, { filename: 'b/pipeline-deck.js' });
  const deck = win.WardrobePipelineDeck.create({});
  await deck.ready;
  assert.equal(deck.state().ready, true, 'deck must become ready for canonical HOW bytes');
  assert.equal(deck.state().sourceSha256, EXPECTED_HOW_SHA256);
  assert.ok(
    appendedStyles.some((css) => /\.bar-nav\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/.test(css)),
    'ShadowRoot stylesheet must hide .bar-nav with display:none !important'
  );
  assert.ok(
    appendedStyles.some((css) => /\.hint\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/.test(css)),
    'ShadowRoot stylesheet must hide .hint with display:none !important'
  );
});

