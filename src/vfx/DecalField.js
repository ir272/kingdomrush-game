import * as THREE from 'three';
import { ADDITIVE_EXPOSURE } from './ramps.js';

/**
 * Ground-plane decals: scorch marks, shock rings, AoE telegraphs, poison
 * puddles, summoning runes, splats.
 *
 * §7 flags these as the thing people miss: "Ground-plane rings: HEAVILY USED and
 * easy to miss — range indicators, AoE telegraphs, buff auras, summoning
 * circles. All drawn as ellipses at the 0.80 ground squash with a bright rim
 * and a soft interior."
 *
 * We get the 0.80 squash for free: these are real quads lying in the XZ plane,
 * and the camera is a measured 53 degrees, so `sin(53) = 0.80` falls out of the
 * projection. No fudge factor, and they stay correct if the pitch is ever
 * retuned.
 *
 * Two InstancedMeshes (additive rings/runes, normal scorch/puddles) = two draw
 * calls for every decal on the field.
 */

export const DECAL = {
  SCORCH: 0,      // burnt blotch with radial cracks — persists after artillery
  RING: 1,        // expanding shock ring
  TELEGRAPH: 2,   // AoE marker: dashed outer ring + inner tick ring + faint fill
  POOL: 3,        // bubbling puddle (poison / acid)
  RUNE: 4,        // summoning circle
  SPLAT: 5,       // blood / ichor splat
  GLOW: 6,        // soft radial light pool (fire, holy)
  CRATER: 7,      // scorch + a bright hot inner ring, for the first moment
  AOE: 8,         // HARD area-of-effect telegraph: solid fill + a bright rim
  FROST: 9,       // frost crust — the contact-shadow treatment on a chilled unit
};

const MAX = 128;

export class DecalField {
  constructor(ramps) {
    this.ramps = ramps;
    this.n = 0;
    this.cx = new Float32Array(MAX); this.cy = new Float32Array(MAX); this.cz = new Float32Array(MAX);
    this.r0 = new Float32Array(MAX); this.r1 = new Float32Array(MAX);
    this.rot = new Float32Array(MAX); this.spin = new Float32Array(MAX);
    this.life = new Float32Array(MAX); this.maxLife = new Float32Array(MAX);
    this.ramp = new Uint8Array(MAX); this.rt0 = new Float32Array(MAX); this.rt1 = new Float32Array(MAX);
    this.gain = new Float32Array(MAX);
    this.a0 = new Float32Array(MAX); this.a1 = new Float32Array(MAX);
    this.shape = new Uint8Array(MAX);
    this.hold = new Float32Array(MAX);   // fraction of life spent at full alpha
    this.additive = new Uint8Array(MAX);
    this._arrays = [this.cx, this.cy, this.cz, this.r0, this.r1, this.rot, this.spin,
      this.life, this.maxLife, this.ramp, this.rt0, this.rt1, this.gain,
      this.a0, this.a1, this.shape, this.hold, this.additive];
    this._rgb = new Float32Array(3);
  }

  init(game) {
    this.game = game;
    this.add = makeDecalBatch(THREE.AdditiveBlending, 8);
    this.norm = makeDecalBatch(THREE.NormalBlending, 7);
    for (const b of [this.add, this.norm]) {
      b.mesh.layers.set(1);
      game.scene.add(b.mesh);
    }
  }

  clear() { this.n = 0; }

  /**
   * @param {object} o { x,y,z, radius, endRadius, life, shape, ramp, rt0, rt1,
   *                     gain, alpha, endAlpha, rot, spin, hold, additive }
   */
  spawn(o) {
    if (this.n >= MAX) {
      // Evict the oldest rather than dropping the newest: a fresh detonation
      // matters more than a fading scorch.
      let worst = 0, worstT = -1;
      for (let i = 0; i < this.n; i++) {
        const t = 1 - this.life[i] / this.maxLife[i];
        if (t > worstT) { worstT = t; worst = i; }
      }
      this._swapRemove(worst);
    }
    const i = this.n++;
    this.cx[i] = o.x; this.cy[i] = o.y; this.cz[i] = o.z;
    this.r0[i] = o.radius ?? 1; this.r1[i] = o.endRadius ?? o.radius ?? 1;
    this.rot[i] = o.rot ?? 0; this.spin[i] = o.spin ?? 0;
    this.life[i] = this.maxLife[i] = o.life ?? 1;
    this.ramp[i] = this.ramps.id(o.ramp ?? 'fire');
    this.rt0[i] = o.rt0 ?? 0; this.rt1[i] = o.rt1 ?? 1;
    this.gain[i] = o.gain ?? 1;
    this.a0[i] = o.alpha ?? 1; this.a1[i] = o.endAlpha ?? 0;
    this.shape[i] = o.shape ?? DECAL.SCORCH;
    this.hold[i] = o.hold ?? 0;
    this.additive[i] = o.additive ? 1 : 0;
    return i;
  }

  fixedUpdate(dt) {
    for (let i = this.n - 1; i >= 0; i--) {
      this.life[i] -= dt;
      this.rot[i] += this.spin[i] * dt;
      if (this.life[i] <= 0) this._swapRemove(i);
    }
  }

  _swapRemove(i) {
    const last = --this.n;
    if (i === last) return;
    for (const a of this._arrays) a[i] = a[last];
  }

  render() {
    const A = this.add, B = this.norm;
    let na = 0, nb = 0;
    const rgb = this._rgb;
    for (let i = 0; i < this.n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      let alpha;
      if (t < this.hold[i]) alpha = this.a0[i];
      else {
        const k = (t - this.hold[i]) / Math.max(1e-4, 1 - this.hold[i]);
        alpha = this.a0[i] + (this.a1[i] - this.a0[i]) * k;
      }
      // Fast fade-in over the first ~2 frames so a decal never blinks on.
      alpha *= Math.min(1, t / 0.035 + 0.15);
      if (alpha <= 0.004) continue;
      const rad = this.r0[i] + (this.r1[i] - this.r0[i]) * t;
      const add = this.additive[i];
      this.ramps.evalTo(this.ramp[i], this.rt0[i] + (this.rt1[i] - this.rt0[i]) * t,
        add ? this.gain[i] * ADDITIVE_EXPOSURE : this.gain[i], rgb);

      const b = add ? A : B;
      const j = (add ? na++ : nb++);
      b.center[j * 3] = this.cx[i]; b.center[j * 3 + 1] = this.cy[i]; b.center[j * 3 + 2] = this.cz[i];
      b.color[j * 3] = rgb[0]; b.color[j * 3 + 1] = rgb[1]; b.color[j * 3 + 2] = rgb[2];
      b.params[j * 4] = rad;
      b.params[j * 4 + 1] = this.rot[i];
      b.params[j * 4 + 2] = alpha;
      b.params[j * 4 + 3] = this.shape[i] + t * 0.5;   // shape id + progress in the fraction
    }
    finishDecals(A, na);
    finishDecals(B, nb);
  }

  dispose() {
    for (const b of [this.add, this.norm]) {
      b.mesh.parent?.remove(b.mesh);
      b.mesh.geometry.dispose(); b.mesh.material.dispose();
    }
  }
}

function makeDecalBatch(blending, renderOrder) {
  const geo = new THREE.InstancedBufferGeometry();
  const quad = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
  geo.setAttribute('position', new THREE.BufferAttribute(quad, 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  const center = new Float32Array(MAX * 3);
  const color = new Float32Array(MAX * 3);
  const params = new Float32Array(MAX * 4);
  geo.setAttribute('iCenter', new THREE.InstancedBufferAttribute(center, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iParams', new THREE.InstancedBufferAttribute(params, 4).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true,
    blending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: {},
    vertexShader: /* glsl */`
      attribute vec3 iCenter; attribute vec3 iColor; attribute vec4 iParams;
      varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying float vShape; varying float vProg;
      void main() {
        vUv = position.xy;
        vCol = iColor;
        vAlpha = iParams.z;
        float packed = iParams.w;
        vShape = floor( packed );
        vProg = ( packed - vShape ) * 2.0;
        float c = cos( iParams.y ), s = sin( iParams.y );
        vec2 q = position.xy * ( iParams.x * 2.0 );
        vec3 wp = iCenter + vec3( q.x * c - q.y * s, 0.0, q.x * s + q.y * c );
        gl_Position = projectionMatrix * modelViewMatrix * vec4( wp, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying float vShape; varying float vProg;

      float lobe( float a, float base, float a1, float f1, float a2, float f2, float ph ) {
        return base + a1 * sin( a * f1 + ph ) + a2 * sin( a * f2 - ph * 1.7 );
      }

      void main() {
        vec2 uv = vUv;
        float r = length( uv );
        float ang = atan( uv.y, uv.x );
        int sh = int( vShape + 0.5 );
        float a = 0.0;
        vec3 rgb = vCol;

        if ( sh == 0 || sh == 7 ) {                       // SCORCH / CRATER
          float e = lobe( ang, 0.400, 0.052, 3.0, 0.030, 5.0, 0.9 ) + 0.020 * sin( ang * 9.0 + 2.2 );
          a = 1.0 - smoothstep( e - 0.13, e, r );
          a *= mix( 0.62, 1.0, 1.0 - smoothstep( 0.0, e * 0.9, r ) );
          // Radial cracks: the burnt ground shows the blast lines (kr-04).
          float cr = abs( sin( ang * 5.0 + 0.7 ) );
          a *= 1.0 - ( 1.0 - smoothstep( 0.0, 0.22, cr ) ) * smoothstep( 0.05, 0.36, r ) * 0.45;
          if ( sh == 7 ) {
            float hot = 1.0 - smoothstep( 0.02, 0.09, abs( r - 0.30 * ( 1.0 + vProg ) ) );
            rgb = mix( rgb, vec3( 1.4, 0.72, 0.18 ), hot * ( 1.0 - vProg ) );
            a = max( a, hot * ( 1.0 - vProg ) );
          }
        } else if ( sh == 1 ) {                           // RING (shock wave)
          float w = mix( 0.075, 0.014, vProg );
          a = 1.0 - smoothstep( w * 0.35, w, abs( r - 0.42 ) );
          a += ( 1.0 - smoothstep( 0.0, 0.42, r ) ) * 0.22 * ( 1.0 - vProg );
          rgb *= 1.0 + a * 0.4;
        } else if ( sh == 2 ) {                           // TELEGRAPH
          float ring = 1.0 - smoothstep( 0.014, 0.030, abs( r - 0.455 ) );
          float dash = step( 0.42, fract( ang * 1.9099 + vProg * 0.35 ) );
          float tick = ( 1.0 - smoothstep( 0.014, 0.030, abs( r - 0.355 ) ) ) * dash;
          float fill = ( 1.0 - smoothstep( 0.40, 0.462, r ) ) * 0.14;
          float sweep = ( 1.0 - smoothstep( 0.02, 0.07, abs( r - 0.455 * fract( vProg * 1.6 ) ) ) ) * 0.5;
          a = max( max( ring, tick ), max( fill, sweep ) );
        } else if ( sh == 3 ) {                           // POOL (bubbling)
          float e = lobe( ang, 0.395, 0.060, 3.0, 0.038, 6.0, 2.4 );
          a = 1.0 - smoothstep( e - 0.055, e, r );
          // A few fat bubbles that read at 40 px; no noise field.
          for ( int k = 0; k < 4; k++ ) {
            float fk = float( k );
            vec2 bc = vec2( cos( fk * 2.4 + 0.6 ), sin( fk * 1.7 + 1.2 ) ) * ( 0.13 + 0.06 * fk );
            float br = 0.075 - 0.010 * fk;
            float bd = length( uv - bc ) - br;
            rgb = mix( rgb, rgb * 1.65, ( 1.0 - smoothstep( -0.01, 0.008, bd ) ) * 0.8 );
            rgb = mix( rgb, rgb * 0.45, ( 1.0 - smoothstep( 0.004, 0.014, abs( bd ) ) ) * 0.6 );
          }
        } else if ( sh == 4 ) {                           // RUNE (summoning circle)
          float o1 = 1.0 - smoothstep( 0.011, 0.024, abs( r - 0.465 ) );
          float o2 = 1.0 - smoothstep( 0.008, 0.018, abs( r - 0.430 ) );
          float o3 = 1.0 - smoothstep( 0.010, 0.022, abs( r - 0.300 ) );
          float spokes = step( 0.62, fract( ang * 1.9099 ) )
                       * ( 1.0 - smoothstep( 0.30, 0.43, r ) ) * step( 0.30, r );
          // Inner triangle — reads as "arcane" instantly at thumbnail size.
          float tri = 0.0;
          for ( int k = 0; k < 3; k++ ) {
            float th = float( k ) * 2.0943951 + 1.5707963;
            tri = max( tri, 1.0 - smoothstep( 0.010, 0.022,
                    abs( dot( uv, vec2( cos( th ), sin( th ) ) ) - 0.135 ) )
                    * step( r, 0.30 ) );
          }
          a = max( max( o1, o2 ), max( o3, max( spokes, tri * step( r, 0.30 ) ) ) );
          a *= 0.6 + 0.4 * ( 1.0 - smoothstep( 0.0, 0.5, abs( fract( ang * 0.1592 + vProg ) - 0.5 ) ) );
        } else if ( sh == 5 ) {                           // SPLAT
          float e = lobe( ang, 0.230, 0.055, 3.0, 0.035, 7.0, 0.4 );
          a = 1.0 - smoothstep( e - 0.03, e, r );
          for ( int k = 0; k < 5; k++ ) {
            float fk = float( k );
            vec2 bc = vec2( cos( fk * 1.9 + 0.3 ), sin( fk * 2.6 + 0.9 ) ) * ( 0.27 + 0.05 * fk );
            a = max( a, 1.0 - smoothstep( 0.045 - 0.006 * fk, 0.062 - 0.006 * fk, length( uv - bc ) ) );
          }
        } else if ( sh == 8 ) {
          // AOE — the Rain-of-Fire ground marker.
          //
          // Round 1 used TELEGRAPH here: two hairlines at ~10% alpha, which
          // vanished over the river. kr-02's boss rune is a fully saturated
          // ring you read at a glance, so this is a SOLID disc with a hard
          // 3-4 px rim: the fill carries at ~30% of the instance alpha and the
          // rim runs at full alpha and 2.6x the colour, which survives over
          // both #6ED4C7 water and the #F5D953 path.
          float rim   = 1.0 - smoothstep( 0.008, 0.017, abs( r - 0.452 ) );
          float inner = 1.0 - smoothstep( 0.006, 0.013, abs( r - 0.392 ) );
          float fill  = 1.0 - smoothstep( 0.446, 0.454, r );
          // Radial hazard ticks, so the marker reads as a WARNING not a puddle.
          float tick  = step( 0.55, fract( ang * 2.8648 + vProg * 0.25 ) )
                      * ( 1.0 - smoothstep( 0.330, 0.392, r ) ) * step( 0.300, r );
          float hard  = max( rim, max( inner * 0.75, tick * 0.85 ) );
          a = max( hard, fill * 0.46 );
          rgb = mix( rgb, rgb * 2.6 + vec3( 0.06, 0.02, 0.0 ), hard );
        } else if ( sh == 9 ) {
          // FROST — a spiky crust ring under a chilled unit (§6 "cyan tint").
          float e = 0.330 + 0.070 * abs( sin( ang * 6.0 + 0.4 ) );
          a = 1.0 - smoothstep( e - 0.05, e, r );
          a *= mix( 0.35, 1.0, smoothstep( 0.10, e, r ) );      // hollow centre
          float edge = 1.0 - smoothstep( 0.012, 0.028, abs( r - e ) );
          rgb = mix( rgb, rgb * 1.9 + vec3( 0.05 ), edge );
          a = max( a, edge );
        } else {                                          // GLOW
          float g = smoothstep( 0.50, 0.0, r );
          a = g * g;
        }

        gl_FragColor = vec4( rgb, a * vAlpha );
        if ( gl_FragColor.a < 0.004 ) discard;
      }`,
  });
  mat.allowOverride = false;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.name = 'vfx-decals';
  return { mesh, geo, center, color, params };
}

function finishDecals(b, n) {
  b.geo.instanceCount = n;
  if (n === 0) return;
  b.geo.attributes.iCenter.needsUpdate = true;
  b.geo.attributes.iColor.needsUpdate = true;
  b.geo.attributes.iParams.needsUpdate = true;
}
