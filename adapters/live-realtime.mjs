/*
 * A small presentation-neutral WebRTC session over beta's short-lived Live token.
 * It contains no DOM, copy or visual assumptions: the mirror owns those.  The server
 * remains the authority for the selected app, duration and every credential.
 */
import falModule from '../vendor/fal-client.js';

const fal = falModule?.fal ?? falModule?.default?.fal;
const LIVE_PROMPT = 'Replace only the current clothing with the outfit from the reference image. Preserve the person face, identity, hair, skin, body shape, pose and hands. Preserve the existing room, background, camera angle and lighting. Do not modify anything except the clothing.';

function messageType(value) {
  return String(value?.type ?? '').toLowerCase().replaceAll('_', '');
}

function asError(value, fallback = 'LIVE_CONNECTION_FAILED') {
  if (value instanceof Error) return value;
  const msg = typeof value === 'string'
    ? value
    : (value && typeof value.message === 'string' ? value.message : String(value || fallback));
  const err = new Error(msg || fallback);
  if (value && typeof value === 'object' && value.code) err.code = value.code;
  return err;
}

function resolveSessionSeconds(capability) {
  const candidates = [
    capability?.consent?.maximum_session_seconds,
    capability?.max_session_seconds,
    capability?.maxSessionSeconds,
  ];
  for (const val of candidates) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return NaN;
}

/* Compress oversized PNG live-reference data URLs to a clean 768px JPEG (~60-90 KB)
 * so the initial MessagePack WebSocket frame never stalls on mobile connections. */
async function compactLiveReference(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length <= 220_000) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ref-decode-failed'));
      el.src = dataUrl;
    });
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(64, Math.round((img.naturalWidth || maxDim) * scale));
    const h = Math.max(64, Math.round((img.naturalHeight || maxDim) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const compacted = canvas.toDataURL('image/jpeg', 0.88);
    canvas.width = 1;
    canvas.height = 1;
    return compacted && compacted.length < dataUrl.length ? compacted : dataUrl;
  } catch {
    return dataUrl;
  }
}

export async function startRealtimeLook({
  bridge,
  stream,
  onRemoteStream = () => {},
  onState = () => {},
  onError = () => {},
} = {}) {
  if (!bridge || typeof bridge.state !== 'function' || typeof bridge.startLive !== 'function') {
    throw new TypeError('Live requires a CinematicUiBridge');
  }
  if (!stream?.getTracks || !fal?.realtime?.connect) throw new Error('LIVE_UNAVAILABLE');
  const state = bridge.state();
  const capability = state.liveCapability;
  const app = String(capability?.app ?? capability?.default_app ?? '');
  const seconds = resolveSessionSeconds(capability);
  if (!app || !Number.isFinite(seconds) || seconds <= 0 || capability?.paid_live_ready !== true) {
    throw new Error('LIVE_UNAVAILABLE');
  }
  if (typeof bridge.loadLiveReference !== 'function') throw new Error('LIVE_REFERENCE_UNAVAILABLE');

  const rawReference = await bridge.loadLiveReference();
  const referenceImage = await compactLiveReference(rawReference);
  let peer = null;
  let connection = null;
  let stopped = false;
  let activeEmitted = false;
  let retryTimer = 0;
  let retriesUsed = 0;
  let pendingIceCandidates = [];
  let signalChain = Promise.resolve();

  const teardownSession = () => {
    clearTimeout(retryTimer);
    retryTimer = 0;
    pendingIceCandidates = [];
    if (peer) {
      try { peer.ontrack = null; peer.onicecandidate = null; peer.onconnectionstatechange = null; peer.oniceconnectionstatechange = null; } catch {}
      try { peer.close(); } catch {}
      peer = null;
    }
    if (connection) {
      try { connection.close(); } catch {}
      connection = null;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    teardownSession();
  };

  const fail = (error) => {
    if (stopped) return;
    const normalized = asError(error);
    const msg = String(normalized.message || '');
    // Decart enforces a strict concurrent session cap (~45s ghost release on abrupt close).
    // Retry once cleanly after a short backoff before surfacing a clear user-facing error.
    if (/concurrent session limit/i.test(msg) && retriesUsed < 1 && !activeEmitted) {
      retriesUsed += 1;
      teardownSession();
      onState({ phase: 'retrying', seconds, message: 'Previous live mirror is closing — reconnecting…' });
      retryTimer = setTimeout(() => {
        retryTimer = 0;
        if (!stopped) connectOnce();
      }, 4000);
      return;
    }
    onError(normalized);
    stop();
  };

  const markActive = () => {
    if (stopped || activeEmitted) return;
    activeEmitted = true;
    onState({ phase: 'active', seconds });
  };

  async function handleSignal(result, activeConn) {
    if (stopped || activeConn !== connection) return;
    const type = messageType(result);
    if (type === 'iceservers' || Array.isArray(result?.iceservers) ||
        Array.isArray(result?.iceServers) || Array.isArray(result?.ice_servers)) {
      if (peer) return;
      const servers = result.iceservers || result.iceServers || result.ice_servers || [];
      const pc = new RTCPeerConnection({ iceServers: servers });
      peer = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      pc.ontrack = (event) => {
        if (stopped || peer !== pc) return;
        const remote = event.streams?.[0] || new MediaStream([event.track]);
        onRemoteStream(remote);
        markActive();
      };
      const onConnChange = () => {
        if (stopped || peer !== pc) return;
        const cs = pc.connectionState;
        const ics = pc.iceConnectionState;
        if (cs === 'failed' || ics === 'failed') fail(new Error('LIVE_CONNECTION_FAILED'));
        else if (cs === 'connected' || ics === 'connected' || ics === 'completed') markActive();
      };
      pc.onconnectionstatechange = onConnChange;
      pc.oniceconnectionstatechange = onConnChange;
      pc.onicecandidate = (event) => {
        if (event.candidate && !stopped && peer === pc && connection === activeConn) {
          activeConn.send({ type: 'icecandidate', candidate: event.candidate.toJSON() });
        }
      };
      const offer = await pc.createOffer();
      if (stopped || peer !== pc || connection !== activeConn) return;
      await pc.setLocalDescription(offer);
      if (stopped || peer !== pc || connection !== activeConn) return;
      activeConn.send({ type: 'offer', sdp: offer.sdp });
      return;
    }
    if (type === 'answer' || (result?.sdp && peer?.localDescription)) {
      const pc = peer;
      if (!pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: result.sdp });
      if (stopped || peer !== pc) return;
      if (pendingIceCandidates.length) {
        const queued = pendingIceCandidates.slice();
        pendingIceCandidates = [];
        for (const cand of queued) {
          if (stopped || peer !== pc) return;
          try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        }
      }
      return;
    }
    if ((type === 'icecandidate' || (result?.candidate && !result?.sdp)) && peer) {
      const pc = peer;
      if (!pc.remoteDescription) {
        pendingIceCandidates.push(result.candidate);
        return;
      }
      await pc.addIceCandidate(new RTCIceCandidate(result.candidate));
      return;
    }
    if (result?.error || type === 'error' || ((type === 'promptack' || type === 'setimageack') && result.success === false)) {
      throw new Error(result.error || 'LIVE_CONNECTION_FAILED');
    }
  }

  const connectOnce = () => {
    if (stopped) return;
    signalChain = Promise.resolve();
    pendingIceCandidates = [];
    // Keep JWT TTL longer than the 40s session so fal-client never fires 9s refresh
    // loops mid-stream (which previously caused duplicate sessions / auth stalls).
    const tokenTtl = Math.max(55, Math.ceil(seconds) + 15);
    let currentConn = null;
    currentConn = fal.realtime.connect(app, {
      connectionKey: `wardrobe-${globalThis.crypto?.randomUUID?.() || Date.now()}`,
      throttleInterval: 0,
      tokenExpirationSeconds: tokenTtl,
      tokenProvider: async () => {
        if (stopped) throw new Error('LIVE_STOPPED');
        try {
          return await bridge.startLive({ privacyConsent: true, costAcknowledged: true });
        } catch (err) {
          // fal-client swallows tokenProvider rejections into an idle state without
          // calling onError; surface the error immediately so the UI never hangs.
          fail(err);
          throw err;
        }
      },
      onResult: (result) => {
        const connSnap = currentConn;
        signalChain = signalChain
          .then(() => handleSignal(result, connSnap))
          .catch((err) => {
            if (!stopped && connection === connSnap) fail(err);
          });
      },
      onError: (err) => {
        if (!stopped && connection === currentConn) fail(err);
      },
    });
    connection = currentConn;
    currentConn.send({ prompt: LIVE_PROMPT, reference_image_url: referenceImage, enable_prompt_expansion: false });
  };

  onState({ phase: 'connecting', seconds });
  connectOnce();
  return { stop, seconds };
}
