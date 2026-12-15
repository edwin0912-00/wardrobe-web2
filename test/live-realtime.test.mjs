import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createZeelyClient } from '../adapters/zeely-client.mjs';

test('zeely-client preserves structured JSON error codes on text-response Live token failures', async () => {
  const client = createZeelyClient({
    fetchImpl: async () => new Response(
      JSON.stringify({
        code: 'LIVE_REFERENCE_INCOMPLETE_LOOK',
        error: 'For Live View, include a top or dress, bottom, and footwear in the approved look.',
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    ),
  });

  await assert.rejects(
    () => client.startLiveLook({
      lookId: 'look-1',
      capability: { app: 'decart/lucy-2-6/realtime', consent: { maximum_session_seconds: 40 } },
      privacyConsent: true,
      costAcknowledged: true,
    }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, 'LIVE_REFERENCE_INCOMPLETE_LOOK');
      assert.match(err.message, /include a top or dress/i);
      return true;
    },
  );
});

test('zeely-client unwraps JSON-encoded Live token responses cleanly', async () => {
  const client = createZeelyClient({
    fetchImpl: async () => new Response(
      JSON.stringify({ token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.sig' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  });

  const tok = await client.startLiveLook({
    lookId: 'look-1',
    capability: { app: 'decart/lucy-2-6/realtime', consent: { maximum_session_seconds: 40 } },
    privacyConsent: true,
    costAcknowledged: true,
  });
  assert.equal(tok, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.sig');
});

test('live-realtime.mjs serializes WebRTC signaling, buffers early ICE, avoids 10s token refresh storms, and surfaces token errors', async () => {
  const src = await readFile(new URL('../adapters/live-realtime.mjs', import.meta.url), 'utf8');
  assert.match(src, /pendingIceCandidates/, 'must buffer remote ICE candidates arriving before setRemoteDescription');
  assert.match(src, /signalChain\s*=\s*signalChain[\s\S]*?\.then/, 'must serialize signaling events');
  assert.match(src, /Math\.max\(55,\s*Math\.ceil\(seconds\)\s*\+\s*15\)/, 'must keep JWT TTL longer than 40s session');
  assert.match(src, /catch\s*\(err\)\s*\{[\s\S]*fail\(err\);[\s\S]*throw err;/, 'must propagate tokenProvider rejection immediately');
  assert.match(src, /compactLiveReference/, 'must compress oversized live-reference PNGs before WebSocket send');
  assert.match(src, /concurrent session limit/i, 'must handle Decart concurrent session backoff cleanly');
});

test('ui.js resets liveStart.disabled, guards camera/live races, and formats live errors without undefined BACKGROUNDS', async () => {
  const src = await readFile(new URL('../ui.js', import.meta.url), 'utf8');
  assert.match(src, /liveStart\.disabled\s*=\s*false/, 'must reset liveStart.disabled on open/close');
  assert.match(src, /liveSessionSeq/, 'must guard startServerLive against close/switch races');
  assert.match(src, /cameraReqSeq/, 'must guard startCamera against concurrent permission prompts');
  assert.match(src, /formatLiveFailureReason/, 'must surface actionable Live errors instead of silent fallback');
  assert.match(src, /destroyOrbsIn/, 'must destroy ThinkingOrb instances before innerHTML replacement');
  assert.doesNotMatch(src, /BACKGROUNDS\[current\(\)\.bg != null/, 'must not index BACKGROUNDS[true]');
  const clickIdx = src.indexOf("document.addEventListener('click', function (ev)");
  const liveStartIdx = src.indexOf("t.closest('[data-live-start]')", clickIdx);
  const liveCloseIdx = src.indexOf("t.closest('[data-live-close]')", clickIdx);
  const lockedIdx = src.indexOf('if (locked()) return;', clickIdx);
  assert.ok(liveStartIdx > clickIdx && liveStartIdx < lockedIdx, 'data-live-start must fire even when background station is locked');
  assert.ok(liveCloseIdx > clickIdx && liveCloseIdx < lockedIdx, 'data-live-close must fire even when background station is locked');
});
