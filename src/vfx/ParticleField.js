import * as THREE from 'three';
import { clamp01 } from '../core/MathUtils.js';
import { SHAPE, SHAPE_GLSL } from './shapes.js';
import { ADDITIVE_EXPOSURE } from './ramps.js';

/**
 * The particle store and its two draw calls.
 *
 * DESIGN NOTES THAT MATTER
 *
 * 1. TWO BATCHES, NOT TWENTY. Every particle in the game lands in one of two
 *    THREE.Points objects — additive (genuine emission: cores, sparks, magic)
 *    and normal (everything with mass: smoke, dust, debris, fireball bodies).
 *    A KR frame can have four explosions, twelve status auras and thirty
 *    trail puffs live at once; per-effect meshes would eat the whole 350-call
 *    budget on VFX alone.
 *
 * 2. THE SIZE UNIFORM IS ORTHOGRAPHIC. The stock three point-size trick
 *    (`size * scale / -mvPosition.z`) is a PERSPECTIVE divide. Under our fixed
 *    orthographic camera it makes a particle shrink as it moves away from the
 *    camera even though nothing else in the frame does — the exact "diorama"
 *    tell §1.1 warns about. Here point size is `worldSize * pixelsPerUnit`,
 *    which is depth-independent and matches how every other object scales.
 *
 * 3. POP-IN IS AUTHORED, NOT SIMULATED. §7: effects "pop in fast (2-4 frames)".
 *    Each particle has a `pop` window during which it scales up with a slight
 *    overshoot, then a long decay. That 3-frame snap is most of the reason KR
 *    effects feel punchy rather than soft.
 *
 * 4. NO TEXTURES. Every shape is an SDF (see shapes.js), so there is no atlas
 *    to load, no async wait, no mip aliasing, and the ink line stays exactly
 *    one pixel wide at every size. It is also trivially deterministic.
 */

const MAX_POINT_PX = 900;

/** Shapes that represent MATTER rather than light — see `spawn()`'s hold rule. */
const MASS_SHAPES = new Uint8Array(24);
for (const s of [SHAPE.BLOB, SHAPE.PUFF, SHAPE.CHIP, SHAPE.FLAME, SHAPE.DROP,
  SHAPE.SHARD, SHAPE.COIN, SHAPE.CRESC, SHAPE.ROUND]) MASS_SHAPES[s] = 1;

export class ParticleField {
  /**
   * @param {number} max hard particle cap; the store is fully preallocated
   * @param {import('./ramps.js').RampTable} ramps
   */
  constructor(max, ramps) {
    this.max = max;
    this.ramps = ramps;
    this.n = 0;

    const N = max;
    this.px = new Float32Array(N); this.py = new Float32Array(N); this.pz = new Float32Array(N);
    this.vx = new Float32Array(N); this.vy = new Float32Array(N); this.vz = new Float32Array(N);
    this.life = new Float32Array(N); this.maxLife = new Float32Array(N);
    this.s0 = new Float32Array(N); this.s1 = new Float32Array(N); this.pop = new Float32Array(N);
    this.drag = new Float32Array(N); this.grav = new Float32Array(N);
    this.spin = new Float32Array(N); this.rot = new Float32Array(N);
    this.a0 = new Float32Array(N); this.a1 = new Float32Array(N);
    this.ramp = new Uint8Array(N); this.rt0 = new Float32Array(N); this.rt1 = new Float32Array(N);
    this.gain = new Float32Array(N);
    this.shape = new Uint8Array(N); this.ink = new Float32Array(N);
    this.add = new Uint8Array(N);
    this.floorY = new Float32Array(N);   // -Infinity = no collision
    this.bounce = new Float32Array(N);
    // Fraction of life held at full alpha before the fade begins. §7 wants
    // OPAQUE smoke; a puff that starts fading on frame one is a puff you can
    // see the terrain through, which is the single loudest tell that a particle
    // system is a particle system rather than a drawing.
    this.hold = new Float32Array(N);

    this._rgb = new Float32Array(3);
    /** §4.2 silhouette test: render every particle as a pure black blob. */
    this.blackout = false;

    this._arrays = [
      this.px, this.py, this.pz, this.vx, this.vy, this.vz,
      this.life, this.maxLife, this.s0, this.s1, this.pop,
      this.drag, this.grav, this.spin, this.rot, this.a0, this.a1,
      this.ramp, this.rt0, this.rt1, this.gain, this.shape, this.ink, this.add,
      this.floorY, this.bounce, this.hold,
    ];
  }

  init(game) {
    this.game = game;
    this.batchAdd = makeBatch(this.max, THREE.AdditiveBlending, 22);
    this.batchNorm = makeBatch(this.max, THREE.NormalBlending, 20);
    this.batchNorm.mat.uniforms.uMaxRGB.value = 1.18;
    // Layer 1 keeps VFX out of the G-buffer entirely (see render/GBuffer.js):
    // particles are not surfaces and must never stamp normals or an ink mask.
    for (const b of [this.batchAdd, this.batchNorm]) {
      b.points.layers.set(1);
      game.scene.add(b.points);
    }
  }

  clear() { this.n = 0; }

  /**
   * Spawn ONE particle. Returns false when the store is full (drop, never grow —
   * a frame that allocates during a mortar barrage is a frame that hitches).
   *
   * @param {object} o
   * @param {number} o.x @param {number} o.y @param {number} o.z
   * @param {number} [o.vx] @param {number} [o.vy] @param {number} [o.vz]
   * @param {number} [o.life]      seconds
   * @param {number} [o.size]      world units, sprite square edge
   * @param {number} [o.endSize]
   * @param {number} [o.pop]       scale-in window in seconds (default ~3 frames)
   * @param {string|number} [o.ramp] colour ramp name or id
   * @param {number} [o.rt0]       ramp position at birth
   * @param {number} [o.rt1]       ramp position at death
   * @param {number} [o.gain]      colour multiplier; >1.25 blooms
   * @param {number} [o.alpha] @param {number} [o.endAlpha]
   * @param {number} [o.shape]     SHAPE.*
   * @param {number} [o.ink]       0..1 dark rim strength (normal blending only)
   * @param {boolean}[o.additive]
   * @param {number} [o.drag] @param {number} [o.gravity]
   * @param {number} [o.rot] @param {number} [o.spin]
   * @param {number} [o.floorY]    world Y the particle settles/bounces on
   * @param {number} [o.bounce]    0 = settle flat, 0.4 = lively chip
   */
  spawn(o) {
    if (this.n >= this.max) return false;
    const i = this.n++;
    this.px[i] = o.x; this.py[i] = o.y; this.pz[i] = o.z;
    this.vx[i] = o.vx ?? 0; this.vy[i] = o.vy ?? 0; this.vz[i] = o.vz ?? 0;
    const life = o.life ?? 0.5;
    this.life[i] = this.maxLife[i] = life;
    this.s0[i] = o.size ?? 0.5;
    this.s1[i] = o.endSize ?? (o.size ?? 0.5) * 0.35;
    this.pop[i] = Math.min(o.pop ?? 0.05, life * 0.5);
    this.drag[i] = o.drag ?? 2.2;
    this.grav[i] = o.gravity ?? 0;
    this.rot[i] = o.rot ?? 0;
    this.spin[i] = o.spin ?? 0;
    this.a0[i] = o.alpha ?? 1; this.a1[i] = o.endAlpha ?? 0;
    this.ramp[i] = this.ramps.id(o.ramp ?? 'fire');
    this.rt0[i] = o.rt0 ?? 0; this.rt1[i] = o.rt1 ?? 1;
    this.gain[i] = o.gain ?? 1;
    this.shape[i] = o.shape ?? SHAPE.SOFT;
    this.ink[i] = o.ink ?? 0;
    this.add[i] = o.additive ? 1 : 0;
    this.floorY[i] = o.floorY ?? -1e9;
    this.bounce[i] = o.bounce ?? 0;
    // DEFAULT OPACITY HOLD for anything with mass.
    //
    // §3 finding: round 1's smoke, dust and debris all faded quadratically from
    // frame one, so you could read the terrain through an explosion and the
    // countable-lobe silhouette was lost. §7 says smoke is "round, OPAQUE
    // puffs", so the mass shapes — blob, puff, flame, chip, drop, shard, round
    // — hold their authored alpha for the first 45% of life unless a caller
    // deliberately asks otherwise. Additive particles are exempt: an additive
    // core that refuses to fade is a smear.
    const sh = this.shape[i];
    this.hold[i] = o.hold ?? (this.add[i] || !MASS_SHAPES[sh] ? 0 : 0.45);
    return true;
  }

  fixedUpdate(dt) {
    const { px, py, pz, vx, vy, vz, life, drag, grav, spin, rot, floorY, bounce } = this;
    for (let i = this.n - 1; i >= 0; i--) {
      life[i] -= dt;
      if (life[i] <= 0) { this._swapRemove(i); continue; }
      const d = 1 - drag[i] * dt;
      const k = d < 0 ? 0 : d;
      vx[i] *= k; vz[i] *= k;
      vy[i] = vy[i] * k + grav[i] * dt;
      px[i] += vx[i] * dt;
      py[i] += vy[i] * dt;
      pz[i] += vz[i] * dt;
      rot[i] += spin[i] * dt;
      // Debris that lands should stay landed — a chip that sinks through the
      // ground reads as a bug even at 40 px.
      if (py[i] < floorY[i]) {
        py[i] = floorY[i];
        if (bounce[i] > 0 && vy[i] < -0.6) {
          vy[i] = -vy[i] * bounce[i];
          vx[i] *= 0.55; vz[i] *= 0.55; spin[i] *= 0.5;
        } else {
          vy[i] = 0; vx[i] *= 0.75; vz[i] *= 0.75; spin[i] *= 0.82;
        }
      }
    }
  }

  _swapRemove(i) {
    const last = --this.n;
    if (i === last) return;
    const a = this._arrays;
    for (let k = 0; k < a.length; k++) a[k][i] = a[k][last];
  }

  /** Presentation only: evaluate the ramps and pack the two vertex batches. */
  render() {
    const A = this.batchAdd, B = this.batchNorm;
    const rgb = this._rgb;
    let na = 0, nb = 0;

    for (let i = 0; i < this.n; i++) {
      const ml = this.maxLife[i];
      const age = ml - this.life[i];
      const t = clamp01(age / ml);

      // Scale: overshoot pop-in, then a slow decay to endSize.
      let size;
      const pop = this.pop[i];
      if (age < pop) {
        const k = age / pop;
        // easeOutBack — the 2-4 frame snap that gives KR effects their punch.
        const b = 1.9;
        size = this.s0[i] * (1 + (b + 1) * Math.pow(k - 1, 3) + b * Math.pow(k - 1, 2));
      } else {
        const k = (age - pop) / Math.max(1e-4, ml - pop);
        size = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      }
      if (size <= 0.0005) continue;

      // HOLD-THEN-FADE. Inside the hold window the particle is at full authored
      // alpha; only after it does the (still quadratic, so late-weighted) fade
      // begin. Smoke and fireball bodies run hold ~0.6, which is what makes a
      // captured frame show six countable opaque lobes instead of one wash.
      const hold = this.hold[i];
      const ft = hold > 0 ? Math.max(0, (t - hold) / (1 - hold)) : t;
      let alpha = this.a0[i] + (this.a1[i] - this.a0[i]) * ft * ft;
      if (age < pop * 0.75) alpha *= age / (pop * 0.75);
      if (alpha <= 0.004) continue;

      const add = this.add[i];
      if (this.blackout) { rgb[0] = 0; rgb[1] = 0; rgb[2] = 0; alpha = add ? 0 : 1; }
      else this.ramps.evalTo(this.ramp[i], this.rt0[i] + (this.rt1[i] - this.rt0[i]) * t,
        add ? this.gain[i] * ADDITIVE_EXPOSURE : this.gain[i], rgb);
      if (alpha <= 0.004) continue;

      const b = add ? A : B;
      const j = add ? na++ : nb++;
      const j3 = j * 3;
      b.pos[j3] = this.px[i]; b.pos[j3 + 1] = this.py[i]; b.pos[j3 + 2] = this.pz[i];
      b.col[j3] = rgb[0]; b.col[j3 + 1] = rgb[1]; b.col[j3 + 2] = rgb[2];
      b.size[j] = size;
      b.alpha[j] = alpha;
      b.rot[j] = this.rot[i];
      b.shape[j] = this.shape[i];
      b.ink[j] = this.blackout ? 0 : this.ink[i];
    }

    finishBatch(A, na);
    finishBatch(B, nb);
  }

  /** Screen pixels per world unit under the orthographic camera. */
  setPixelScale(px) {
    this.batchAdd.mat.uniforms.uPixPerUnit.value = px;
    this.batchNorm.mat.uniforms.uPixPerUnit.value = px;
  }

  dispose() {
    for (const b of [this.batchAdd, this.batchNorm]) {
      b.points.parent?.remove(b.points);
      b.geo.dispose();
      b.mat.dispose();
    }
  }
}

// ---------------------------------------------------------------- batching

function makeBatch(N, blending, renderOrder) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const colr = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const alpha = new Float32Array(N);
  const rot = new Float32Array(N);
  const shape = new Float32Array(N);
  const ink = new Float32Array(N);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colr, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aRot', new THREE.BufferAttribute(rot, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aShape', new THREE.BufferAttribute(shape, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aInk', new THREE.BufferAttribute(ink, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending,
    toneMapped: false,
    uniforms: { uPixPerUnit: { value: 23.5 }, uInkPx: { value: 2.6 }, uMaxRGB: { value: 8.0 } },
    vertexShader: /* glsl */`
      attribute vec3 aColor;
      attribute float aSize, aAlpha, aRot, aShape, aInk;
      varying vec3 vCol;
      varying float vAlpha, vRot, vShape, vInk, vPx;
      uniform float uPixPerUnit;
      void main() {
        vCol = aColor; vAlpha = aAlpha; vRot = aRot; vShape = aShape; vInk = aInk;
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        gl_PointSize = min( aSize * uPixPerUnit, ${MAX_POINT_PX.toFixed(1)} );
        vPx = gl_PointSize;                  // so the ink stroke can be sized in pixels
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol;
      varying float vAlpha, vRot, vShape, vInk, vPx;
      uniform float uInkPx, uMaxRGB;
      ${SHAPE_GLSL}
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        uv.y = -uv.y;                        // screen +Y up, so key light reads top-left
        float s = sin( vRot ), c = cos( vRot );
        uv = mat2( c, -s, s, c ) * uv;

        float r = length( uv );
        float ang = atan( uv.y, uv.x );
        int sh = int( vShape + 0.5 );

        float alpha;
        vec3 rgb = vCol;

        if ( sh == 0 ) {                     // SOFT — additive glow only
          float a = smoothstep( 0.50, 0.04, r );
          alpha = a * a;
          rgb *= 1.0 + max( 0.0, 1.0 - r * 2.6 ) * 0.32;
        } else if ( sh == 14 ) {
          // CORE. §6 finding: an additive core must have a SHAPE. This is a
          // hard disc with a ~1.5 px falloff and one inner step, so it reads as
          // a white-hot blob rather than as a low-contrast lens flare that
          // erases the actors beneath it.
          float w = 1.5 / max( vPx, 4.0 );
          alpha = 1.0 - smoothstep( 0.40 - w, 0.40 + w, r );
          rgb *= 1.0 + ( 1.0 - smoothstep( 0.14, 0.30, r ) ) * 0.55;
        } else if ( sh == 7 ) {              // MOTE
          float core = 1.0 - smoothstep( 0.09, 0.15, r );
          float halo = smoothstep( 0.44, 0.09, r );
          alpha = max( core, halo * 0.42 );
          rgb *= 1.0 + core * 0.35;
        } else if ( sh == 11 ) {             // WISP
          vec2 q = vec2( uv.x * 2.15, uv.y * 0.82 );
          float rr = length( q );
          float a = smoothstep( 0.50, 0.02, rr );
          alpha = a * a;
          rgb *= 1.0 + max( 0.0, 1.0 - rr * 2.4 ) * 0.42;
        } else {
          float d;
          if ( sh == 1 )      d = r - krLobe( ang, 0.405, 0.036, 3.0, 0.020, 5.0, 0.0 );
          else if ( sh == 2 ) d = r - krLobe( ang, 0.395, 0.040, 3.0, 0.024, 5.0, 1.7 );
          else if ( sh == 3 ) d = krSeg( uv, vec2( -0.44, 0.0 ), vec2( 0.44, 0.0 ), 0.052 );
          else if ( sh == 4 ) d = r - ( 0.080 + 0.400 * pow( abs( cos( 2.0 * ang ) ), 3.5 ) );
          else if ( sh == 5 ) d = abs( r - 0.400 ) - 0.055;
          else if ( sh == 6 ) { vec2 q = abs( uv );
                                d = max( q.x * 1.22 + q.y * 0.70, q.y * 1.30 ) - 0.20; }
          else if ( sh == 8 ) { float ty = clamp( ( uv.y + 0.45 ) / 0.90, 0.0, 1.0 );
                                d = max( abs( uv.x ) - 0.275 * krTeardrop( ty ),
                                         max( -uv.y - 0.46, uv.y - 0.46 ) ); }
          else if ( sh == 9 ) { float ty = clamp( ( 0.45 - uv.y ) / 0.90, 0.0, 1.0 );
                                d = max( abs( uv.x ) - 0.235 * krTeardrop( ty ),
                                         max( uv.y - 0.46, -uv.y - 0.46 ) ); }
          else if ( sh == 10 ) d = abs( uv.x ) * 1.80 + abs( uv.y ) * 0.92 - 0.31;
          else if ( sh == 12 ) d = r - 0.42;
          else if ( sh == 13 ) d = krSeg( uv, vec2( -0.36, 0.0 ), vec2( 0.36, 0.0 ), 0.135 );
          else if ( sh == 15 ) {
            // CRESC — the #FFD23F fire lick. A disc minus a disc offset toward
            // the KEY (upper-left), so the lit crescent sits on the LOWER-LEFT
            // shadow side of the puff it is tucked against, exactly as in kr-04.
            d = max( r - 0.44, -( length( uv - vec2( 0.20, 0.24 ) ) - 0.40 ) );
          }
          else if ( sh == 16 ) d = r - 0.42;          // ROUND — plain circle
          else                 d = r - 0.40;

          float aa = max( fwidth( d ), 1e-4 );
          alpha = 1.0 - smoothstep( -aa, aa, d );

          // §3.3 THE INK LINE, measured in SCREEN PIXELS.
          //
          // Round 1 used a fixed UV band, so the stroke scaled with the sprite:
          // huge on an explosion lobe, invisible on a debris chip. The bible
          // says 2-4 px at 1920x1080 regardless of what is being drawn, so the
          // band width is uInkPx divided by this sprite's own point size. The
          // line is a dark SATURATED version of the local colour (x0.12 lands
          // on #3A2A1E for smoke and #5A2008 for fire) and never black, and it
          // is ~1.6x thicker on the shadow side per §3.3's "not uniform".
          float shadowSide = 0.55 + 0.45 * clamp( dot( normalize( uv + 1e-5 ), vec2( 0.62, -0.78 ) ), 0.0, 1.0 );
          float wUV = ( uInkPx / max( vPx, 6.0 ) ) * ( 0.70 + 0.72 * shadowSide );
          float rim = smoothstep( -wUV - aa, -wUV + aa, d );
          vec3 inkc = vCol * 0.12;
          rgb = mix( rgb, inkc, clamp( rim * vInk, 0.0, 1.0 ) );

          // §3.1 warm key from the upper-left, painted as a crescent not a
          // gradient — one step, so the blob stays graphic.
          float hi = smoothstep( 0.20, 0.85, dot( normalize( uv + 1e-5 ), vec2( -0.62, 0.78 ) ) * ( 1.0 - r * 1.3 ) * 3.2 );
          rgb *= 1.0 + hi * 0.26 * ( 1.0 - rim ) * vInk;

          if ( sh == 12 ) {                  // coin: inset ring + a specular pip
            float ring = 1.0 - smoothstep( 0.020, 0.048, abs( r - 0.27 ) );
            rgb = mix( rgb, inkc, ring * 0.75 );
            rgb += vec3( 0.45 ) * ( 1.0 - smoothstep( 0.03, 0.075, length( uv - vec2( -0.13, 0.14 ) ) ) );
          }
        }

        // §3.5: "no bloom on terrain — bloom only on VFX CORES." PostStack
        // high-passes at 1.25 on max channel, and a #FFD23F fireball lobe is
        // already linear 1.0 before the key-light crescent multiplies it, so a
        // normal-blended blob was crossing the threshold and bathing its whole
        // neighbourhood in a yellow halo. The normal batch is clamped just under
        // the threshold; the additive batch is left free, because that IS the
        // core and it is the only thing allowed to bloom.
        rgb = min( rgb, vec3( uMaxRGB ) );
        gl_FragColor = vec4( rgb, alpha * vAlpha );
        if ( gl_FragColor.a < 0.004 ) discard;
      }`,
  });
  mat.allowOverride = false;

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = renderOrder;
  points.name = 'vfx-particles';
  return { points, geo, mat, pos, col: colr, size, alpha, rot, shape, ink };
}

function finishBatch(b, n) {
  b.geo.setDrawRange(0, n);
  if (n === 0) return;
  const at = b.geo.attributes;
  at.position.needsUpdate = true; at.aColor.needsUpdate = true;
  at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true;
  at.aRot.needsUpdate = true; at.aShape.needsUpdate = true; at.aInk.needsUpdate = true;
}
