/**
 * Deterministic seeded RNG (mulberry32).
 *
 * Every stochastic decision in the game MUST go through an RNG instance so the
 * screenshot harness can reproduce a frame exactly. Never call Math.random().
 */
export class RNG {
  constructor(seed = 0x1a2b3c4d) {
    this.seed = seed >>> 0;
    this._s = this.seed;
  }

  reset(seed = this.seed) {
    this.seed = seed >>> 0;
    this._s = this.seed;
    return this;
  }

  /** float in [0,1) */
  next() {
    this._s = (this._s + 0x6d2b79f5) >>> 0;
    let t = this._s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** float in [min,max) */
  range(min, max) { return min + (max - min) * this.next(); }

  /** integer in [min,max] inclusive */
  int(min, max) { return Math.floor(this.range(min, max + 1)); }

  bool(p = 0.5) { return this.next() < p; }

  sign() { return this.next() < 0.5 ? -1 : 1; }

  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }

  /** Weighted pick. `weights` parallel to `arr`. */
  weighted(arr, weights) {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += weights[i];
    let r = this.next() * total;
    for (let i = 0; i < arr.length; i++) {
      r -= weights[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  }

  /** In-place Fisher-Yates. */
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** Uniform point in unit disc. */
  disc(out = { x: 0, y: 0 }) {
    const a = this.next() * Math.PI * 2;
    const r = Math.sqrt(this.next());
    out.x = Math.cos(a) * r;
    out.y = Math.sin(a) * r;
    return out;
  }

  /** Approx. standard normal via Box-Muller. */
  gaussian(mean = 0, stdev = 1) {
    const u = 1 - this.next();
    const v = this.next();
    return mean + stdev * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Independent child stream — lets subsystems diverge without desyncing each other. */
  fork(salt = 0) { return new RNG((this.seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0); }
}

/** Shared default stream. Prefer `game.rng` / a forked stream inside subsystems. */
export const rng = new RNG();
