import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const introSeq = require('../b/intro-sequence.js');

test('b/assets/intro-seq.bin is a valid WSEQ binary pack of 193 WebP frames', async () => {
  const buf = await readFile(new URL('../b/assets/intro-seq.bin', import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const pack = introSeq.parsePack(ab);

  assert.equal(pack.count, 193);
  assert.equal(pack.width, 1280);
  assert.equal(pack.height, 720);
  assert.ok(buf.byteLength < 3.5 * 1024 * 1024, `pack should stay compact (<3.5MB), got ${buf.byteLength}`);

  // Verify every single frame slice carries valid RIFF....WEBP magic bytes
  for (let i = 0; i < pack.count; i++) {
    const start = pack.offsets[i];
    const end = pack.offsets[i + 1];
    assert.ok(end > start + 16, `frame ${i} must be non-empty`);
    const slice = pack.bytes.subarray(start, end);
    assert.equal(String.fromCharCode(slice[0], slice[1], slice[2], slice[3]), 'RIFF');
    assert.equal(String.fromCharCode(slice[8], slice[9], slice[10], slice[11]), 'WEBP');
  }
});

test('parsePack fails closed on corrupt magic or truncated headers', () => {
  assert.throws(() => introSeq.parsePack(new ArrayBuffer(8)), /Invalid/);
  const badMagic = new Uint8Array(32);
  assert.throws(() => introSeq.parsePack(badMagic.buffer), /Bad intro sequence magic/);
});

test('WardrobeIntroSequence scrubs frames, enforces LRU bitmap eviction, and hides cleanly', async () => {
  const buf = await readFile(new URL('../b/assets/intro-seq.bin', import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  let drawn = 0;
  let closed = 0;
  let readyCalls = 0;
  const fakeCanvas = {
    width: 0,
    height: 0,
    hidden: true,
    style: { opacity: '0' },
    getBoundingClientRect: () => ({ width: 1280, height: 720 }),
    getContext: () => ({
      drawImage: () => { drawn++; },
    }),
  };

  const player = introSeq.create({
    canvas: fakeCanvas,
    url: 'assets/intro-seq.bin?v=test',
    maxCache: 8,
    fetch: async () => ({ ok: true, status: 200, arrayBuffer: async () => ab }),
    createImageBitmap: async () => ({ width: 1280, height: 720, close: () => { closed++; } }),
    onReady: () => { readyCalls++; },
  });

  const ok = await player.ready;
  assert.equal(ok, true);
  assert.equal(player.isReady(), true);
  assert.equal(readyCalls, 1);
  assert.equal(fakeCanvas.hidden, false);
  assert.ok(drawn >= 1);

  // Scrub across multiple positions and wait for async decodes
  for (const u of [0.15, 0.35, 0.55, 0.75, 0.95]) {
    player.render(u, 1, false);
    await new Promise((r) => setTimeout(r, 5));
  }
  const st = player.state();
  assert.ok(st.requestedIdx > 170, `expected requestedIdx near end, got ${st.requestedIdx}`);
  assert.ok(st.cacheSize <= 8, `LRU cache must stay <= maxCache (8), got ${st.cacheSize}`);
  assert.ok(closed > 0, 'evicted bitmaps must call .close() to bound iOS GPU RAM');

  // Hide when intro completes
  player.render(1, 0, true);
  assert.equal(fakeCanvas.hidden, true);
  assert.equal(fakeCanvas.style.opacity, '0');

  player.destroy();
  assert.equal(player.state().cacheSize, 0);
});

test('tier0 and tier1 clamp pendulum swing to restrained luxury bounds and enable anti-aliasing', async () => {
  const [tier0, tier1, engine] = await Promise.all([
    readFile(new URL('../b/rack/tier0.html', import.meta.url), 'utf8'),
    readFile(new URL('../b/rack/tier1.html', import.meta.url), 'utf8'),
    readFile(new URL('../engine.js', import.meta.url), 'utf8'),
  ]);

  assert.match(tier0, /clamp\(g\.swing \+ g\.swingVel \* dt, -0\.14, 0\.14\)/);
  assert.match(tier0, /smoothstep\(\.06, \.44, tx\.a\)/);
  assert.match(tier0, /EXT_texture_filter_anisotropic/);

  assert.match(tier1, /Math\.max\(-0\.14, Math\.min\(0\.14, g\.thetaZ/);
  assert.match(tier1, /Math\.max\(-0\.12, Math\.min\(0\.12, g\.thetaX/);
  assert.match(tier1, /alphaToCoverage:\s*true/);

  assert.match(engine, /_wardrobePendingSeek/);
  assert.match(engine, /introSequence/);
});

test('ui.js guards retryActive against missing server run_id and re-submits makeLook instead of throwing NO_RUN', async () => {
  const uiSrc = await readFile(new URL('../ui.js', import.meta.url), 'utf8');
  assert.match(uiSrc, /var hasRetryableServerJob = !!\(bState &&/);
  assert.match(uiSrc, /retryKind === 'look' && bState\.run && bState\.run\.run_id/);
  assert.match(uiSrc, /if \(retryKind === 'look' && hasMain\(\) && hasItems\(\)\) \{[\s\S]*?makeLook\(\);/);
  assert.match(uiSrc, /NO_RUN:\s*'No active look to retry yet/);
});
