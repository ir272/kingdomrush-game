/**
 * Object pool. The sim runs at a fixed 60Hz with hundreds of projectiles and
 * thousands of particles alive at once; allocating those per-frame produces GC
 * hitches that are immediately visible as stutter. Everything transient pools.
 */
export class Pool {
  /**
   * @param {() => any} create      Factory for a fresh instance.
   * @param {(o:any) => void} [reset]  Called on release, before the object goes back in.
   * @param {number} [prealloc]     Instances to build up front.
   */
  constructor(create, reset = null, prealloc = 0) {
    this._create = create;
    this._reset = reset;
    this._free = [];
    this.liveCount = 0;
    this.peakLive = 0;
    for (let i = 0; i < prealloc; i++) this._free.push(create());
  }

  acquire() {
    const o = this._free.pop() ?? this._create();
    this.liveCount++;
    if (this.liveCount > this.peakLive) this.peakLive = this.liveCount;
    return o;
  }

  release(o) {
    if (!o) return;
    if (this._reset) this._reset(o);
    this._free.push(o);
    this.liveCount--;
  }

  get freeCount() { return this._free.length; }

  drain() { this._free.length = 0; this.liveCount = 0; }
}

/**
 * Dense array of live entities with O(1) removal by swap-and-pop.
 * Iteration order is unstable by design — never rely on it for gameplay.
 */
export class SwapList {
  constructor() { this.items = []; }
  get length() { return this.items.length; }
  add(item) { this.items.push(item); return item; }
  removeAt(i) {
    const last = this.items.length - 1;
    const item = this.items[i];
    if (i !== last) this.items[i] = this.items[last];
    this.items.length = last;
    return item;
  }
  remove(item) {
    const i = this.items.indexOf(item);
    return i >= 0 ? this.removeAt(i) : null;
  }
  clear() { this.items.length = 0; }
  [Symbol.iterator]() { return this.items[Symbol.iterator](); }
}
