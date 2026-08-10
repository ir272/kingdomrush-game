/**
 * Deterministic hash noise for terrain, texture painting and prop scatter.
 *
 * OWNER: world agent.
 *
 * Everything here is a pure function of its integer/float inputs — no state, no
 * Math.random, no clock. Two runs of the same level bake produce byte-identical
 * pixels, which is the whole point (docs/CONTRACT.md §2).
 */

/** 2D integer lattice hash → [0,1). */
export function hash2i(x, y) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 3D integer lattice hash → [0,1). Third channel picks a variant/stream. */
export function hash3i(x, y, k) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 1D hash → [0,1). */
export function hash1i(i) {
  let h = Math.imul(i | 0, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise on the unit lattice. */
export function valueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2i(xi, yi), b = hash2i(xi + 1, yi);
  const c = hash2i(xi, yi + 1), d = hash2i(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** Fractal value noise in [0,1]. */
export function fbm(x, y, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, y * freq) * amp;
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return sum / norm;
}

/** Signed fractal noise in [-1,1]. */
export const sfbm = (x, y, octaves = 4) => fbm(x, y, octaves) * 2 - 1;

/** Ridged noise — sharper creases, good for rock strata and coastlines. */
export function ridged(x, y, octaves = 3) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise(x * freq, y * freq) * 2 - 1);
    sum += n * n * amp;
    norm += amp; amp *= 0.5; freq *= 2.11;
  }
  return sum / norm;
}

/** Smooth 1D value noise — used for path edge wobble along arc length. */
export function noise1(x) {
  const xi = Math.floor(x), xf = x - xi;
  const u = xf * xf * (3 - 2 * xf);
  return hash1i(xi) * (1 - u) + hash1i(xi + 1) * u;
}

/** Fractal 1D noise in [-1,1]. */
export function sfbm1(x, octaves = 3) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise1(x * freq + i * 37.1) * amp;
    norm += amp; amp *= 0.5; freq *= 2.07;
  }
  return (sum / norm) * 2 - 1;
}

/** 2D signed distance to a rounded box centred at the origin. Negative inside. */
export function sdRoundedBox(px, pz, hx, hz, r) {
  const qx = Math.abs(px) - hx + r;
  const qz = Math.abs(pz) - hz + r;
  const ax = qx > 0 ? qx : 0, az = qz > 0 ? qz : 0;
  return Math.min(Math.max(qx, qz), 0) + Math.hypot(ax, az) - r;
}
