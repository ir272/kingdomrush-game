/**
 * Tiny synchronous pub/sub. Subsystems talk through this instead of importing
 * each other, which is what keeps the modules independently ownable.
 *
 * Canonical event names live in docs/CONTRACT.md — add there before emitting.
 */
export class EventBus {
  constructor() {
    this._map = new Map();
    this._anyHandlers = [];
  }

  on(type, fn) {
    let list = this._map.get(type);
    if (!list) this._map.set(type, (list = []));
    list.push(fn);
    return () => this.off(type, fn);
  }

  once(type, fn) {
    const off = this.on(type, (payload) => { off(); fn(payload); });
    return off;
  }

  off(type, fn) {
    const list = this._map.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  /** Fires for every event; used by the debug recorder. */
  onAny(fn) {
    this._anyHandlers.push(fn);
    return () => {
      const i = this._anyHandlers.indexOf(fn);
      if (i >= 0) this._anyHandlers.splice(i, 1);
    };
  }

  emit(type, payload) {
    const list = this._map.get(type);
    if (list) {
      // Iterate a copy so handlers may unsubscribe during dispatch.
      for (const fn of list.slice()) {
        try { fn(payload); }
        catch (err) { console.error(`[EventBus] handler for "${type}" threw:`, err); }
      }
    }
    for (const fn of this._anyHandlers) {
      try { fn(type, payload); } catch { /* recorder must never break the sim */ }
    }
  }

  clear() { this._map.clear(); this._anyHandlers.length = 0; }
}
