export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const inverseLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const remap = (v, a1, b1, a2, b2) => lerp(a2, b2, clamp01(inverseLerp(a1, b1, v)));
export const smoothstep = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
export const smootherstep = (t) => { t = clamp01(t); return t * t * t * (t * (t * 6 - 15) + 10); };

/** Framerate-independent exponential approach. `rate` = fraction remaining after 1s. */
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.pow(rate, dt));

/** Shortest signed angular delta a→b, in (-PI, PI]. */
export function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Rotate `a` toward `b` by at most `maxStep` radians. */
export function rotateToward(a, b, maxStep) {
  const d = angleDelta(a, b);
  return Math.abs(d) <= maxStep ? b : a + Math.sign(d) * maxStep;
}

export const dist2D = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);
export const distSq2D = (ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az; return dx * dx + dz * dz; };

/**
 * Ballistic launch speed for a lobbed shot that lands on target.
 * Returns null when the arc is unreachable at `speed`.
 */
export function ballisticAngle(range, heightDelta, speed, gravity = 22) {
  const s2 = speed * speed;
  const disc = s2 * s2 - gravity * (gravity * range * range + 2 * heightDelta * s2);
  if (disc < 0) return null;
  // Low arc — reads better than the mortar arc for most towers.
  return Math.atan2(s2 - Math.sqrt(disc), gravity * range);
}

/**
 * Lead a moving target so projectiles connect instead of trailing.
 * All args are plain {x,z}. Returns the aim point, or the target position when
 * no interception exists.
 */
export function interceptPoint(shooter, target, targetVel, projSpeed) {
  const dx = target.x - shooter.x, dz = target.z - shooter.z;
  const vx = targetVel.x, vz = targetVel.z;
  const a = vx * vx + vz * vz - projSpeed * projSpeed;
  const b = 2 * (dx * vx + dz * vz);
  const c = dx * dx + dz * dz;
  let t;
  if (Math.abs(a) < 1e-5) {
    if (Math.abs(b) < 1e-5) return { x: target.x, z: target.z };
    t = -c / b;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return { x: target.x, z: target.z };
    const sq = Math.sqrt(disc);
    const t1 = (-b + sq) / (2 * a), t2 = (-b - sq) / (2 * a);
    t = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
    if (!isFinite(t)) return { x: target.x, z: target.z };
  }
  return { x: target.x + vx * t, z: target.z + vz * t };
}

/** Catmull-Rom through p1→p2. Used for path splines and camera moves. */
export function catmullRom(p0, p1, p2, p3, t, out = { x: 0, y: 0, z: 0 }) {
  const t2 = t * t, t3 = t2 * t;
  out.x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
  out.y = 0.5 * ((2 * (p1.y ?? 0)) + (-(p0.y ?? 0) + (p2.y ?? 0)) * t + (2 * (p0.y ?? 0) - 5 * (p1.y ?? 0) + 4 * (p2.y ?? 0) - (p3.y ?? 0)) * t2 + (-(p0.y ?? 0) + 3 * (p1.y ?? 0) - 3 * (p2.y ?? 0) + (p3.y ?? 0)) * t3);
  out.z = 0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
  return out;
}

/** Classic easing set — used by UI, camera and animation code alike. */
export const Ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => t * (2 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  inCubic: (t) => t * t * t,
  outCubic: (t) => (--t) * t * t + 1,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1),
  outQuart: (t) => 1 - (--t) * t * t * t,
  outQuint: (t) => 1 + (--t) * t * t * t * t,
  inExpo: (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outExpo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  inBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return c3 * t * t * t - c1 * t * t; },
  outElastic: (t) => {
    const c4 = TAU / 3;
    return t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  },
  outBounce: (t) => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
  /** Overshoot-and-settle, the KR button/popup signature. */
  outPop: (t) => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2),
};

/** Axis-aligned circle overlap test in the XZ plane. */
export const circlesOverlap = (ax, az, ar, bx, bz, br) =>
  distSq2D(ax, az, bx, bz) <= (ar + br) * (ar + br);
