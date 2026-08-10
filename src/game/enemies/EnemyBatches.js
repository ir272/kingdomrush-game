import * as THREE from 'three';

/**
 * Instanced draw batching for enemy geometry, contact shadows and health bars.
 *
 * OWNER: enemy agent.
 *
 * Contract §6 caps the frame at 350 draw calls with 40+ enemies on screen. A
 * per-enemy `new Mesh` hierarchy costs (parts x enemies x 2 passes) — 40
 * goblins alone would be ~400 calls once the G-buffer pass is counted. Batching
 * by (rig part, material) instead makes the cost a function of how many enemy
 * TYPES are visible, not how many enemies: a full mixed wave of eight types is
 * ~36 instanced meshes however deep the crowd gets.
 *
 * Everything here is preallocated and rewritten in place each frame — no
 * allocation in the render path.
 */
export class PartBatches {
  /**
   * @param {THREE.Object3D} root  scene group (must be a direct, named child of
   *   the scene so `GBuffer` classifies these meshes as inkable actors)
   */
  constructor(root) {
    this.root = root;
    this.map = new Map();
  }

  /** Register a part. Idempotent — the first caller wins. */
  define(key, geometry, material, capacity = 24) {
    if (this.map.has(key)) return this.map.get(key);
    const b = { key, geometry, material, cap: capacity, n: 0, mesh: null };
    this._alloc(b, capacity);
    this.map.set(key, b);
    return b;
  }

  _alloc(b, cap) {
    const old = b.mesh;
    const m = new THREE.InstancedMesh(b.geometry, b.material, cap);
    m.name = 'enemyPart:' + b.key;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;   // positions are rewritten every frame
    m.castShadow = false;      // contact shadows are drawn explicitly (bible §3.2)
    m.receiveShadow = true;
    m.count = 0;
    m.visible = false;
    b.cap = cap;
    b.mesh = m;
    this.root.add(m);
    if (old) {
      // carry over whatever this frame already wrote, then retire the old mesh
      m.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, Math.min(old.cap * 16, cap * 16)));
      m.instanceColor.array.set(old.instanceColor.array.subarray(0, Math.min(old.cap * 3, cap * 3)));
      this.root.remove(old);
      old.dispose();
    }
  }

  begin() { for (const b of this.map.values()) b.n = 0; }

  /**
   * @param {string} key
   * @param {THREE.Matrix4} matrix  world transform of the rig node
   * @param {number} r multiplier on the vertex colour — >1 overbrights (hit flash)
   */
  push(key, matrix, r = 1, g = 1, bl = 1) {
    const b = this.map.get(key);
    if (!b) return;
    if (b.n >= b.cap) this._alloc(b, b.cap * 2);
    const i = b.n++;
    matrix.toArray(b.mesh.instanceMatrix.array, i * 16);
    const c = b.mesh.instanceColor.array;
    c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = bl;
  }

  end() {
    for (const b of this.map.values()) {
      const m = b.mesh;
      m.count = b.n;
      m.visible = b.n > 0;
      if (b.n > 0) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    }
  }

  dispose() {
    for (const b of this.map.values()) { this.root.remove(b.mesh); b.mesh.dispose(); b.geometry.dispose(); }
    this.map.clear();
  }
}

/**
 * A single instanced overlay layer (one contact-shadow style, or one health-bar
 * lamina). Same idea as PartBatches but with an explicit render order, because
 * the bar's outline / track / fill must stack in a fixed order and they are all
 * depth-test-free transparent quads.
 */
export class OverlayBatch {
  constructor(root, geometry, material, { capacity = 32, renderOrder = 0, layer = 1 } = {}) {
    this.geometry = geometry;
    this.material = material;
    this.renderOrder = renderOrder;
    this.layer = layer;
    this.root = root;
    this.cap = 0; this.n = 0; this.mesh = null;
    this._alloc(capacity);
  }

  _alloc(cap) {
    const old = this.mesh;
    const m = new THREE.InstancedMesh(this.geometry, this.material, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = false; m.receiveShadow = false;
    m.renderOrder = this.renderOrder;
    m.layers.set(this.layer);
    m.count = 0; m.visible = false;
    this.cap = cap;
    this.mesh = m;
    this.root.add(m);
    if (old) {
      m.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, Math.min(this.n * 16, cap * 16)));
      m.instanceColor.array.set(old.instanceColor.array.subarray(0, Math.min(this.n * 3, cap * 3)));
      this.root.remove(old); old.dispose();
    }
  }

  begin() { this.n = 0; }

  push(matrix, r = 1, g = 1, b = 1) {
    if (this.n >= this.cap) this._alloc(this.cap * 2);
    const i = this.n++;
    matrix.toArray(this.mesh.instanceMatrix.array, i * 16);
    const c = this.mesh.instanceColor.array;
    c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b;
  }

  end() {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n > 0) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  }

  dispose() { this.root.remove(this.mesh); this.mesh.dispose(); this.geometry.dispose(); }
}
