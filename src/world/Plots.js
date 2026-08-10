import * as THREE from 'three';
import { Builder, prim } from './Props.js';

/**
 * Build plots.
 *
 * OWNER: world agent.
 *
 * STYLE_BIBLE §2.2: build plots are "the *only* pure-neutral, low-saturation
 * shapes in the terrain: a pale circular pad with a tiny cream signpost flag on
 * a stick". That contrast — neutral, geometric, man-made — against a frame that
 * is otherwise saturated and organic is the entire reason a player reads them
 * as interactive in 200 ms. So: pale stone pad, darker set ring, worn dirt
 * centre, and the signpost, which is the single most recognisable KR tell.
 *
 * All plots share one InstancedMesh (one draw call) plus one additive ring for
 * the hover glow. `plot.mesh` is a proxy Object3D whose `.visible` the tower
 * system toggles; we mirror that into the instance matrices each frame.
 */

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * @param {object} P      biome paint block
 * @param {number} radius pad major (X) radius in world units
 * @param {number} squash minor/major axis ratio applied along Z
 *
 * ### Wave-C round 2: shape and chroma
 *
 * Round 1 measured 88 x 73 px against CONTRACT §5a's ~100 x ~50 — 33% over the
 * height ceiling — because the pad was built as a true ground circle, which the
 * 53-degree camera squashes to 0.80. The reference pads are drawn *tighter*
 * than a real ground circle because they are stylised marks, not geometry, so
 * the mesh itself is now an ellipse: 2.15 units across gives 101 px, and a 0.62
 * Z-squash on top of the camera's 0.80 gives 50 px.
 *
 * It was also the wrong colour — H37.9 / S58.1 / V82.4, a saturated warm tan in
 * the same hue family as the lane, so twelve of them read as more dirt. §2.2
 * wants "the only pure-neutral, low-saturation shapes in the terrain". The
 * palette is now neutral bone (see the paint block) and the heavy dark stone
 * kerb ring is gone: it made every plot read as a cistern.
 */
function buildPadGeometry(P, radius, squash) {
  const G = prim();
  const b = new Builder();
  const disc = new THREE.CylinderGeometry(1, 1, 1, 26, 1);
  const rz = radius * squash;

  // Pale bone pad, laid straight on the clearing. No kerb ring.
  b.add(disc, { pos: [0, 0.06, 0], scale: [radius, 0.11, rz] },
    { base: P.plotStone, top: P.plotStoneLight, y0: 0.0, y1: 0.13 });
  // A slightly worn centre, just enough to stop it being a flat coin.
  b.add(disc, { pos: [0, 0.115, 0], scale: [radius * 0.72, 0.02, rz * 0.72] },
    { base: P.plotCentre, top: P.plotCentreLight, y0: 0.1, y1: 0.13 });
  // Four low setting stones on the rim: reads as "prepared ground" at 20 px
  // without the dark ring's cistern silhouette.
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    b.add(G.box, {
      pos: [Math.cos(a) * radius * 0.88, 0.085, Math.sin(a) * rz * 0.88],
      rot: [0, -a, 0], scale: [0.26, 0.12, 0.3],
    }, { base: P.plotKerb, top: P.plotStoneLight, y0: 0.02, y1: 0.15 });
  }

  // Signpost: a stick with a small CREAM PENNANT (kr-12, kr-14). Round 1 used
  // a square board, and a square raked back for a 53-degree camera is a
  // lozenge — it read as litter. A triangle on a pole reads as a marker at
  // 20 px, which is the only size that matters here.
  const sx = radius * 0.60, sz = -rz * 0.55;
  b.add(G.box, { pos: [sx, 0.55, sz], scale: [0.09, 1.1, 0.09] },
    { base: P.signPost, top: P.signPostLight, y0: 0.1, y1: 1.1 });
  b.add(G.cone3, { pos: [sx + 0.30, 0.98, sz + 0.10], rot: [-0.5, 0, -1.57], scale: [0.30, 0.62, 0.09] },
    { base: P.signFace, top: P.signFaceLight, y0: 0.8, y1: 1.2 });
  b.add(G.box, { pos: [sx, 1.13, sz], scale: [0.13, 0.11, 0.13] },
    { base: P.signFrame, top: P.signPostLight });

  return b.build('plotPad');
}

export class Plots {
  /**
   * @param {object} game
   * @param {import('./Terrain.js').Terrain} terrain
   * @param {object} def level definition
   */
  constructor(game, terrain, def, material, overlayMat) {
    this.game = game;
    this.records = [];
    const P = def.paint;
    const radius = def.plotRadius ?? 1.85;
    const squash = def.plotSquash ?? 1;

    this.geo = buildPadGeometry(P, radius, squash);
    this.mesh = new THREE.InstancedMesh(this.geo, material, def.plots.length);
    this.mesh.name = 'plots';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;

    // additive hover/idle glow, flat on the ground plane, matching the pad's
    // stylised squash rather than the true ground circle
    const ringGeo = new THREE.RingGeometry(radius * 0.92, radius * 1.24, 40, 1);
    ringGeo.rotateX(-Math.PI / 2);
    ringGeo.scale(1, 1, squash);
    this.glow = new THREE.InstancedMesh(ringGeo, overlayMat, def.plots.length);
    this.glow.name = 'plotGlow';
    this.glow.frustumCulled = false;
    this.glowGeo = ringGeo;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    const black = new THREE.Color(0, 0, 0);

    this.plots = def.plots.map((p, i) => {
      const y = terrain.plotY ? terrain.plotY[i] : terrain.groundAt(p.x, p.z);
      const rot = p.angle ?? ((i * 1.7) % (Math.PI * 2));
      e.set(0, rot, 0); q.setFromEuler(e);
      v.set(p.x, y, p.z);
      m.compose(v, q, s);
      this.mesh.setMatrixAt(i, m);
      m.compose(v.set(p.x, y + 0.07, p.z), q, s);
      this.glow.setMatrixAt(i, m);
      this.glow.setColorAt(i, black);
      this.records.push(m.clone());

      const proxy = new THREE.Object3D();
      proxy.position.set(p.x, y, p.z);
      proxy.visible = true;
      return {
        id: `plot${i}`, index: i, x: p.x, z: p.z, y,
        kind: p.kind ?? 'ground',
        mesh: proxy, tower: null, hovered: false,
      };
    });

    this.mesh.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
    this._prevVisible = this.plots.map(() => true);
    this._c = new THREE.Color();
  }

  reset() {
    for (const p of this.plots) { p.tower = null; p.hovered = false; p.mesh.visible = true; }
    this._prevVisible = this.plots.map(() => false); // force a re-sync
  }

  addTo(root) { root.add(this.mesh); root.add(this.glow); }

  /**
   * Mirror `plot.mesh.visible` (which TowerSystem toggles) into the instanced
   * transforms, and drive the hover glow. Presentation only.
   */
  update(game) {
    const t = game.time();
    let dirty = false;
    for (let i = 0; i < this.plots.length; i++) {
      const p = this.plots[i];
      const show = p.mesh.visible && !p.tower;
      if (show !== this._prevVisible[i]) {
        this.mesh.setMatrixAt(i, show ? this.records[i] : HIDDEN);
        this._prevVisible[i] = show;
        dirty = true;
      }
      // Idle shimmer keeps the plots feeling live; hover lifts it hard. Kept
      // low: in the references an empty plot is subtle until you touch it.
      const pulse = 0.085 + 0.035 * Math.sin(t * 1.7 + i * 1.3);
      const k = show ? (p.hovered ? 0.85 : pulse) : 0;
      this._c.setRGB(k * 0.85, k * 0.95, k * 0.55);
      this.glow.setColorAt(i, this._c);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.glowGeo.dispose();
  }
}
