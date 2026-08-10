import * as THREE from 'three';
import { clamp01, lerp, smoothstep } from '../core/MathUtils.js';
import { fbm, sfbm, sdRoundedBox } from './Noise.js';

/**
 * The height field.
 *
 * OWNER: world agent.
 *
 * Kingdom Rush maps are not flat: they are an island-shaped plateau with a
 * defined rim, a raised mesa or two, a river cut through them, and gameplay
 * lanes planed flat so the painted path never ripples. All of that is one
 * analytic function baked into a regular grid at load, because:
 *
 *  - `heightAt()` is called by every enemy, soldier and VFX every frame, so it
 *    must be O(1). Sampling a grid is; walking a spline is not.
 *  - The terrain mesh, the painted ground texture, the water depth ramp and the
 *    prop scatter all have to agree *exactly* on where the ground is. One grid,
 *    one truth.
 *
 * Two grids are produced: `gH` is the real terrain surface (used by the mesh and
 * the painter) and `gW` is the walkable surface (bridge decks stamped on top),
 * which is what `world.heightAt()` returns.
 */

/** Global water surface. River and sea share it so one plane covers both. */
export const WATER_Y = -0.85;
/** Sea floor beyond the island rim — deep enough to read as "the map ends". */
export const SEA_FLOOR = -9.2;
/** River channel bed. 1.4 below the surface = a wadeable, readable river. */
export const RIVER_BED = -2.25;

/**
 * "Far away" for the stamped distance fields. Finite (not Infinity) so that
 * bilinear interpolation across the edge of a stamped region stays sane.
 */
const BIG = 64;

/**
 * How close a world point is to each edge of the *camera frame* (not the mesh
 * region, which extends past it so nothing pops at the border).
 *
 * Wave-C framing device. STYLE_BIBLE §3.5.4/§3.5.5: Kingdom Rush composes with
 * a decorative non-playable border — the far field is desaturated and pushed
 * toward the ambient hue, the extreme foreground is darkened ~40%, and both are
 * crowded with canopy so the player feels *inside* a place. All three of those
 * need the same "how far into the border am I" number, so it lives here.
 *
 * @returns {{near:number, far:number, side:number, any:number}} 0 inside, 1 at
 *   the frame edge. `near` = toward the camera (screen bottom), `far` = away.
 */
export function frameEdges(def, x, z) {
  const F = def.frame ?? def.region;
  const f = def.frameFeather ?? 9;
  const wFar = Array.isArray(f) ? f[0] : f;
  const wNear = Array.isArray(f) ? f[1] : f;
  const wSide = Array.isArray(f) ? f[2] : f;
  const near = clamp01(1 - (F.maxZ - z) / wNear);
  const far = clamp01(1 - (z - F.minZ) / wFar);
  const side = Math.max(clamp01(1 - (x - F.minX) / wSide), clamp01(1 - (F.maxX - x) / wSide));
  return { near, far, side, any: Math.max(near, Math.max(far, side)) };
}

export class Terrain {
  /**
   * @param {object} def   level definition
   * @param {import('./Path.js').Path[]} lanes  enemy lanes (planed flat)
   * @param {import('./Path.js').Path|null} river
   */
  constructor(def, lanes, river) {
    this.def = def;
    this.lanes = lanes;
    this.river = river;

    const R = def.region;
    this.minX = R.minX; this.maxX = R.maxX;
    this.minZ = R.minZ; this.maxZ = R.maxZ;
    this.w = R.maxX - R.minX;
    this.d = R.maxZ - R.minZ;

    const step = def.gridStep ?? 0.35;
    this.nx = Math.max(8, Math.round(this.w / step) + 1);
    this.nz = Math.max(8, Math.round(this.d / step) + 1);
    this.dx = this.w / (this.nx - 1);
    this.dz = this.d / (this.nz - 1);

    const n = this.nx * this.nz;
    this.gH = new Float32Array(n);      // terrain surface
    this.gW = new Float32Array(n);      // walkable surface (bridges)
    this.gLand = new Float32Array(n);   // pre-coast, pre-river land height
    this.gCoast = new Float32Array(n);  // signed distance to the coastline
    this.gLane = new Float32Array(n);   // distance to nearest lane centreline
    this.gLaneY = new Float32Array(n);  // lane deck height at that nearest point
    this.gRiver = new Float32Array(n);  // distance to river centreline
    this.gSlope = new Float32Array(n);  // |grad h|
    this.gAO = new Float32Array(n);     // crevice darkening 0..1

    this.riverHalf = def.river?.width ? def.river.width * 0.5 : 2.2;
    this.bridges = [];
  }

  // ------------------------------------------------------------- analytic
  /** Signed distance to the (wobbled) coastline. Negative on land. */
  coastField(x, z) {
    const I = this.def.island;
    const d = sdRoundedBox(x - I.cx, z - I.cz, I.hx, I.hz, I.r);
    const w = sfbm(x * I.wobbleFreq + 17.3, z * I.wobbleFreq - 9.1, 3) * I.wobble;
    const w2 = sfbm(x * I.wobbleFreq * 3.1 - 4.4, z * I.wobbleFreq * 3.1 + 6.2, 2) * I.wobble * 0.35;
    return d + w + w2;
  }

  /**
   * Lift contributed by the authored mesas/plateaus/knolls, in world units.
   *
   * `max` rather than `sum`: overlapping masses must merge into one landform,
   * not stack into a spike. Each entry may carry its own `h` so a level can
   * build a varied skyline (a tall ridge behind a lower shoulder) instead of
   * one flat table, which reads as a diorama edge.
   */
  mesaLift(x, z) {
    let m = 0;
    const list = this.def.mesas || [];
    const dflt = this.def.mesaHeight ?? 3.4;
    for (let i = 0; i < list.length; i++) {
      const M = list[i];
      const d = sdRoundedBox(x - M.cx, z - M.cz, M.hx, M.hz, M.r);
      const w = sfbm(x * 0.11 + i * 31.7, z * 0.11 - i * 13.3, 3) * (M.wobble ?? 1.1);
      const mask = 1 - smoothstep(clamp01((d + w + M.fall * 0.5) / M.fall));
      const lift = mask * (M.h ?? dflt);
      if (lift > m) m = lift;
    }
    return m;
  }

  /**
   * Land height before the coast falls away and before the river is cut.
   * Rolling relief + mesas + (only where a coastline is actually in play) a
   * raised, irregular coastal rim.
   */
  landHeight(x, z) {
    const A = this.def.relief ?? [1.15, 0.42, 0.14];
    const roll = sfbm(x * 0.042 + 11.2, z * 0.042 - 3.7, 4) * A[0]
               + sfbm(x * 0.115 - 5.1, z * 0.115 + 8.3, 3) * A[1]
               + sfbm(x * 0.31 + 2.2, z * 0.31 - 7.9, 2) * A[2];
    let h = (this.def.baseHeight ?? 0.4) + roll;
    h += this.mesaLift(x, z);

    // Coastal rim: a berm 2–5 units inside the shore, height modulated by noise
    // so the edge alternates headland / cove instead of reading as a wall.
    // Skipped entirely on levels whose coastline sits outside the camera frame
    // (greenfields since wave C) — there is no shore to berm.
    if (this.def.coastalRim !== false) {
      const cd = this.coastField(x, z);
      const t = (cd + 3.6) / 3.0;
      const rim = Math.exp(-t * t) * (cd < 0.6 ? 1 : 0);
      h += rim * (0.55 + 2.1 * fbm(x * 0.075 - 21.4, z * 0.075 + 33.8, 3));
    }
    return h;
  }

  // ---------------------------------------------------------------- build
  bake() {
    this._bakeLand();
    this._bakeRiver();
    this._bakeLanes();
    this._bakeSurface();
    this._bakePlots();
    this._bakeBridges();
    this._bakeDerived();
    return this;
  }

  _bakeLand() {
    const { nx, nz, minX, minZ, dx, dz } = this;
    for (let j = 0; j < nz; j++) {
      const z = minZ + j * dz;
      for (let i = 0; i < nx; i++) {
        const x = minX + i * dx;
        const k = j * nx + i;
        this.gLand[k] = this.landHeight(x, z);
        this.gCoast[k] = this.coastField(x, z);
      }
    }
  }

  /** Rasterise a distance field around a polyline by stamping discs. */
  _stampDistance(field, samples, radius, extra) {
    const { nx, nz, minX, minZ, dx, dz } = this;
    const cr = Math.ceil(radius / Math.min(dx, dz));
    for (let s = 0; s < samples.length; s++) {
      const p = samples[s];
      const ci = Math.round((p.x - minX) / dx);
      const cj = Math.round((p.z - minZ) / dz);
      const i0 = Math.max(0, ci - cr), i1 = Math.min(nx - 1, ci + cr);
      const j0 = Math.max(0, cj - cr), j1 = Math.min(nz - 1, cj + cr);
      for (let j = j0; j <= j1; j++) {
        const z = minZ + j * dz;
        const ddz = z - p.z;
        for (let i = i0; i <= i1; i++) {
          const x = minX + i * dx;
          const ddx = x - p.x;
          const dist = Math.sqrt(ddx * ddx + ddz * ddz);
          const k = j * nx + i;
          if (dist < field[k]) {
            field[k] = dist;
            if (extra) extra(k, s);
          }
        }
      }
    }
  }

  _bakeRiver() {
    this.gRiver.fill(BIG);
    if (this.river) {
      this._stampDistance(this.gRiver, this.river.samples(), this.riverHalf + 4.5, null);
    }
    // Pools (springs, ponds) join the same field so they carve, paint and
    // repel props exactly like a wide stretch of river.
    const { nx, nz, minX, minZ, dx, dz } = this;
    for (const P of this.def.pools || []) {
      const R = P.r + this.riverHalf + 4.5;
      const cr = Math.ceil(R / Math.min(dx, dz));
      const ci = Math.round((P.x - minX) / dx), cj = Math.round((P.z - minZ) / dz);
      for (let j = Math.max(0, cj - cr); j <= Math.min(nz - 1, cj + cr); j++) {
        const z = minZ + j * dz;
        for (let i = Math.max(0, ci - cr); i <= Math.min(nx - 1, ci + cr); i++) {
          const x = minX + i * dx;
          const wob = sfbm(x * 0.4 + 5, z * 0.4 - 3, 2) * 0.45;
          const d = Math.max(0, Math.hypot(x - P.x, z - P.z) - P.r + wob);
          const k = j * nx + i;
          if (d < this.gRiver[k]) this.gRiver[k] = d;
        }
      }
    }
  }

  _bakeLanes() {
    this.gLane.fill(BIG);
    // Height profile along each lane, heavily smoothed so the walking surface
    // never inherits the high-frequency ground roll.
    for (const lane of this.lanes) {
      const s = lane.samples();
      const raw = new Float32Array(s.length);
      for (let i = 0; i < s.length; i++) raw[i] = this.landHeight(s[i].x, s[i].z);
      const win = Math.max(4, Math.round(s.length * 0.02));
      const smooth = new Float32Array(s.length);
      let acc = 0;
      for (let i = 0; i < s.length; i++) {
        let sum = 0, cnt = 0;
        for (let k = -win; k <= win; k++) {
          const q = i + k;
          if (q < 0 || q >= s.length) continue;
          sum += raw[q]; cnt++;
        }
        smooth[i] = sum / cnt;
        acc += smooth[i];
      }
      void acc;
      lane._deckY = smooth;
      this._stampDistance(this.gLane, s, lane.width * 0.5 + this.def.laneApron + 0.5,
        (k, si) => { this.gLaneY[k] = smooth[si]; });
    }
  }

  /** 0 away from the lane, 1 on the walking surface. */
  laneFlatten(dist, halfWidth) {
    return 1 - smoothstep(clamp01((dist - halfWidth) / this.def.laneApron));
  }

  /** 0 outside the channel, 1 in the middle of it. */
  riverMask(dist) {
    return 1 - smoothstep(clamp01((dist - this.riverHalf * 0.62) / (this.riverHalf * 0.85)));
  }

  _bakeSurface() {
    const { nx, nz } = this;
    const halfW = this.lanes[0] ? this.lanes[0].width * 0.5 : 2;
    for (let k = 0; k < nx * nz; k++) {
      let h = this.gLand[k];
      const cd = this.gCoast[k];

      // Coast: a short steep face into the water, then a plunge to the sea floor.
      h = lerp(h, -2.6, smoothstep(clamp01(cd / 1.55)));
      h = lerp(h, SEA_FLOOR, smoothstep(clamp01((cd - 1.25) / 2.6)));

      const rm = this.riverMask(this.gRiver[k]);
      // Plane the lane flat, but never inside the river — the channel must stay
      // open under the bridge.
      const lf = this.laneFlatten(this.gLane[k], halfW) * (1 - rm * 0.94);
      h = lerp(h, this.gLaneY[k], lf);

      if (rm > 0.001) h = Math.min(h, lerp(h, RIVER_BED, rm));
      this.gH[k] = h;
    }
  }

  /** Plane a disc under every build plot so towers never stand on a slope. */
  _bakePlots() {
    const { nx, nz, minX, minZ, dx, dz } = this;
    const plots = this.def.plots || [];
    this.plotY = new Float32Array(plots.length);
    for (let p = 0; p < plots.length; p++) {
      const P = plots[p];
      const y = this.sampleGrid(this.gH, P.x, P.z);
      this.plotY[p] = y;
      const R = (P.radius ?? 2.5) + 1.5;
      const cr = Math.ceil(R / Math.min(dx, dz));
      const ci = Math.round((P.x - minX) / dx), cj = Math.round((P.z - minZ) / dz);
      for (let j = Math.max(0, cj - cr); j <= Math.min(nz - 1, cj + cr); j++) {
        const z = minZ + j * dz;
        for (let i = Math.max(0, ci - cr); i <= Math.min(nx - 1, ci + cr); i++) {
          const x = minX + i * dx;
          const dist = Math.hypot(x - P.x, z - P.z);
          const t = 1 - smoothstep(clamp01((dist - (P.radius ?? 2.5) * 0.75) / 1.9));
          if (t <= 0) continue;
          const k = j * nx + i;
          this.gH[k] = lerp(this.gH[k], y, t);
        }
      }
    }
  }

  /**
   * Find where each lane crosses the river and record a bridge span. The deck
   * is stamped into the walk grid so enemies cross at deck height while the
   * terrain mesh keeps a real gap beneath.
   */
  _bakeBridges() {
    this.gW.set(this.gH);
    if (!this.river) return;

    for (const lane of this.lanes) {
      const s = lane.samples();
      let inSpan = false, start = 0;
      for (let i = 0; i < s.length; i++) {
        const rd = this.sampleGrid(this.gRiver, s[i].x, s[i].z);
        const inside = rd < this.riverHalf + 1.6;
        if (inside && !inSpan) { inSpan = true; start = i; }
        if ((!inside || i === s.length - 1) && inSpan) {
          inSpan = false;
          const end = i;
          if (end - start < 3) continue;
          const mid = (start + end) >> 1;
          const a = s[start], b = s[end];
          const len = Math.hypot(b.x - a.x, b.z - a.z) + 2.6;
          const deckY = Math.max(lane._deckY[start], lane._deckY[end]) + 0.12;
          this.bridges.push({
            x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5,
            angle: Math.atan2(b.x - a.x, b.z - a.z),
            length: len, width: lane.width + 1.5, deckY,
            rise: 0.34, mid,
          });
        }
      }
    }

    // Stamp the arched decks into the walk grid.
    const { nx, nz, minX, minZ, dx, dz } = this;
    for (const B of this.bridges) {
      const ca = Math.cos(-B.angle), sa = Math.sin(-B.angle);
      const R = Math.max(B.length, B.width) * 0.5 + 1;
      const cr = Math.ceil(R / Math.min(dx, dz));
      const ci = Math.round((B.x - minX) / dx), cj = Math.round((B.z - minZ) / dz);
      for (let j = Math.max(0, cj - cr); j <= Math.min(nz - 1, cj + cr); j++) {
        const z = minZ + j * dz;
        for (let i = Math.max(0, ci - cr); i <= Math.min(nx - 1, ci + cr); i++) {
          const x = minX + i * dx;
          const px = x - B.x, pz = z - B.z;
          // rotate into bridge space: +u along the span, +v across it
          const u = px * ca - pz * sa;
          const v = px * sa + pz * ca;
          if (Math.abs(u) > B.length * 0.5 || Math.abs(v) > B.width * 0.5) continue;
          const t = u / (B.length * 0.5);
          const k = j * nx + i;
          this.gW[k] = B.deckY + B.rise * (1 - t * t);
        }
      }
    }
  }

  _bakeDerived() {
    const { nx, nz, dx, dz, gH } = this;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const xm = gH[j * nx + Math.max(0, i - 1)], xp = gH[j * nx + Math.min(nx - 1, i + 1)];
        const zm = gH[Math.max(0, j - 1) * nx + i], zp = gH[Math.min(nz - 1, j + 1) * nx + i];
        const gx = (xp - xm) / (2 * dx), gz = (zp - zm) / (2 * dz);
        this.gSlope[k] = Math.hypot(gx, gz);
      }
    }
    // Crevice/contact darkening: how far below the local neighbourhood a cell sits.
    const rad = 3;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        let mx = -1e9;
        for (let b = -rad; b <= rad; b++) {
          const jj = Math.min(nz - 1, Math.max(0, j + b));
          for (let a = -rad; a <= rad; a++) {
            const ii = Math.min(nx - 1, Math.max(0, i + a));
            const v = gH[jj * nx + ii];
            if (v > mx) mx = v;
          }
        }
        this.gAO[j * nx + i] = clamp01((mx - gH[j * nx + i]) * 0.42);
      }
    }
  }

  // -------------------------------------------------------------- sampling
  /** Bilinear sample of any grid array at world (x,z). */
  sampleGrid(g, x, z) {
    const fx = (x - this.minX) / this.dx;
    const fz = (z - this.minZ) / this.dz;
    let i = Math.floor(fx), j = Math.floor(fz);
    const nx = this.nx, nz = this.nz;
    if (i < 0) i = 0; else if (i > nx - 2) i = nx - 2;
    if (j < 0) j = 0; else if (j > nz - 2) j = nz - 2;
    let tx = fx - i, tz = fz - j;
    tx = tx < 0 ? 0 : tx > 1 ? 1 : tx;
    tz = tz < 0 ? 0 : tz > 1 ? 1 : tz;
    const k = j * nx + i;
    const a = g[k], b = g[k + 1], c = g[k + nx], d = g[k + nx + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  }

  /** Walkable surface height — what the rest of the game means by "the ground". */
  heightAt(x, z) { return this.sampleGrid(this.gW, x, z); }
  /** True terrain surface (ignores bridge decks). */
  groundAt(x, z) { return this.sampleGrid(this.gH, x, z); }

  // ------------------------------------------------------------------ mesh
  buildMesh(material) {
    const { nx, nz, minX, minZ, dx, dz, gH } = this;
    const count = nx * nz;
    const pos = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        pos[k * 3] = minX + i * dx;
        pos[k * 3 + 1] = gH[k];
        pos[k * 3 + 2] = minZ + j * dz;
        uv[k * 2] = i / (nx - 1);
        uv[k * 2 + 1] = 1 - j / (nz - 1);
      }
    }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let p = 0;
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        idx[p++] = a; idx[p++] = c; idx[p++] = b;
        idx[p++] = b; idx[p++] = c; idx[p++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'terrain';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}
