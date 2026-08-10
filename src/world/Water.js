import * as THREE from 'three';
import { WATER_Y } from './Terrain.js';

/**
 * Sea + river surface.
 *
 * OWNER: world agent.
 *
 * One flat plane at a single water level serves both the ocean around the
 * island and the river cut through it — the depth ramp, shoreline foam and
 * river tint are all baked into a planar-projected texture that reads the same
 * height grid the terrain does, so the waterline lands exactly on the geometry.
 *
 * Motion is two counter-scrolling foam sheets. Both are driven from
 * `game.time()`, never `performance.now()`, so `freezeTime()` produces
 * byte-identical captures (CONTRACT §2).
 */
export class Water {
  constructor(game, def, waterTexture, waveTexture) {
    this.game = game;
    const R = def.waterRegion;
    const w = R.maxX - R.minX, d = R.maxZ - R.minZ;
    this.group = new THREE.Group();
    this.group.name = 'water';

    // --- far backdrop: flat abyss so panning never reveals the plane edge
    const farGeo = new THREE.PlaneGeometry(700, 700, 1, 1);
    farGeo.rotateX(-Math.PI / 2);
    const farMat = game.materials.stylized({
      color: def.paint.waterAbyss, roughness: 0.95, metalness: 0,
      bands: 2, rim: 0, shadowTint: 0.25, tag: 'waterFar',
    });
    const far = new THREE.Mesh(farGeo, farMat);
    far.position.set(0, WATER_Y - 0.04, 0);
    far.matrixAutoUpdate = false; far.updateMatrix();
    far.renderOrder = -2;
    this.group.add(far);
    this.farGeo = farGeo;

    // --- the painted surface
    const geo = new THREE.PlaneGeometry(w, d, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = game.materials.stylized({
      color: 0xffffff, roughness: 0.92, metalness: 0,
      bands: 2, rim: 0.14, shadowTint: 0.3, tag: 'waterSurface',
    });
    mat.map = waterTexture;
    mat.needsUpdate = true;
    const surf = new THREE.Mesh(geo, mat);
    surf.position.set((R.minX + R.maxX) * 0.5, WATER_Y, (R.minZ + R.maxZ) * 0.5);
    surf.matrixAutoUpdate = false; surf.updateMatrix();
    surf.renderOrder = -1;
    this.group.add(surf);
    this.geo = geo;

    // --- two scrolling foam sheets
    this.layers = [];
    const specs = [
      { tile: 11.0, y: 0.014, sx: 0.016, sz: 0.009, opacity: 0.5, additive: false },
      { tile: 6.2, y: 0.028, sx: -0.011, sz: 0.017, opacity: 0.34, additive: true },
    ];
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const tex = waveTexture.clone();
      tex.needsUpdate = true;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(700 / s.tile, 700 / s.tile);
      const lm = game.materials.overlay({
        transparent: true, opacity: s.opacity, depthTest: true,
        additive: s.additive, side: THREE.FrontSide, tag: `wave${i}`,
      });
      lm.map = tex;
      lm.needsUpdate = true;
      const g = new THREE.PlaneGeometry(700, 700, 1, 1);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, lm);
      m.position.set(0, WATER_Y + s.y, 0);
      m.matrixAutoUpdate = false; m.updateMatrix();
      m.renderOrder = 1;
      this.group.add(m);
      this.layers.push({ tex, speed: s, geo: g });
    }
  }

  /** Presentation-only; called from World.render(). */
  update(t) {
    for (const l of this.layers) {
      l.tex.offset.x = (t * l.speed.sx) % 1;
      l.tex.offset.y = (t * l.speed.sz) % 1;
    }
  }

  dispose() {
    this.geo.dispose();
    this.farGeo.dispose();
    for (const l of this.layers) { l.geo.dispose(); l.tex.dispose(); }
  }
}
