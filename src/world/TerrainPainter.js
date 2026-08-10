import * as THREE from 'three';
import { clamp01, smoothstep } from '../core/MathUtils.js';
import { fbm, sfbm1, valueNoise, hash2i } from './Noise.js';
import { WATER_Y, frameEdges } from './Terrain.js';

/**
 * Procedural hand-painted ground and water textures.
 *
 * OWNER: world agent.
 *
 * Why a texture and not vertex colour: STYLE_BIBLE §3.4 asks for "broad flat
 * colour with a handful of hand-placed darker tufts and a scattering of tiny
 * 3–6 px blade marks". At 1920×1080 that is detail at ~4 px, i.e. roughly 6 cm
 * of world space — three orders of magnitude finer than the terrain mesh. The
 * only way to get it is to paint pixels.
 *
 * The texture is planar-projected over the XZ plane, so a texel maps to an
 * exact world position. That lets the painter read the *same* height grid the
 * mesh uses and paint cliffs, strata, shorelines and contact shadows where the
 * geometry actually is.
 *
 * Everything is deterministic: hash noise plus a seeded RNG, no clock, no
 * Math.random. Bakes are cached per level in World.js so a scenario reload
 * costs nothing.
 */

// ------------------------------------------------------------------ colour
const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const cssOf = (c, a = 1) => (a >= 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
  : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);
const css = (hex, a = 1) => cssOf(rgb(hex), a);

function mix(a, b, t, out) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

/** Multi-stop ramp over [0,1]; stops are [t, [r,g,b]]. */
function ramp(stops, t, out) {
  if (t <= stops[0][0]) { out[0] = stops[0][1][0]; out[1] = stops[0][1][1]; out[2] = stops[0][1][2]; return out; }
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      return mix(a[1], b[1], (t - a[0]) / (b[0] - a[0]), out);
    }
  }
  const l = stops[stops.length - 1][1];
  out[0] = l[0]; out[1] = l[1]; out[2] = l[2];
  return out;
}

// ------------------------------------------------------------------ canvas
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(canvas, aniso = 8) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/**
 * Maps world XZ ↔ canvas pixels for a rectangular region. `v` runs 1→0 with
 * increasing z so the canvas reads top-to-bottom as far-to-near, exactly how
 * you'd paint the map by hand.
 */
class Projector {
  constructor(region, width) {
    this.minX = region.minX; this.minZ = region.minZ;
    this.w = region.maxX - region.minX;
    this.d = region.maxZ - region.minZ;
    this.W = width;
    this.H = Math.round(width * (this.d / this.w));
    this.ppu = this.W / this.w;
  }
  px(x) { return (x - this.minX) * this.ppu; }
  py(z) { return (z - this.minZ) * this.ppu; }
  u(px) { return this.minX + px / this.ppu; }
  v(py) { return this.minZ + py / this.ppu; }
  /** UV for a world position, matching flipY=true CanvasTexture sampling. */
  uv(x, z, out) { out[0] = (x - this.minX) / this.w; out[1] = 1 - (z - this.minZ) / this.d; return out; }
}

// ================================================================== ground
export function paintGround(terrain, def, rng) {
  const P = def.paint;
  const proj = new Projector(def.region, def.texWidth ?? 2048);
  const canvas = makeCanvas(proj.W, proj.H);
  const ctx = canvas.getContext('2d', { alpha: false });

  rasterBase(ctx, proj, terrain, def, P);
  paintBlotches(ctx, proj, terrain, P, rng);
  paintWornGround(ctx, proj, terrain, def, P, rng);
  for (const lane of terrain.lanes) paintPath(ctx, proj, terrain, lane, P, rng);
  paintPlotClearings(ctx, proj, terrain, def, P, rng);
  paintRiverBed(ctx, proj, terrain, P, rng);
  paintFoliageMarks(ctx, proj, terrain, P, rng);

  return { canvas, texture: toTexture(canvas, 8), projector: proj };
}

/**
 * Bilinear sampler over the terrain grid. The index and weights are computed
 * once per pixel and reused for every channel — the raster pass reads nine of
 * them three million times, so the naive `sampleGrid` per channel is the
 * difference between a 0.4 s and a 3 s bake.
 */
function makeSampler(terrain) {
  const nx = terrain.nx, nz = terrain.nz;
  const minX = terrain.minX, minZ = terrain.minZ;
  const dx = terrain.dx, dz = terrain.dz;
  return {
    k: 0, tx: 0, tz: 0, nx,
    at(x, z) {
      const fx = (x - minX) / dx, fz = (z - minZ) / dz;
      let i = Math.floor(fx), j = Math.floor(fz);
      if (i < 0) i = 0; else if (i > nx - 2) i = nx - 2;
      if (j < 0) j = 0; else if (j > nz - 2) j = nz - 2;
      let tx = fx - i, tz = fz - j;
      this.tx = tx < 0 ? 0 : tx > 1 ? 1 : tx;
      this.tz = tz < 0 ? 0 : tz > 1 ? 1 : tz;
      this.k = j * nx + i;
    },
    get(g) {
      const k = this.k, n = this.nx, tx = this.tx, tz = this.tz;
      const a = g[k], b = g[k + 1], c = g[k + n], d = g[k + n + 1];
      return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
    },
  };
}

/** Pre-evaluate a noise field onto the terrain grid so pixels can interpolate. */
function noiseGrid(terrain, freq, octaves, ox, oz) {
  const { nx, nz, minX, minZ, dx, dz } = terrain;
  const g = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    const z = minZ + j * dz;
    for (let i = 0; i < nx; i++) {
      g[j * nx + i] = fbm((minX + i * dx) * freq + ox, z * freq + oz, octaves);
    }
  }
  return g;
}

/**
 * Per-pixel base: grass value structure, cliff rock with height strata, beach
 * sand and crevice shadow — everything that has to follow the height field.
 */
function rasterBase(ctx, proj, terrain, def, P) {
  const { W, H } = proj;
  const img = ctx.createImageData(W, H);
  const data = img.data;
  const S = makeSampler(terrain);
  const nPatch = noiseGrid(terrain, 0.075, 3, 4.3, -12.1);
  const nWarm = noiseGrid(terrain, 0.034, 2, 61.2, -27.5);
  const nMoss = noiseGrid(terrain, 0.22, 2, 19.0, -5.0);
  /**
   * The mottle used to be a `noiseGrid` too, evaluated on the 0.37-unit terrain
   * grid and bilinearly interpolated per pixel. At frequency 0.29 that is only
   * ~9 texels per noise cell, and the interpolation seams showed up as regular
   * horizontal banding in the flat grass at a 4.7 px and 6.4 px period, 11-13x
   * above the local noise floor — a mechanical, resolution-locked artifact
   * across a field that is supposed to read as hand-painted, and it did not
   * scale with ground distance. Evaluated per pixel it has no grid to alias
   * against. The two low-frequency fields (patch, warm) are still gridded:
   * at 0.075 and 0.034 they are massively oversampled and show nothing.
   */
  const mottleAt = (x, z) => valueNoise(x * 0.29 - 8.8, z * 0.29 + 3.4) * 0.63
                           + valueNoise(x * 0.73 + 4.1, z * 0.73 - 2.3) * 0.37;
  const edgeAt = (x, z) => valueNoise(x * 0.5 + 31.0, z * 0.5 - 17.0);

  const GRASS = [
    [0.00, rgb(P.grassDeep)],
    [0.28, rgb(P.grassLow)],
    [0.55, rgb(P.grassMid)],
    [0.78, rgb(P.grassKey)],
    [1.00, rgb(P.grassHi)],
  ];
  const ROCK_LO = rgb(P.rockLow), ROCK_MID = rgb(P.rockMid), ROCK_HI = rgb(P.rockHi);
  const ROCK_WARM = rgb(P.rockWarm), ROCK_DEEP = rgb(P.rockDeep);
  const SAND = rgb(P.sand), SAND_WET = rgb(P.sandWet), GRAVEL = rgb(P.gravel);
  const GRASS_DEEP = rgb(P.grassDeep), SHADOW = rgb(P.terrainShadow);
  const MOSS = rgb(P.moss);

  const out = [0, 0, 0], tmp = [0, 0, 0], tmp2 = [0, 0, 0];
  const invPpu = 1 / proj.ppu;
  /** Levels whose coastline is inside the frame still want beaches by height. */
  const seaside = def.coastalRim !== false;
  const baseH = def.baseHeight ?? 0.4;
  const AMBIENT = rgb(def.theme?.skyColor ?? 0x9dc4e8);

  for (let j = 0; j < H; j++) {
    const z = proj.minZ + (j + 0.5) * invPpu;
    for (let i = 0; i < W; i++) {
      const x = proj.minX + (i + 0.5) * invPpu;

      S.at(x, z);
      const h = S.get(terrain.gH);
      const slope = S.get(terrain.gSlope);
      const ao = S.get(terrain.gAO);
      const rd = S.get(terrain.gRiver);

      // ---- grass value structure ------------------------------------
      const patch = S.get(nPatch);
      const mottle = mottleAt(x, z);
      const warm = S.get(nWarm);
      // Bias raised in wave-C r2 (was `patch * 1.25 - 0.28`). `patch` has mean
      // 0.5, so the old expression centred the field at t=0.345 — between
      // grassLow and grassMid, two stops below the authored key. That is a
      // large part of why the authored grassKey never appeared on screen.
      // Centred at 0.44 the field sits on grassMid, where a biome key belongs.
      const t = clamp01(patch * 1.28 - 0.20 + (mottle - 0.5) * 0.30 + (h - baseH) * 0.05);
      ramp(GRASS, t, out);
      // Colour-temperature drift: lime-warm in the open, blue-green in hollows.
      // Halved in wave-C r2. At +/-15 R and -12 B this was rotating the lit
      // field from the authored H95-105 down to a measured H70-85 AND adding
      // chroma on top of the grade's saturation gain — a third of the terrain
      // saturation the CONTRACT §5a ordering was failing on came from here
      // rather than from the palette.
      const wshift = (warm - 0.5) * 2;
      out[0] += wshift * 7; out[1] += wshift * 2; out[2] -= wshift * 6;
      // Slope shading — the painted equivalent of a crease. Deliberately light:
      // the grade's contrast curve does the modelling, and baking it in here is
      // what dragged the dominant terrain tone under the V48 floor (COLOUR LAW).
      const crease = clamp01(slope * 0.55);
      mix(out, GRASS_DEEP, crease * 0.22, out);

      // ---- cliff rock with height strata ----------------------------
      // Threshold raised from 0.5: at a 53-degree camera a 30-degree grass
      // slope is foreshortened to almost nothing, so painting strata on it
      // produced a mud smear across the ridge instead of a rock face. Rock now
      // needs a genuine cliff. Rocky *character* on gentle relief comes from
      // the `outcrop` prop, which has silhouette.
      const rockT = smoothstep(clamp01((slope - 0.85) / 0.85));
      if (rockT > 0.004) {
        const bandV = h * 1.05 + (mottle - 0.5) * 0.7 + patch * 0.5;
        const band = bandV - Math.floor(bandV);
        const tri = Math.abs(band * 2 - 1);
        mix(ROCK_LO, ROCK_HI, tri, tmp);
        mix(tmp, ROCK_WARM, clamp01((band - 0.62) * 2.6), tmp);
        mix(tmp, ROCK_MID, 0.28, tmp);
        const grit = hash2i(i * 3 + 11, j * 7 + 5);
        tmp[0] += (grit - 0.5) * 13; tmp[1] += (grit - 0.5) * 13; tmp[2] += (grit - 0.5) * 13;
        // Moss clinging to the gentler parts of the face.
        const moss = clamp01((0.95 - slope * 0.42)) * S.get(nMoss);
        mix(tmp, MOSS, moss * 0.45, tmp);
        mix(out, tmp, rockT, out);
      }

      // ---- shoreline: dry sand above the line, wet gravel below -----
      // Gated on proximity to actual water. Greenfields' coastline now sits
      // outside the frame, so an unconditional height test painted beaches into
      // every inland hollow.
      const above = h - WATER_Y;
      if (above < 1.5 && (seaside || rd < terrain.riverHalf + 6.5)) {
        const edge = edgeAt(x, z) * 0.55;
        const beach = clamp01(1 - (above - 0.15 + edge) / 1.3);
        mix(out, SAND, beach * 0.82 * (1 - rockT * 0.55), out);
        if (above < 0.25) {
          const wet = clamp01((0.25 - above) / 0.9);
          mix(out, SAND_WET, wet * 0.8, out);
          mix(out, GRAVEL, clamp01((-above) * 0.55) * 0.7, out);
        }
      }

      // ---- river bed ------------------------------------------------
      if (rd < terrain.riverHalf + 2.4) {
        const bank = 1 - smoothstep(clamp01((rd - terrain.riverHalf * 0.5) / 2.2));
        mix(out, GRAVEL, bank * 0.62, out);
        const pebble = hash2i(i * 5 + 3, j * 3 + 7);
        mix(out, SAND, bank * pebble * 0.4, out);
      }

      // ---- crevice / contact darkening -------------------------------
      /**
       * Wave-C round 2: 0.38 -> 0.15.
       *
       * This multiply, plus the crease term above, was the single biggest
       * offender in the "frame is 10-17 V below Kingdom Rush" finding. The
       * authored grassKey is V77.6 and it was rendering at V50: the shade/AO
       * bake was eating ~28 value points off the painted palette before
       * lighting, grading or anything else touched the pixel, and the result
       * was an overcast field.
       *
       * A field-wide multiply is the wrong tool for that job anyway. The
       * darkening that glues objects to the ground is *local* (§3.2's contact
       * halo), and the contact-shadow decals under actors already do it and
       * were measured correct. What is left here is a whisper of crevice tone,
       * enough to keep hollows from reading flat.
       */
      mix(out, SHADOW, clamp01(ao) * 0.15, out);

      // ---- frame border: atmosphere far, shadow near ------------------
      // Bible §3.5.4 is directional and we were applying it symmetrically. The
      // far field (top of frame) recedes — desaturated, lifted toward the sky
      // ambient. The near field (bottom) and the wings are the foreground
      // proscenium and go *down* in value, containing the eye.
      const E = frameEdges(def, x, z);
      if (E.far > 0) {
        // desaturate ~45% toward luminance, then nudge 12% toward the sky
        // ambient. Mixing straight to grey-blue (the first cut) turned the
        // ridge into a mud band and cost the biome its hue at the top of frame.
        const l = out[0] * 0.2126 + out[1] * 0.7152 + out[2] * 0.0722;
        for (let ch = 0; ch < 3; ch++) {
          const d = l + (out[ch] - l) * 0.70;
          tmp2[ch] = d + (AMBIENT[ch] - d) * 0.10;
        }
        // Wave-C r2: 0.55 -> 0.40. With the field's chroma now low to begin
        // with, a further 45% desaturation toward a blue-grey ambient turned
        // the whole top band into teal mush instead of a receding meadow.
        mix(out, tmp2, E.far * E.far * 0.40, out);
      }
      // Near/side proscenium. Halved in wave-C r2: the corners measured V44.7
      // against kr-11's 49 and the 50-58 target, and the vignette DELTA was
      // already correct (22.0 vs the references' 21.2 / 25.9) — the whole curve
      // was simply sitting an octave low, so darkening the border further was
      // buying contrast we already had at the cost of value we did not.
      const dim = Math.max(E.near * 0.30, E.side * 0.18);
      if (dim > 0) mix(out, SHADOW, dim * dim * 0.55 + dim * 0.06, out);

      const k = (j * W + i) * 4;
      data[k] = out[0] < 0 ? 0 : out[0] > 255 ? 255 : out[0];
      data[k + 1] = out[1] < 0 ? 0 : out[1] > 255 ? 255 : out[1];
      data[k + 2] = out[2] < 0 ? 0 : out[2] > 255 ? 255 : out[2];
      data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Broad soft colour blotches — the "painted by hand" low frequency.
 *
 * Strengthened in wave C. The reference frames are not a uniform green field:
 * kr-01 and kr-11 both carry big soft patches of lighter and darker grass that
 * give the ground shape and stop it reading as a fill. At alpha 0.07–0.20 ours
 * were invisible under the grade.
 */
function paintBlotches(ctx, proj, terrain, P, rng) {
  const tints = [P.grassHi, P.grassKey, P.grassLow, P.grassLow, P.grassDeep,
    P.grassDeep, P.grassWarm, P.grassCool];
  ctx.save();
  for (let i = 0; i < 340; i++) {
    const x = rng.range(proj.minX, proj.minX + proj.w);
    const z = rng.range(proj.minZ, proj.minZ + proj.d);
    const h = terrain.sampleGrid(terrain.gH, x, z);
    if (h < WATER_Y + 0.35) continue;
    const slope = terrain.sampleGrid(terrain.gSlope, x, z);
    if (slope > 0.75) continue;
    const r = rng.range(3.0, 11.0) * proj.ppu;
    const c = rng.pick(tints);
    const a = rng.range(0.13, 0.34);
    const cx = proj.px(x), cy = proj.py(z);
    const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    g.addColorStop(0, css(c, a));
    g.addColorStop(0.6, css(c, a * 0.55));
    g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * rng.range(0.55, 0.95), rng.range(0, Math.PI), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Trampled dirt bleeding out of the lanes into the grass. */
function paintWornGround(ctx, proj, terrain, def, P, rng) {
  ctx.save();
  for (const lane of terrain.lanes) {
    const s = lane.samples();
    const n = Math.round(lane.length * 1.6);
    for (let i = 0; i < n; i++) {
      const si = Math.floor(rng.next() * (s.length - 1));
      const p = s[si];
      const q = s[Math.min(s.length - 1, si + 1)];
      const tx = q.x - p.x, tz = q.z - p.z;
      const tl = Math.hypot(tx, tz) || 1;
      const off = rng.sign() * rng.range(lane.width * 0.45, lane.width * 0.5 + 3.4);
      const x = p.x - (tz / tl) * off;
      const z = p.z + (tx / tl) * off;
      if (terrain.sampleGrid(terrain.gH, x, z) < WATER_Y + 0.3) continue;
      const r = rng.range(0.7, 2.6) * proj.ppu;
      const cx = proj.px(x), cy = proj.py(z);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      const a = rng.range(0.1, 0.34);
      g.addColorStop(0, css(P.dirtPatch, a));
      g.addColorStop(1, css(P.dirtPatch, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * rng.range(0.6, 1), rng.range(0, Math.PI), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Bare-earth patches out in the open field. kr-01 and kr-06 both break the
  // lawn up with warm scuffed ground well away from the road; without it a
  // frame that is now *all* land reads as one flat hue. Each patch is a soft
  // tan disc with a dark grass lip on its far side, so it has a little form.
  ctx.save();
  const lanes = terrain.lanes;
  for (let i = 0; i < 74; i++) {
    const x = rng.range(proj.minX + 3, proj.minX + proj.w - 3);
    const z = rng.range(proj.minZ + 3, proj.minZ + proj.d - 3);
    if (terrain.sampleGrid(terrain.gH, x, z) < WATER_Y + 0.8) continue;
    if (terrain.sampleGrid(terrain.gSlope, x, z) > 0.65) continue;
    if (terrain.sampleGrid(terrain.gRiver, x, z) < terrain.riverHalf + 2.0) continue;
    const ld = terrain.sampleGrid(terrain.gLane, x, z);
    if (ld < (lanes[0] ? lanes[0].width * 0.5 : 2) + 4.5) continue;
    const r = rng.range(1.1, 3.6) * proj.ppu;
    const cx = proj.px(x), cy = proj.py(z);
    const rot = rng.range(0, Math.PI);
    const sq = rng.range(0.55, 0.9);
    ctx.fillStyle = css(P.grassDeep, 0.30);
    ctx.beginPath();
    ctx.ellipse(cx, cy - r * 0.1, r * 1.12, r * sq * 1.12, rot, 0, Math.PI * 2);
    ctx.fill();
    // Alpha halved in wave-C r2. Against a low-chroma lawn these were reading
    // as pale tan holes in the field rather than as scuffed ground.
    const g = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    g.addColorStop(0, css(P.dirtPatch, rng.range(0.24, 0.44)));
    g.addColorStop(0.65, css(P.dirtPatch, 0.2));
    g.addColorStop(1, css(P.dirtPatch, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * sq, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  void def;
}

// -------------------------------------------------------------- the path
/**
 * Build a closed ribbon polygon around a lane with a noisy edge.
 * @param {number} extra  widen (or, negative, inset) the half-width
 */
function ribbonPolygon(lane, halfW, extra, amp, seed) {
  const steps = Math.max(80, Math.round(lane.length * 3.4));
  const left = [], right = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const d = (i / steps) * lane.length;
    lane.pointAt(d, p);
    lane.tangentAt(d, t);
    const nx = -t.z, nz = t.x;
    const wl = sfbm1(d * 0.42 + seed, 3) * amp + sfbm1(d * 1.7 + seed + 40, 2) * amp * 0.35;
    const wr = sfbm1(d * 0.42 + seed + 90, 3) * amp + sfbm1(d * 1.7 + seed + 170, 2) * amp * 0.35;
    // Taper the ends so the ribbon does not stop with a blunt square edge.
    const endFade = Math.min(1, Math.min(d, lane.length - d) / 1.2);
    const hwL = Math.max(0.12, (halfW + extra + wl) * (0.55 + 0.45 * endFade));
    const hwR = Math.max(0.12, (halfW + extra + wr) * (0.55 + 0.45 * endFade));
    left.push([p.x + nx * hwL, p.z + nz * hwL]);
    right.push([p.x - nx * hwR, p.z - nz * hwR]);
  }
  right.reverse();
  return left.concat(right);
}

function tracePoly(ctx, proj, poly) {
  ctx.beginPath();
  ctx.moveTo(proj.px(poly[0][0]), proj.py(poly[0][1]));
  for (let i = 1; i < poly.length; i++) ctx.lineTo(proj.px(poly[i][0]), proj.py(poly[i][1]));
  ctx.closePath();
}

/**
 * The lane. STYLE_BIBLE §2.2: "The path is a light ribbon on a darker field,
 * always" — V 80–99 against V 55–67 grass, and the *least* textured surface in
 * the frame. Construction, outside-in:
 *   soft AO halo → dark grass lip → warm rim → bright sand body → brighter core
 *   → cart ruts → pebbles → grass tufts spilling over the edge.
 */
function paintPath(ctx, proj, terrain, lane, P, rng) {
  void terrain;
  const hw = lane.width * 0.5;
  const seed = 13.7 + lane.id.length * 3.3;
  const amp = 0.34;

  const body = ribbonPolygon(lane, hw, 0, amp, seed);
  const lip = ribbonPolygon(lane, hw, 1.05, amp * 1.25, seed);
  const halo = ribbonPolygon(lane, hw, 2.3, amp * 1.4, seed);

  ctx.save();

  // 1. soft contact halo in the grass
  ctx.filter = `blur(${Math.round(proj.ppu * 0.75)}px)`;
  ctx.fillStyle = css(P.terrainShadow, 0.2);
  tracePoly(ctx, proj, halo); ctx.fill();
  ctx.filter = 'none';

  // 2. dark scalloped grass lip. This is the single most recognisable thing
  // about a Kingdom Rush road: a crisp band of deep green, noticeably darker
  // than the surrounding lawn, with rounded bumps breaking over the dirt. See
  // kr-11 and kr-05. Wave B's was 0.62 units wide at 90% alpha and half of it
  // was then covered by the warm rim, leaving ~9 px of mush.
  ctx.fillStyle = css(P.laneLip ?? P.grassDeep, 1);
  tracePoly(ctx, proj, lip); ctx.fill();
  ctx.fillStyle = css(P.tuftDark, 0.85);
  tracePoly(ctx, proj, ribbonPolygon(lane, hw, 0.62, amp * 1.1, seed + 3.1)); ctx.fill();

  // 3. warm rim just inside the lip
  ctx.fillStyle = css(P.pathRim, 1);
  tracePoly(ctx, proj, ribbonPolygon(lane, hw, 0.20, amp, seed)); ctx.fill();

  // 4. the bright body
  ctx.fillStyle = css(P.pathMain, 1);
  tracePoly(ctx, proj, body); ctx.fill();

  // clip everything that follows to the ribbon
  tracePoly(ctx, proj, body);
  ctx.clip();

  /**
   * 5. Everything that used to track the spline is gone.
   *
   * Round 1 laid a blurred `pathCore` ribbon down the centreline and two pairs
   * of cart-rut strokes at +/-0.44 of the half-width. Contrast-boosted, that is
   * light and dark ARCS FOLLOWING THE SPLINE — it reads as an extruded ribbon
   * with a UV gradient rather than a worn trail, which is the tell that gives
   * away a 3D game imitating a painted one. STYLE_BIBLE §3.4: the path is the
   * least textured surface in the frame and what texture it has is sparse
   * pebbles and one or two cracks, never structure that tracks the spline.
   *
   * What is left is a flat base value plus spline-independent scatter, and a
   * single soft inner edge shade — that one is at the BOUNDARY, not a band
   * across the ribbon, and without it the road has no thickness at all.
   */
  ctx.filter = `blur(${Math.round(proj.ppu * 0.3)}px)`;
  ctx.strokeStyle = css(P.pathEdge, 0.4);
  ctx.lineWidth = proj.ppu * 0.7;
  ctx.lineJoin = 'round';
  tracePoly(ctx, proj, body); ctx.stroke();
  ctx.filter = 'none';
  ctx.lineCap = 'round';

  // 6. pebbles and grit — sparse, per the bible the path stays under-textured
  const pebbles = Math.round(lane.length * 6.4);
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < pebbles; i++) {
    const d = rng.range(0, lane.length);
    lane.pointAt(d, p); lane.tangentAt(d, t);
    const off = rng.range(-1, 1) * hw * 0.94;
    const x = p.x - t.z * off, z = p.z + t.x * off;
    const cx = proj.px(x), cy = proj.py(z);
    const r = rng.range(0.045, 0.14) * proj.ppu;
    ctx.fillStyle = css(P.pathRim, rng.range(0.18, 0.42));
    ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.4, r, r * 0.75, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = css(P.pebbleLight, rng.range(0.4, 0.85));
    ctx.beginPath(); ctx.ellipse(cx, cy - r * 0.2, r * 0.85, r * 0.62, 0, 0, Math.PI * 2); ctx.fill();
  }

  // 9. a couple of dry cracks
  for (let i = 0; i < Math.round(lane.length * 0.28); i++) {
    const d = rng.range(0, lane.length);
    lane.pointAt(d, p); lane.tangentAt(d, t);
    const off = rng.range(-0.7, 0.7) * hw;
    let x = p.x - t.z * off, z = p.z + t.x * off;
    ctx.strokeStyle = css(P.pathRim, rng.range(0.1, 0.22));
    ctx.lineWidth = proj.ppu * rng.range(0.03, 0.07);
    ctx.beginPath();
    ctx.moveTo(proj.px(x), proj.py(z));
    let ang = rng.range(0, Math.PI * 2);
    for (let k = 0; k < 4; k++) {
      ang += rng.range(-0.8, 0.8);
      x += Math.cos(ang) * rng.range(0.2, 0.55);
      z += Math.sin(ang) * rng.range(0.2, 0.55);
      ctx.lineTo(proj.px(x), proj.py(z));
    }
    ctx.stroke();
  }
  ctx.restore();

  // 10. grass tufts breaking over the lip — the signature KR path edge
  paintEdgeTufts(ctx, proj, lip, P, rng, 0.8, 1.25);
}

/** Little rounded grass bumps and blades along a boundary polygon. */
function paintEdgeTufts(ctx, proj, poly, P, rng, density, size = 1) {
  const tuftColors = [P.laneLip ?? P.grassDeep, P.grassDeep, P.tuftDark, P.grassDeep];
  ctx.save();
  for (let i = 2; i < poly.length - 2; i++) {
    if (rng.next() > density) continue;
    const [x, z] = poly[i];
    const [px2, pz2] = poly[i - 2];
    let tx = x - px2, tz = z - pz2;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    // inward normal (polygon winds so that -n points into the ribbon)
    const nx = -tz, nz = tx;
    const cx = proj.px(x), cy = proj.py(z);
    const r = rng.range(0.14, 0.34) * size * proj.ppu;
    ctx.fillStyle = css(rng.pick(tuftColors), rng.range(0.7, 1));
    ctx.beginPath();
    ctx.ellipse(cx - nx * r * 0.3 * proj.ppu * 0.02, cy, r, r * rng.range(0.6, 1.0), 0, 0, Math.PI * 2);
    ctx.fill();
    if (rng.next() < 0.28) {
      // a blade flicking over the edge
      const len = rng.range(0.28, 0.7) * proj.ppu;
      const wid = rng.range(0.05, 0.1) * proj.ppu;
      const ex = cx + nx * len * rng.range(0.4, 1) - tx * len * rng.range(-0.4, 0.4);
      const ey = cy + nz * len * rng.range(0.4, 1) - tz * len * rng.range(-0.4, 0.4);
      ctx.fillStyle = css(rng.pick(tuftColors), rng.range(0.7, 1));
      ctx.beginPath();
      ctx.moveTo(cx - tx * wid, cy - tz * wid);
      ctx.lineTo(cx + tx * wid, cy + tz * wid);
      ctx.lineTo(ex, ey);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Worn clearing under each build plot.
 *
 * Wave-C round 2: the painted clearing is squashed along Z to match the pad
 * mesh (see Plots.js) so the two agree, and it is repainted in the neutral bone
 * palette. Round 1 painted it in `plotDirt` at 0.8 alpha over the raster with
 * none of the AO bake on top, which is exactly why the pads measured brighter
 * and more saturated than any actor in the frame.
 */
function paintPlotClearings(ctx, proj, terrain, def, P, rng) {
  const sq = def.plotSquash ?? 1;
  for (const plot of def.plots) {
    const R = plot.radius ?? 2.5;
    const poly = [];
    const steps = 56;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wob = 1 + sfbm1(i * 0.4 + plot.x * 3.1 + plot.z * 1.7, 3) * 0.14;
      poly.push([plot.x + Math.cos(a) * R * wob, plot.z + Math.sin(a) * R * wob * sq]);
    }
    // Contrast discipline: an *empty* plot is a hint, not a landmark.
    ctx.save();
    ctx.filter = `blur(${Math.round(proj.ppu * 0.6)}px)`;
    ctx.fillStyle = css(P.terrainShadow, 0.14);
    tracePoly(ctx, proj, poly.map(([x, z]) => [plot.x + (x - plot.x) * 1.3, plot.z + (z - plot.z) * 1.3]));
    ctx.fill();
    ctx.filter = 'none';

    ctx.fillStyle = css(P.grassDeep, 0.5);
    tracePoly(ctx, proj, poly.map(([x, z]) => [plot.x + (x - plot.x) * 1.12, plot.z + (z - plot.z) * 1.12]));
    ctx.fill();

    ctx.fillStyle = css(P.plotDirt, 0.85);
    tracePoly(ctx, proj, poly); ctx.fill();

    ctx.save();
    tracePoly(ctx, proj, poly); ctx.clip();
    const cx = proj.px(plot.x), cy = proj.py(plot.z);
    const g = ctx.createRadialGradient(cx, cy - R * proj.ppu * 0.2, 0, cx, cy, R * proj.ppu * 1.1);
    g.addColorStop(0, css(P.plotDirtLight, 0.4));
    g.addColorStop(1, css(P.plotDirtLight, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - R * proj.ppu * 1.2, cy - R * proj.ppu * 1.2, R * proj.ppu * 2.4, R * proj.ppu * 2.4);
    for (let i = 0; i < 22; i++) {
      const a = rng.range(0, Math.PI * 2), rr = Math.sqrt(rng.next()) * R;
      const px = proj.px(plot.x + Math.cos(a) * rr), py = proj.py(plot.z + Math.sin(a) * rr * sq);
      const s = rng.range(0.05, 0.12) * proj.ppu;
      ctx.fillStyle = css(P.plotStoneLight, rng.range(0.25, 0.6));
      ctx.beginPath(); ctx.ellipse(px, py, s, s * 0.75, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
    paintEdgeTufts(ctx, proj, poly, P, rng, 0.7);
  }
  void terrain;
}

/** Wet gravel + pebble bar along the river, painted over the base raster. */
function paintRiverBed(ctx, proj, terrain, P, rng) {
  if (!terrain.river) return;
  const lane = terrain.river;
  const hw = terrain.riverHalf;
  const bank = ribbonPolygon(lane, hw, 1.5, 0.5, 77.3);
  ctx.save();
  ctx.fillStyle = css(P.grassDeep, 0.5);
  tracePoly(ctx, proj, ribbonPolygon(lane, hw, 2.4, 0.6, 77.3)); ctx.fill();
  ctx.fillStyle = css(P.gravel, 0.9);
  tracePoly(ctx, proj, bank); ctx.fill();
  tracePoly(ctx, proj, bank); ctx.clip();

  const p = new THREE.Vector3(), t = new THREE.Vector3();
  const n = Math.round(lane.length * 12);
  for (let i = 0; i < n; i++) {
    const d = rng.range(0, lane.length);
    lane.pointAt(d, p); lane.tangentAt(d, t);
    const off = rng.range(-1, 1) * (hw + 1.4);
    const x = p.x - t.z * off, z = p.z + t.x * off;
    const cx = proj.px(x), cy = proj.py(z);
    const r = rng.range(0.05, 0.2) * proj.ppu;
    ctx.fillStyle = css(P.rockLow, rng.range(0.15, 0.4));
    ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.5, r * 1.05, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = css(rng.bool(0.5) ? P.pebbleLight : P.sand, rng.range(0.35, 0.8));
    ctx.beginPath(); ctx.ellipse(cx, cy, r, r * 0.7, rng.range(0, 3), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  paintEdgeTufts(ctx, proj, ribbonPolygon(lane, hw, 2.1, 0.55, 77.3), P, rng, 0.5);
}

/**
 * The scattering of 3–6 px blade marks, tufts and flowers that stops the grass
 * reading as a flat fill (STYLE_BIBLE §3.4).
 */
function paintFoliageMarks(ctx, proj, terrain, P, rng) {
  const dark = [P.grassDeep, P.grassLow, P.tuftDark];
  const lightTufts = [P.grassHi, P.grassKey];
  const flowers = P.flowerColors;

  const N = Math.round(proj.w * proj.d * 1.05);
  for (let i = 0; i < N; i++) {
    const x = rng.range(proj.minX, proj.minX + proj.w);
    const z = rng.range(proj.minZ, proj.minZ + proj.d);
    const h = terrain.sampleGrid(terrain.gH, x, z);
    if (h < WATER_Y + 0.45) continue;
    const slope = terrain.sampleGrid(terrain.gSlope, x, z);
    if (slope > 1.0 && rng.next() > 0.15) continue;
    const laneD = terrain.sampleGrid(terrain.gLane, x, z);
    if (laneD < terrain.lanes[0].width * 0.5 + 0.5) continue;

    const cx = proj.px(x), cy = proj.py(z);
    const roll = rng.next();
    if (roll < 0.62) {
      // short blade marks in a small fan
      const n = rng.int(2, 4);
      const base = rng.range(0, Math.PI * 2);
      ctx.strokeStyle = css(rng.pick(dark), rng.range(0.3, 0.72));
      ctx.lineWidth = rng.range(0.028, 0.055) * proj.ppu;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const a = base + (k - n / 2) * 0.5 + rng.range(-0.2, 0.2);
        const len = rng.range(0.14, 0.34) * proj.ppu;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * len * 0.6, cy - Math.abs(Math.sin(a)) * len);
      }
      ctx.stroke();
    } else if (roll < 0.86) {
      // a small clump
      ctx.fillStyle = css(rng.pick(rng.bool(0.68) ? dark : lightTufts), rng.range(0.25, 0.6));
      const r = rng.range(0.12, 0.32) * proj.ppu;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * rng.range(0.5, 0.85), rng.range(0, Math.PI), 0, Math.PI * 2);
      ctx.fill();
    } else {
      // flower speck cluster
      const c = rng.pick(flowers);
      const n = rng.int(2, 5);
      for (let k = 0; k < n; k++) {
        const px2 = cx + rng.range(-0.4, 0.4) * proj.ppu;
        const py2 = cy + rng.range(-0.35, 0.35) * proj.ppu;
        const r = rng.range(0.035, 0.075) * proj.ppu;
        ctx.fillStyle = css(P.grassDeep, 0.5);
        ctx.beginPath(); ctx.arc(px2, py2 + r * 0.9, r * 1.05, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = css(c, rng.range(0.75, 1));
        ctx.beginPath(); ctx.arc(px2, py2, r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
}

// =================================================================== water
export function paintWater(terrain, def, rng) {
  const P = def.paint;
  const region = def.waterRegion;
  const proj = new Projector(region, def.waterTexWidth ?? 1024);
  const canvas = makeCanvas(proj.W, proj.H);
  const ctx = canvas.getContext('2d', { alpha: false });

  const SHALLOW = rgb(P.waterShallow), MID = rgb(P.waterMid);
  const DEEP = rgb(P.waterDeep), ABYSS = rgb(P.waterAbyss);
  const FOAM = rgb(P.waterFoam);
  const RIVER_RIM = rgb(P.riverShallow);
  const RIVER_MID = rgb(P.riverMid ?? P.waterMid);

  const img = ctx.createImageData(proj.W, proj.H);
  const data = img.data;
  const out = [0, 0, 0], tmp = [0, 0, 0];
  const invPpu = 1 / proj.ppu;

  const RAMP = [
    [0.00, SHALLOW],
    [0.12, SHALLOW],
    [0.30, MID],
    [0.58, DEEP],
    [1.00, ABYSS],
  ];

  const S = makeSampler(terrain);
  for (let j = 0; j < proj.H; j++) {
    const z = proj.minZ + (j + 0.5) * invPpu;
    for (let i = 0; i < proj.W; i++) {
      const x = proj.minX + (i + 0.5) * invPpu;
      S.at(x, z);
      const bed = S.get(terrain.gH);
      const rd = S.get(terrain.gRiver);
      const depth = WATER_Y - bed;

      const dn = clamp01(depth / 6.5);
      ramp(RAMP, dn, out);

      /**
       * The river, as a TWO-STOP DEPTH RAMP.
       *
       * Round 1 tinted the whole channel with one colour and it came out a flat
       * S62.6 / V90.6 sheet with faint horizontal ripples — no shallow-rim /
       * deep-centre split, no shoreline foam, no sparkle. Bible §2.1 gives two
       * river values for a reason (#6ED4C7 shallow, #3AAF9F mid). At V90.6 the
       * water was also competing with the path (V96.9) to be the brightest
       * surface in the frame, which directly weakens the read §2.2 says the
       * path must have. `riverMid` down the channel centre drops the median.
       */
      if (rd < terrain.riverHalf + 3) {
        const rt = 1 - smoothstep(clamp01((rd - terrain.riverHalf) / 2.4));
        // 0 at the bank, 1 in the middle of the channel
        const centre = 1 - clamp01(rd / Math.max(0.3, terrain.riverHalf));
        mix(RIVER_RIM, RIVER_MID, smoothstep(centre), tmp);
        mix(out, tmp, rt * 0.9, out);
        // A crisp cream lip where the water meets the bank, ~7 px wide. The
        // depth-driven foam below only fires where the bed rises through the
        // waterline; a carved channel has vertical-ish sides, so the river had
        // no shoreline at all until this.
        const wob2 = (valueNoise(x * 1.3 - 2.7, z * 1.3 + 6.1) - 0.5) * 0.34;
        const lipT = clamp01(1 - Math.abs(rd - terrain.riverHalf * 0.97 + wob2) / 0.32)
                   * clamp01(depth / 0.1);
        if (lipT > 0) mix(out, FOAM, Math.pow(lipT, 0.7) * 0.82, out);
      }

      // shoreline foam with a noise-scalloped edge
      const edge = valueNoise(x * 0.85 + 12.5, z * 0.85 - 7.2) * 0.62
                 + valueNoise(x * 2.1 - 4.3, z * 2.1 + 8.8) * 0.38;
      const wob = (edge - 0.5) * 0.55;
      const foamT = clamp01(1 - (depth + wob) / 0.62) * clamp01(depth / 0.04);
      if (foamT > 0) mix(out, FOAM, Math.pow(foamT, 0.8) * 0.92, out);
      const foam2 = clamp01(1 - (depth + wob * 1.6 - 0.55) / 0.85) * clamp01(depth / 0.5);
      if (foam2 > 0) mix(out, FOAM, foam2 * 0.28, out);

      // banded caustic lightening in the shallows
      const caus = 1 - Math.abs(valueNoise(x * 0.5 - 3.1, z * 0.62 + 9.4) * 2 - 1);
      mix(out, FOAM, clamp01(1 - dn * 3.4) * caus * caus * 0.22, out);

      // gravel showing through very shallow water
      if (depth < 1.4 && depth > 0) {
        const grit = valueNoise(x * 1.9 + 5, z * 1.9 - 3);
        const vis = clamp01(1 - depth / 1.4);
        tmp[0] = 214; tmp[1] = 196; tmp[2] = 150;
        mix(out, tmp, vis * clamp01(grit - 0.45) * 0.55, out);
      }

      // Push the far field dark so the eye slides off the map edge — but only
      // where the water is genuinely deep. A river leaving the frame is still a
      // bright teal river; abyssing it turned the exit into a black hole.
      const fx = Math.abs(x - (proj.minX + proj.w * 0.5)) / (proj.w * 0.5);
      const fz = Math.abs(z - (proj.minZ + proj.d * 0.5)) / (proj.d * 0.5);
      const fade = clamp01((Math.max(fx, fz) - 0.55) / 0.45);
      mix(out, ABYSS, fade * 0.72 * clamp01((depth - 1.6) / 2.6), out);

      const k = (j * proj.W + i) * 4;
      data[k] = out[0]; data[k + 1] = out[1]; data[k + 2] = out[2]; data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // painted wave crests in the open sea
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 900; i++) {
    const x = rng.range(proj.minX, proj.minX + proj.w);
    const z = rng.range(proj.minZ, proj.minZ + proj.d);
    const depth = WATER_Y - terrain.groundAt(x, z);
    if (depth < 0.5) continue;
    const cx = proj.px(x), cy = proj.py(z);
    const len = rng.range(0.5, 2.1) * proj.ppu;
    const a = rng.range(0.4, 0.9);
    ctx.strokeStyle = css(P.waterFoam, clamp01(0.05 + 0.16 * rng.next()) * clamp01(2.4 / depth));
    ctx.lineWidth = rng.range(0.05, 0.13) * proj.ppu;
    ctx.beginPath();
    ctx.moveTo(cx - len * 0.5, cy);
    ctx.quadraticCurveTo(cx, cy - rng.range(0.06, 0.2) * proj.ppu * (rng.bool() ? 1 : -1), cx + len * 0.5, cy);
    ctx.stroke();
    void a;
  }
  ctx.restore();

  // Specular sparkles down the river. §2.2 reserves pure white for "specular
  // sparkles and VFX cores" and this is the only place in the biome that earns
  // it: a handful of small pooled bright ellipses, denser near the banks where
  // the surface breaks.
  if (terrain.river) {
    ctx.save();
    const lane = terrain.river;
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    const n = Math.round(lane.length * 3.6);
    for (let i = 0; i < n; i++) {
      const d = rng.range(0, lane.length);
      lane.pointAt(d, p); lane.tangentAt(d, t);
      const off = rng.range(-1, 1) * terrain.riverHalf * 0.92;
      const x = p.x - t.z * off, z = p.z + t.x * off;
      if (WATER_Y - terrain.groundAt(x, z) < 0.25) continue;
      const cx = proj.px(x), cy = proj.py(z);
      const r = rng.range(0.10, 0.34) * proj.ppu;
      ctx.fillStyle = css(P.riverSparkle ?? P.waterFoam, rng.range(0.3, 0.7));
      ctx.beginPath(); ctx.ellipse(cx, cy, r, r * rng.range(0.24, 0.42), rng.range(-0.35, 0.35), 0, Math.PI * 2);
      ctx.fill();
      if (rng.next() < 0.4) {
        ctx.fillStyle = css(P.waterFoam, rng.range(0.5, 0.95));
        ctx.beginPath();
        ctx.ellipse(cx, cy, r * 0.5, r * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  return { canvas, texture: toTexture(canvas, 4), projector: proj };
}

/** Small tiling sheet of foam squiggles used for the animated water overlay. */
export function paintWaveSheet(def, rng, size = 256) {
  const P = def.paint;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.lineCap = 'round';

  const draw = (fn) => {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.save(); ctx.translate(ox * size, oy * size); fn(); ctx.restore();
      }
    }
  };

  for (let i = 0; i < 44; i++) {
    const x = rng.range(0, size), y = rng.range(0, size);
    const len = rng.range(size * 0.06, size * 0.2);
    const amp = rng.range(2, 6);
    const alpha = rng.range(0.1, 0.34);
    const lw = rng.range(1.4, 3.4);
    draw(() => {
      ctx.strokeStyle = css(P.waterFoam, alpha);
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x - len * 0.5, y);
      ctx.bezierCurveTo(x - len * 0.2, y - amp, x + len * 0.2, y + amp, x + len * 0.5, y);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 90; i++) {
    const x = rng.range(0, size), y = rng.range(0, size);
    const r = rng.range(0.7, 2.1);
    const alpha = rng.range(0.08, 0.3);
    draw(() => {
      ctx.fillStyle = css(P.waterFoam, alpha);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    });
  }

  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export { Projector };
