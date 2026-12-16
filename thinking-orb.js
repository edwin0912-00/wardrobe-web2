const STATE_LABELS = {
  working: 'Working',
  searching: 'Searching',
  solving: 'Solving',
  listening: 'Listening',
  composing: 'Composing',
  shaping: 'Shaping',
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

function spherePoints(count) {
  const points = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let index = 0; index < count; index += 1) {
    const y = 1 - (2 * (index + 0.5)) / count;
    const radius = Math.sqrt(1 - y * y);
    const angle = index * golden;
    points.push([Math.cos(angle) * radius, y, Math.sin(angle) * radius]);
  }
  return points;
}

const BASE_SPHERE = spherePoints(280);
const POOL_SIZE = BASE_SPHERE.length;
const TRIANGLE_VERTS = [[0, -1], [0.9, 0.62], [-0.9, 0.62]];
const SQUARE_VERTS = [[-0.72, -0.72], [0.72, -0.72], [0.72, 0.72], [-0.72, 0.72]];
const compareZ = (a, b) => a.z - b.z;

function shapePointInto(progress, shape, out) {
  if (shape === 0) {
    const angle = progress * Math.PI * 2 - Math.PI / 2;
    out[0] = Math.cos(angle);
    out[1] = Math.sin(angle);
    return;
  }
  const vertices = shape === 1 ? TRIANGLE_VERTS : SQUARE_VERTS;
  const section = progress * vertices.length;
  const start = Math.floor(section) % vertices.length;
  const local = section - Math.floor(section);
  const a = vertices[start];
  const b = vertices[(start + 1) % vertices.length];
  out[0] = a[0] + (b[0] - a[0]) * local;
  out[1] = a[1] + (b[1] - a[1]) * local;
}

function fadeOverflowInto(pool, activeCount) {
  for (let index = activeCount; index < POOL_SIZE; index += 1) {
    const anchor = pool[index % activeCount];
    const slot = pool[index];
    slot.x = anchor.x;
    slot.y = anchor.y;
    slot.z = anchor.z;
    slot.alpha = 0;
  }
}

function fillPoints(state, time, pool, scratchA, scratchB) {
  // Deliberately slow: the orb communicates sustained work, not a timer.
  time *= 0.34;
  if (state === 'shaping') {
    const cycle = time / 2.3;
    const from = Math.floor(cycle) % 3;
    const to = (from + 1) % 3;
    const mix = clamp((cycle % 1 - 0.58) / 0.42, 0, 1);
    const smooth = mix * mix * (3 - 2 * mix);
    const count = 44;
    for (let index = 0; index < count; index += 1) {
      const progress = index / count;
      shapePointInto(progress, from, scratchA);
      shapePointInto(progress, to, scratchB);
      const slot = pool[index];
      slot.x = scratchA[0] + (scratchB[0] - scratchA[0]) * smooth;
      slot.y = scratchA[1] + (scratchB[1] - scratchA[1]) * smooth;
      slot.z = 0;
      slot.alpha = 0.9;
    }
    fadeOverflowInto(pool, count);
    return;
  }

  if (state === 'working') {
    const cy = Math.cos(time * 0.16);
    const sy = Math.sin(time * 0.16);
    const cp = Math.cos(0.28);
    const sp = Math.sin(0.28);
    let count = 0;
    for (let ring = 0; ring < 9; ring += 1) {
      const tilt = (ring / 9) * Math.PI;
      const cosTilt = Math.cos(tilt);
      const sinTilt = Math.sin(tilt);
      const phase = time * (0.45 + ring * 0.025);
      for (let index = 0; index < 17; index += 1) {
        const angle = (index / 17) * Math.PI * 2 + phase;
        const rx = Math.cos(angle);
        const sa = Math.sin(angle);
        const ry = sa * cosTilt;
        const rz = sa * sinTilt;
        const x1 = rx * cy + rz * sy;
        const z1 = -rx * sy + rz * cy;
        const pz = ry * sp + z1 * cp;
        const slot = pool[count];
        slot.x = x1;
        slot.y = ry * cp - z1 * sp;
        slot.z = pz;
        slot.alpha = 0.28 + (pz + 1) * 0.25;
        count += 1;
      }
    }
    fadeOverflowInto(pool, count);
    return;
  }

  const cy = Math.cos(time * 0.42);
  const sy = Math.sin(time * 0.42);
  const pitch = 0.34 + Math.sin(time * 0.35) * 0.08;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  for (let index = 0; index < POOL_SIZE; index += 1) {
    const base = BASE_SPHERE[index];
    let x = base[0];
    let y = base[1];
    let z = base[2];
    let alpha = 0.36;
    if (state === 'listening') {
      const wave = 1 + 0.11 * Math.sin(time * 3.2 - y * 8);
      x *= wave;
      y *= wave;
      z *= wave;
    }
    if (state === 'solving') {
      const bYaw = Math.sin(time * 0.72 + y * 3.2) * 0.24;
      const bPitch = Math.cos(time * 0.54 + y * 2.6) * 0.12;
      const bcy = Math.cos(bYaw);
      const bsy = Math.sin(bYaw);
      const bcp = Math.cos(bPitch);
      const bsp = Math.sin(bPitch);
      const bx1 = x * bcy + z * bsy;
      const bz1 = -x * bsy + z * bcy;
      x = bx1;
      const by = y * bcp - bz1 * bsp;
      z = y * bsp + bz1 * bcp;
      y = by;
    }
    if (state === 'composing') {
      const ribbon = Math.abs(y - 0.2 * Math.sin(Math.atan2(z, x) * 3 - time * 2));
      alpha = 0.12 + 0.84 * smoothstep(0.36, 0.04, ribbon);
    }
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const py = y * cp - z1 * sp;
    const pz = y * sp + z1 * cp;
    if (state === 'searching') {
      const angle = Math.atan2(pz, x1);
      const diff = Math.atan2(Math.sin(angle - time * 1.8), Math.cos(angle - time * 1.8));
      const beam = Math.exp(-(diff * diff) / 0.16) * smoothstep(-0.35, 0.25, pz);
      const baseAlpha = 0.2 + (pz + 1) * 0.16;
      alpha = baseAlpha + (1 - baseAlpha) * beam;
    }
    const slot = pool[index];
    slot.x = x1;
    slot.y = py;
    slot.z = pz;
    slot.alpha = alpha;
  }
}

export function createThinkingOrb(canvas, initialState = 'listening') {
  const context = canvas.getContext('2d');
  let state = initialState;
  let frame = 0;
  let visible = true;
  let destroyed = false;
  let initialized = false;
  let lastTimeMs = 0;
  let logicalSize = 58;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const targetPool = Array.from({ length: POOL_SIZE }, () => ({ x: 0, y: 0, z: 0, alpha: 0 }));
  const currPool = Array.from({ length: POOL_SIZE }, () => ({ x: 0, y: 0, z: 0, alpha: 0 }));
  const renderPoints = [];
  const scratchA = [0, 0];
  const scratchB = [0, 0];

  function resize() {
    if (destroyed) return;
    const size = Math.max(20, Math.round(canvas.getBoundingClientRect().width || 58));
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    logicalSize = size;
    const targetW = Math.round(size * ratio);
    const targetH = Math.round(size * ratio);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function stop() {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    lastTimeMs = 0;
  }

  function draw(timeMs) {
    if (destroyed) return;
    frame = 0;
    const size = logicalSize || (canvas.width / Math.min(window.devicePixelRatio || 1, 2));
    context.clearRect(0, 0, size, size);

    const dt = lastTimeMs > 0 ? clamp((timeMs - lastTimeMs) / 1000, 0.001, 0.05) : 1 / 60;
    lastTimeMs = timeMs;

    const t = reducedMotion.matches ? 0.6 : timeMs / 1000;
    fillPoints(state, t, targetPool, scratchA, scratchB);

    const lerp = !initialized || reducedMotion.matches ? 1 : 1 - Math.exp(-dt * 4.6);
    initialized = true;

    let activeCount = 0;
    for (let i = 0; i < POOL_SIZE; i += 1) {
      const curr = currPool[i];
      const target = targetPool[i];
      if (lerp >= 1) {
        curr.x = target.x;
        curr.y = target.y;
        curr.z = target.z;
        curr.alpha = target.alpha;
      } else {
        curr.x += (target.x - curr.x) * lerp;
        curr.y += (target.y - curr.y) * lerp;
        curr.z += (target.z - curr.z) * lerp;
        curr.alpha += (target.alpha - curr.alpha) * lerp;
      }
      if (curr.alpha > 0.008) {
        renderPoints[activeCount] = curr;
        activeCount += 1;
      }
    }
    renderPoints.length = activeCount;
    renderPoints.sort(compareZ);

    const breathe = reducedMotion.matches ? 1 : 1 + 0.025 * Math.sin(t * 1.15);
    const driftX = reducedMotion.matches ? 0 : Math.sin(t * 0.43) * size * 0.012;
    const driftY = reducedMotion.matches ? 0 : Math.cos(t * 0.31) * size * 0.012;
    const radius = size * 0.385 * breathe;
    const cx = size * 0.5 + driftX;
    const cy = size * 0.5 + driftY;

    /* Subtle monochrome graphite/milk halo — strictly neutral grayscale, zero hue leak. */
    const haloRadius = radius * 1.18;
    const halo = context.createRadialGradient(cx, cy, 0, cx, cy, haloRadius);
    halo.addColorStop(0, 'rgba(196,196,196,0.11)');
    halo.addColorStop(0.55, 'rgba(136,136,136,0.045)');
    halo.addColorStop(1, 'rgba(90,90,90,0)');
    context.fillStyle = halo;
    context.beginPath();
    context.arc(cx, cy, haloRadius, 0, Math.PI * 2);
    context.fill();

    for (let i = 0; i < activeCount; i += 1) {
      const point = renderPoints[i];
      const depth = clamp((point.z + 1) * 0.5, 0, 1);
      const dot = Math.max(0.55, size * (0.008 + depth * 0.012));
      /* The orb belongs to the mirror's graphite/milk material palette. Depth controls
       * luminance only: no hue is allowed to leak in as a product-status colour. */
      const tone = Math.round(34 + depth * 154);
      const alpha = clamp(point.alpha * (0.62 + depth * 0.32), 0, 0.94);
      if (alpha <= 0.008) continue;
      const px = cx + point.x * radius;
      const py = cy + point.y * radius;
      if (alpha > 0.14) {
        context.fillStyle = `rgba(${tone},${tone},${tone},${(alpha * 0.22).toFixed(3)})`;
        context.beginPath();
        context.arc(px, py, dot * 1.65, 0, Math.PI * 2);
        context.fill();
      }
      context.fillStyle = `rgba(${tone},${tone},${tone},${alpha})`;
      context.beginPath();
      context.arc(px, py, dot, 0, Math.PI * 2);
      context.fill();
    }
    if (!destroyed && visible && !document.hidden && !reducedMotion.matches) {
      frame = requestAnimationFrame(draw);
    }
  }

  function start() {
    if (destroyed) return;
    stop();
    resize();
    draw(performance.now());
  }

  function onVisibilityChange() {
    if (destroyed) return;
    if (!document.hidden && visible) start();
    else stop();
  }

  function onReducedMotionChange() {
    if (!destroyed) start();
  }

  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(([entry]) => {
        if (destroyed) return;
        visible = entry.isIntersecting;
        if (visible) start();
        else stop();
      })
    : null;
  if (observer) observer.observe(canvas);
  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', onReducedMotionChange);
  } else if (typeof reducedMotion.addListener === 'function') {
    reducedMotion.addListener(onReducedMotionChange);
  }
  canvas.setAttribute('role', 'img');

  return {
    setState(nextState) {
      if (destroyed) return;
      state = STATE_LABELS[nextState] ? nextState : 'working';
      canvas.dataset.state = state;
      canvas.setAttribute('aria-label', `${STATE_LABELS[state]} pipeline activity`);
      if (!frame || reducedMotion.matches) start();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stop();
      if (observer) observer.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (typeof reducedMotion.removeEventListener === 'function') {
        reducedMotion.removeEventListener('change', onReducedMotionChange);
      } else if (typeof reducedMotion.removeListener === 'function') {
        reducedMotion.removeListener(onReducedMotionChange);
      }
      canvas.width = 1;
      canvas.height = 1;
    },
  };
}
