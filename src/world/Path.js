import * as THREE from 'three';

/**
 * An enemy lane. Built from coarse authored waypoints, resampled to a uniform
 * arc-length table so `pointAt(distance)` is O(1) and walk speed is constant —
 * naive spline `t` sampling makes enemies visibly speed up on straights.
 *
 * Lanes can branch: a path may declare `next` alternatives that the spawner
 * chooses between, which is how Kingdom Rush maps fork.
 */
export class Path {
  /**
   * @param {Array<{x:number,z:number,y?:number}>} waypoints
   * @param {object} [opts] { width, id, loop }
   */
  constructor(waypoints, opts = {}) {
    this.id = opts.id ?? 'path';
    this.width = opts.width ?? 2.6;
    this.waypoints = waypoints;

    this.curve = new THREE.CatmullRomCurve3(
      waypoints.map((p) => new THREE.Vector3(p.x, p.y ?? 0, p.z)),
      !!opts.loop,
      'centripetal',   // avoids the cusps 'catmullrom' produces on tight turns
      0.5,
    );

    // Arc-length reparameterisation table.
    const N = opts.samples ?? Math.max(256, waypoints.length * 48);
    this._samples = new Array(N + 1);
    this._cumLen = new Float32Array(N + 1);
    let len = 0;
    let prev = this.curve.getPoint(0);
    this._samples[0] = prev.clone();
    this._cumLen[0] = 0;
    for (let i = 1; i <= N; i++) {
      const p = this.curve.getPoint(i / N);
      len += p.distanceTo(prev);
      this._samples[i] = p.clone();
      this._cumLen[i] = len;
      prev = p;
    }
    this.length = len;
    this._N = N;
  }

  /**
   * The arc-length resample table. Terrain baking, ribbon generation and prop
   * scatter all walk this instead of re-evaluating the spline.
   * @returns {THREE.Vector3[]}
   */
  samples() { return this._samples; }

  /** World position at `d` metres along the lane. Clamps at both ends. */
  pointAt(d, out = new THREE.Vector3()) {
    const { _cumLen: c, _samples: s, _N: N } = this;
    if (d <= 0) return out.copy(s[0]);
    if (d >= this.length) return out.copy(s[N]);
    // Binary search the arc-length table.
    let lo = 0, hi = N;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] <= d) lo = mid; else hi = mid;
    }
    const seg = c[hi] - c[lo];
    const t = seg > 1e-6 ? (d - c[lo]) / seg : 0;
    return out.copy(s[lo]).lerp(s[hi], t);
  }

  /** Unit forward vector at `d`. */
  tangentAt(d, out = new THREE.Vector3()) {
    const e = Math.min(0.35, this.length * 0.001);
    const a = this.pointAt(Math.max(0, d - e), _tmpA);
    const b = this.pointAt(Math.min(this.length, d + e), _tmpB);
    return out.subVectors(b, a).normalize();
  }

  /** Heading in radians for `object.rotation.y`. */
  headingAt(d) {
    const t = this.tangentAt(d, _tmpC);
    return Math.atan2(t.x, t.z);
  }

  /**
   * Lateral offset so a group of enemies walks abreast instead of single-file
   * down the centreline — a big part of why KR crowds read as an army.
   */
  pointAtOffset(d, lateral, out = new THREE.Vector3()) {
    this.pointAt(d, out);
    if (!lateral) return out;
    const t = this.tangentAt(d, _tmpC);
    out.x += -t.z * lateral;
    out.z += t.x * lateral;
    return out;
  }

  /** Nearest distance-along-path to a world point. Used for soldier blocking. */
  projectPoint(x, z) {
    let best = 0, bestD2 = Infinity;
    const s = this._samples;
    for (let i = 0; i <= this._N; i += 2) {
      const dx = s[i].x - x, dz = s[i].z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = this._cumLen[i]; }
    }
    return { distance: best, sqDistToPath: bestD2 };
  }

  /** Distance from a world point to the lane centreline. */
  distanceToPath(x, z) { return Math.sqrt(this.projectPoint(x, z).sqDistToPath); }
}

const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
