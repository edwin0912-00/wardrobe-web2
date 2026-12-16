// WARDROBE 4D/WebGL R&D Lab — Procedural Concrete-Room Foley Engine (ESM)
// Master chain: Voices -> StereoPanner -> Dry + Concrete Convolver (0.16) -> 4.8kHz Warmth LPF -> Compressor -> Master -> Destination

const COOLDOWN_MS = 72;
const MAX_CONCURRENT = 4;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function buildConcreteImpulse(ctx, seconds = 1.4, decay = 2.15) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const ir = ctx.createBuffer(2, len, rate);

  // Uneven discrete early concrete-wall reflections (avoid metallic comb ringing)
  const taps = [
    [0.019, 0.90], [0.034, 0.72], [0.048, 0.62], [0.069, 0.50],
    [0.092, 0.41], [0.117, 0.33], [0.149, 0.25], [0.184, 0.19],
  ];

  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let seed = ch === 0 ? 0x2f6e2b1 : 0x5bd1e995;

    for (let i = 0; i < len; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const noise = seed / 0x3fffffff - 1;
      const tt = i / rate;
      const t = i / len;
      const pre = 0.018;
      const gate = tt < pre ? 0 : Math.min(1, (tt - pre) / 0.075);
      data[i] = noise * gate * Math.pow(1 - t, decay) * 0.58;
    }

    for (let k = 0; k < taps.length; k++) {
      const when = taps[k][0] * (ch === 0 ? 1 : 1.13);
      const idx = Math.floor(when * rate);
      if (idx >= len) continue;
      const amp = taps[k][1] * (ch === 0 ? 1 : 0.93);
      const burst = Math.floor(rate * 0.0015);
      for (let j = 0; j < burst && idx + j < len; j++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const n2 = seed / 0x3fffffff - 1;
        data[idx + j] += n2 * amp * (1 - j / burst);
      }
    }
  }
  return ir;
}

function buildNoiseBuffer(ctx, seconds = 2.0) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(1, len, rate);
  const data = buf.getChannelData(0);
  let seed = 0x13579bdf;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0x7fffffff) - 1;
  }
  return buf;
}

function makeSinPowCurve(samples, power, peak) {
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const p = i / (samples - 1);
    curve[i] = Math.max(0.0001, Math.pow(Math.sin(Math.PI * p), power) * peak);
  }
  curve[0] = 0.0001;
  curve[samples - 1] = 0.0001;
  return curve;
}

export function createWardrobeFoley() {
  let ctx = null;
  let busIn = null;
  let masterGain = null;
  let masterNodes = [];
  let noiseBuf = null;
  let muted = false;
  let disposed = false;
  let activeVoices = 0;
  let listenersBound = false;
  let unlockHandler = null;
  const pendingTimers = new Set();

  const lastPlayed = Object.create(null);

  function jitter(base, range = 0.04) {
    return base * (1 + (Math.random() * 2 - 1) * range);
  }

  function initGraph() {
    if (disposed) return false;
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    ctx = new AudioCtx();
    busIn = ctx.createGain();
    busIn.gain.value = 1.0;

    // Parallel Dry + Concrete Room Convolver (reverbMix ~ 0.16)
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.84;

    const convolver = ctx.createConvolver();
    convolver.buffer = buildConcreteImpulse(ctx, 1.4, 2.15);

    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.16;

    // 4.8kHz Warmth LPF + gentle glue compressor
    const warmthFilter = ctx.createBiquadFilter();
    warmthFilter.type = 'lowpass';
    warmthFilter.frequency.value = 4800;
    warmthFilter.Q.value = 0.65;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.14;

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.82;

    busIn.connect(dryGain);
    busIn.connect(convolver);
    convolver.connect(wetGain);

    dryGain.connect(warmthFilter);
    wetGain.connect(warmthFilter);
    warmthFilter.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    masterNodes = [busIn, dryGain, convolver, wetGain, warmthFilter, compressor, masterGain];
    noiseBuf = buildNoiseBuffer(ctx, 2.0);
    return true;
  }

  function unlock() {
    if (disposed) return false;
    if (!initGraph()) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return true;
  }

  function unbindAutoUnlock() {
    if (!listenersBound || !unlockHandler || typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', unlockHandler, true);
    window.removeEventListener('keydown', unlockHandler, true);
    listenersBound = false;
    unlockHandler = null;
  }

  function bindAutoUnlock() {
    if (disposed || listenersBound || typeof window === 'undefined') return;
    listenersBound = true;
    unlockHandler = () => {
      unlock();
      unbindAutoUnlock();
    };
    window.addEventListener('pointerdown', unlockHandler, { capture: true, passive: true });
    window.addEventListener('keydown', unlockHandler, { capture: true, passive: true });
  }
  bindAutoUnlock();

  function dispose() {
    if (disposed) return;
    disposed = true;
    unbindAutoUnlock();
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    activeVoices = 0;
    for (let i = 0; i < masterNodes.length; i++) {
      try { masterNodes[i].disconnect(); } catch (_) {}
    }
    masterNodes = [];
    const closingCtx = ctx;
    ctx = null;
    busIn = null;
    masterGain = null;
    noiseBuf = null;
    if (closingCtx && typeof closingCtx.close === 'function' && closingCtx.state !== 'closed') {
      try {
        const res = closingCtx.close();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }
  }

  function setMuted(flag) {
    muted = Boolean(flag);
    if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.82, now, 0.025);
    }
  }

  function isMuted() {
    return muted;
  }

  function canTrigger(type, cooldownMs = COOLDOWN_MS) {
    if (disposed || muted) return false;
    if (!ctx || ctx.state !== 'running') return false;
    const nowMs = performance.now();
    if (nowMs - (lastPlayed[type] || 0) < cooldownMs) return false;
    if (activeVoices >= MAX_CONCURRENT) return false;
    lastPlayed[type] = nowMs;
    return true;
  }

  function createPanner(pan) {
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan || 0, -1, 1);
      p.connect(busIn);
      return p;
    }
    const g = ctx.createGain();
    g.connect(busIn);
    return g;
  }

  function trackVoice(durationSec, cleanupNodes = []) {
    activeVoices++;
    let released = false;
    let timer = null;
    const release = () => {
      if (released) return;
      released = true;
      if (timer !== null) pendingTimers.delete(timer);
      activeVoices = Math.max(0, activeVoices - 1);
      for (let i = 0; i < cleanupNodes.length; i++) {
        try { cleanupNodes[i].disconnect(); } catch (_) {}
      }
    };
    timer = setTimeout(release, Math.ceil((durationSec + 0.08) * 1000));
    pendingTimers.add(timer);
    return release;
  }

  function playHangerSlide(intensity = 0.5, pan = 0) {
    if (!canTrigger('slide')) return;
    const level = clamp(intensity, 0.05, 1);
    const now = ctx.currentTime;
    const dur = 0.14 + level * 0.14;
    const out = createPanner(pan);

    // Brushed-steel rail friction noise
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const offset = Math.random() * 1.4;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(jitter(2400 + level * 700, 0.04), now);
    bp.Q.value = 3.2;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1100;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.055 * level, now + 0.025);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(bp);
    bp.connect(hp);
    hp.connect(nGain);
    nGain.connect(out);

    // High-Q damped metallic overtone (1800–3200Hz)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = jitter(1850 + level * 1250, 0.04);
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.94, now + dur * 0.85);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.018 * level, now + 0.014);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.85);

    osc.connect(oGain);
    oGain.connect(out);

    src.start(now, offset, dur + 0.02);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    trackVoice(dur, [src, bp, hp, nGain, osc, oGain, out]);
  }

  function playHangerClack(intensity = 0.6, pan = 0) {
    if (!canTrigger('clack')) return;
    const level = clamp(intensity, 0.08, 1);
    const now = ctx.currentTime;
    const dur = 0.16;
    const out = createPanner(pan);

    // Warm walnut wooden knock: 280Hz -> 145Hz pitch drop
    const woodOsc = ctx.createOscillator();
    woodOsc.type = 'triangle';
    woodOsc.frequency.setValueAtTime(jitter(280, 0.04), now);
    woodOsc.frequency.exponentialRampToValueAtTime(jitter(145, 0.04), now + 0.042);

    const woodFilter = ctx.createBiquadFilter();
    woodFilter.type = 'bandpass';
    woodFilter.frequency.value = jitter(520, 0.04);
    woodFilter.Q.value = 1.6;

    const woodGain = ctx.createGain();
    woodGain.gain.setValueAtTime(0.0001, now);
    woodGain.gain.linearRampToValueAtTime(0.24 * level, now + 0.003);
    woodGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    woodOsc.connect(woodFilter);
    woodFilter.connect(woodGain);
    woodGain.connect(out);

    // Short resonant wood transient click
    const knockSrc = ctx.createBufferSource();
    knockSrc.buffer = noiseBuf;
    const knockBp = ctx.createBiquadFilter();
    knockBp.type = 'bandpass';
    knockBp.frequency.value = jitter(880, 0.04);
    knockBp.Q.value = 2.4;

    const knockGain = ctx.createGain();
    knockGain.gain.setValueAtTime(0.0001, now);
    knockGain.gain.linearRampToValueAtTime(0.16 * level, now + 0.002);
    knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

    knockSrc.connect(knockBp);
    knockBp.connect(knockGain);
    knockGain.connect(out);

    // Faint metal hook ping
    const pingOsc = ctx.createOscillator();
    pingOsc.type = 'sine';
    pingOsc.frequency.setValueAtTime(jitter(2680, 0.04), now);
    const pingGain = ctx.createGain();
    pingGain.gain.setValueAtTime(0.0001, now);
    pingGain.gain.linearRampToValueAtTime(0.024 * level, now + 0.003);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.135);

    pingOsc.connect(pingGain);
    pingGain.connect(out);

    woodOsc.start(now);
    woodOsc.stop(now + 0.09);
    knockSrc.start(now, Math.random() * 1.5, 0.04);
    pingOsc.start(now);
    pingOsc.stop(now + dur);

    trackVoice(dur, [woodOsc, woodFilter, woodGain, knockSrc, knockBp, knockGain, pingOsc, pingGain, out]);
  }

  function playFabricRustle(material = 'wool', intensity = 0.5, pan = 0) {
    const key = material === 'cashmere' ? 'wool' : material;
    if (!canTrigger(`rustle_${key}`)) return;
    const level = clamp(intensity, 0.06, 1);
    const now = ctx.currentTime;
    const out = createPanner(pan);

    const profiles = {
      silk:    { freq: 2600, q: 1.4, dur: 0.24, atk: 0.045, gain: 0.12 },
      cotton:  { freq: 1450, q: 1.1, dur: 0.16, atk: 0.018, gain: 0.14 },
      wool:    { freq: 680,  q: 0.8, dur: 0.26, atk: 0.055, gain: 0.16 },
      leather: { freq: 340,  q: 1.5, dur: 0.22, atk: 0.032, gain: 0.19, rubFreq: 920 },
    };
    const p = profiles[key] || profiles.wool;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const offset = Math.random() * 1.4;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(jitter(p.freq, 0.04), now);
    bp.frequency.exponentialRampToValueAtTime(jitter(p.freq * 0.86, 0.04), now + p.dur);
    bp.Q.value = p.q;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(p.gain * level, now + p.atk);
    g.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(out);

    const nodes = [src, bp, g, out];

    // Subtle secondary 920Hz leather rub formant
    if (p.rubFreq) {
      const rubBp = ctx.createBiquadFilter();
      rubBp.type = 'bandpass';
      rubBp.frequency.setValueAtTime(jitter(p.rubFreq, 0.04), now);
      rubBp.frequency.linearRampToValueAtTime(jitter(p.rubFreq * 0.78, 0.04), now + p.dur * 0.9);
      rubBp.Q.value = 3.6;

      const rubGain = ctx.createGain();
      rubGain.gain.setValueAtTime(0.0001, now);
      rubGain.gain.linearRampToValueAtTime(0.048 * level, now + 0.04);
      rubGain.gain.exponentialRampToValueAtTime(0.0001, now + p.dur * 0.92);

      src.connect(rubBp);
      rubBp.connect(rubGain);
      rubGain.connect(out);
      nodes.push(rubBp, rubGain);
    }

    src.start(now, offset, p.dur + 0.02);
    trackVoice(p.dur, nodes);
  }

  function playSelectTick(pan = 0) {
    if (!canTrigger('tick')) return;
    const now = ctx.currentTime;
    const dur = 0.055;
    const out = createPanner(pan);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(jitter(1180, 0.03), now);
    osc.frequency.exponentialRampToValueAtTime(jitter(540, 0.03), now + 0.022);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.075, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

    osc.connect(g);
    g.connect(out);

    osc.start(now);
    osc.stop(now + dur);
    trackVoice(dur, [osc, g, out]);
  }

  function playLiftWhoosh(direction = 1, pan = 0) {
    if (!canTrigger('whoosh')) return;
    const dir = direction >= 0 ? 1 : -1;
    const now = ctx.currentTime;
    const dur = 0.44;
    const out = createPanner(pan);

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const offset = Math.random() * 1.2;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.15;
    const fStart = jitter(dir > 0 ? 380 : 1080, 0.04);
    const fEnd = jitter(dir > 0 ? 1120 : 340, 0.04);
    bp.frequency.setValueAtTime(fStart, now);
    bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);

    const g = ctx.createGain();
    const curve = makeSinPowCurve(48, 1.7, 0.13);
    g.gain.setValueCurveAtTime(curve, now, dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(out);

    src.start(now, offset, dur + 0.02);
    trackVoice(dur, [src, bp, g, out]);
  }

  function playRoomBreath(pan = 0) {
    if (!canTrigger('breath', 220)) return;
    const now = ctx.currentTime;
    const dur = 0.55;
    const out = createPanner(pan);

    // Warm concrete-room low harmonic shimmer (120Hz + 180Hz)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(jitter(120, 0.02), now);
    osc1.frequency.exponentialRampToValueAtTime(jitter(114, 0.02), now + dur);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(jitter(180, 0.02), now);
    osc2.frequency.exponentialRampToValueAtTime(jitter(172, 0.02), now + dur);

    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.linearRampToValueAtTime(0.036, now + 0.065);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc1.connect(toneGain);
    osc2.connect(toneGain);
    toneGain.connect(out);

    // Soft airy architectural tail
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = noiseBuf;
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.frequency.setValueAtTime(jitter(520, 0.04), now);
    airBp.frequency.exponentialRampToValueAtTime(jitter(360, 0.04), now + dur);
    airBp.Q.value = 0.9;

    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.0001, now);
    airGain.gain.linearRampToValueAtTime(0.042, now + 0.09);
    airGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    airSrc.connect(airBp);
    airBp.connect(airGain);
    airGain.connect(out);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.02);
    osc2.stop(now + dur + 0.02);
    airSrc.start(now, Math.random() * 1.1, dur + 0.02);

    trackVoice(dur, [osc1, osc2, toneGain, airSrc, airBp, airGain, out]);
  }

  function playOrbGlide(pan = 0) {
    if (!canTrigger('orb_glide', 140)) return;
    const now = ctx.currentTime;
    const dur = 0.095;
    const out = createPanner(pan);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = jitter(620, 0.03);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.91, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.024, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(out);

    osc.start(now);
    osc.stop(now + dur + 0.01);
    trackVoice(dur, [osc, g, out]);
  }

  return {
    unlock,
    setMuted,
    isMuted,
    playHangerSlide,
    playHangerClack,
    playFabricRustle,
    playSelectTick,
    playLiftWhoosh,
    playRoomBreath,
    playOrbGlide,
    dispose,
  };
}
