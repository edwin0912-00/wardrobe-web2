const STATE_LABELS = {
  working: 'Working',
  searching: 'Searching',
  solving: 'Solving',
  listening: 'Listening',
  composing: 'Composing',
  shaping: 'Shaping',
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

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

function fillPoints(state, time, pool, activePoints, scratchA, scratchB) {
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
      activePoints[index] = slot;
    }
    activePoints.length = count;
    return activePoints;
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
        activePoints[count] = slot;
        count += 1;
      }
    }
    activePoints.length = count;
    return activePoints;
  }

  const cy = Math.cos(time * 0.42);
  const sy = Math.sin(time * 0.42);
  const pitch = 0.34 + Math.sin(time * 0.35) * 0.08;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const count = BASE_SPHERE.length;

  for (let index = 0; index < count; index += 1) {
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
      const band = Math.floor((y + 1) * 4);
      const bYaw = Math.sin(time * 0.8 + band) * 0.22;
      const bPitch = band % 2 ? 0.12 : -0.12;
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
      alpha = ribbon < 0.26 ? 0.95 : 0.07;
    }
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const py = y * cp - z1 * sp;
    const pz = y * sp + z1 * cp;
    if (state === 'searching') {
      const angle = Math.atan2(pz, x1);
      const scanner = Math.abs(Math.atan2(Math.sin(angle - time * 1.8), Math.cos(angle - time * 1.8)));
      alpha = scanner < 0.25 && pz > -0.2 ? 1 : 0.22 + (pz + 1) * 0.18;
    }
    const slot = pool[index];
    slot.x = x1;
    slot.y = py;
    slot.z = pz;
    slot.alpha = alpha;
    activePoints[index] = slot;
  }
  activePoints.length = count;
  return activePoints;
}

export function createThinkingOrb(canvas, initialState = 'listening') {
  const context = canvas.getContext('2d');
  let state = initialState;
  let frame = 0;
  let visible = true;
  let destroyed = false;
  let logicalSize = 58;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pointPool = Array.from({ length: BASE_SPHERE.length }, () => ({ x: 0, y: 0, z: 0, alpha: 0 }));
  const activePoints = [];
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

  function draw(timeMs) {
    if (destroyed) return;
    const size = logicalSize || (canvas.width / Math.min(window.devicePixelRatio || 1, 2));
    context.clearRect(0, 0, size, size);
    const radius = size * 0.39;
    const half = size * 0.5;
    const points = fillPoints(
      state,
      reducedMotion.matches ? 0.6 : timeMs / 1000,
      pointPool,
      activePoints,
      scratchA,
      scratchB,
    );
    points.sort(compareZ);
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const depth = (point.z + 1) / 2;
      const dot = Math.max(0.55, size * (0.008 + depth * 0.012));
      /* The orb belongs to the mirror's graphite/milk material palette. Depth controls
       * luminance only: no hue is allowed to leak in as a product-status colour. */
      const tone = Math.round(34 + depth * 154);
      const alpha = clamp(point.alpha * (0.62 + depth * 0.32), 0.06, 0.94);
      context.fillStyle = `rgba(${tone},${tone},${tone},${alpha})`;
      context.beginPath();
      context.arc(half + point.x * radius, half + point.y * radius, dot, 0, Math.PI * 2);
      context.fill();
    }
    if (!destroyed && visible && !document.hidden && !reducedMotion.matches) {
      frame = requestAnimationFrame(draw);
    }
  }

  function start() {
    if (destroyed) return;
    cancelAnimationFrame(frame);
    resize();
    draw(performance.now());
  }

  function onVisibilityChange() {
    if (destroyed) return;
    if (!document.hidden && visible) start();
    else cancelAnimationFrame(frame);
  }

  function onReducedMotionChange() {
    if (!destroyed) start();
  }

  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(([entry]) => {
        if (destroyed) return;
        visible = entry.isIntersecting;
        if (visible) start();
        else cancelAnimationFrame(frame);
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
      start();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frame);
      frame = 0;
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
