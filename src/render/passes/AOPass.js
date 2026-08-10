import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Hemispherical screen-space ambient occlusion, tuned as CONTACT DARKENING.
 *
 * OWNER: rendering agent.
 *
 * Style bible §3.2: "Contact darkening (fake AO) is present and heavy: every
 * tower, rock, hut and tree has a painted dark halo where it meets the ground,
 * tightest and darkest at the contact line, fading over ~15–25 px. This is what
 * glues the flat sprites to the ground plane. In a Three.js build this is the
 * single cheapest, highest-impact effect."
 *
 * So this is not physically-motivated AO. It is deliberately short-range and
 * high-contrast so it reads as a painted halo rather than as global dimming,
 * and it is TINTED (blue-violet) rather than neutral, because §3.2 also says
 * shadow is never a grey multiply.
 *
 * Runs at half resolution — the effect is a soft halo, so the extra sharpness
 * is invisible and the tap count is 4× cheaper. One separable-ish bilateral
 * blur follows to kill the rotation noise.
 *
 * ORTHOGRAPHIC MATH. Under an ortho camera, view-space position reconstruction
 * is exact and trivial: xy is the NDC scaled by the frustum half-extent, and
 * window depth is linear in view depth. No projection-matrix gymnastics, no
 * perspective-divide error at grazing angles.
 *
 * DETERMINISM: the per-pixel rotation is hashed off gl_FragCoord, not a clock
 * or a random texture, so captures are byte-identical run to run.
 */
export class AOPass extends Pass {
  constructor(game, gbuffer) {
    super();
    this.game = game;
    this.gbuffer = gbuffer;
    this.needsSwap = false;   // writes into its own target, not the chain

    this.scale = 0.5;
    const w = Math.max(1, Math.round(game.renderer.width * this.scale));
    const h = Math.max(1, Math.round(game.renderer.height * this.scale));

    const rtOpts = {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
      depthBuffer: false, generateMipmaps: false,
    };
    this.rtAO = new THREE.WebGLRenderTarget(w, h, rtOpts);
    this.rtBlur = new THREE.WebGLRenderTarget(w, h, rtOpts);
    this.rtAO.texture.colorSpace = THREE.NoColorSpace;
    this.rtBlur.texture.colorSpace = THREE.NoColorSpace;

    this.aoMaterial = new THREE.ShaderMaterial(AOShader);
    this.blurMaterial = new THREE.ShaderMaterial(AOBlurShader);
    this.aoMaterial.uniforms.tNormal.value = gbuffer.target.texture;
    this.aoMaterial.uniforms.tDepth.value = gbuffer.target.depthTexture;
    this.blurMaterial.uniforms.tDepth.value = gbuffer.target.depthTexture;

    this._quad = new FullScreenQuad(this.aoMaterial);

    /** Public knobs. */
    // §3.2: the halo fades over 15–25 px at 1920x1080 with a 100–140 px tower,
    // i.e. roughly a fifth of the object's height. In world units at our scale
    // that is ~0.55, not the metre-plus a physically-motivated AO would use.
    this.radius = 0.82;
    this.intensity = 2.15;
    this.bias = 0.03;
  }

  get texture() { return this.rtBlur.texture; }

  setSize(w, h) {
    const pw = Math.max(1, Math.round(w * this.scale));
    const ph = Math.max(1, Math.round(h * this.scale));
    this.rtAO.setSize(pw, ph);
    this.rtBlur.setSize(pw, ph);
    this.aoMaterial.uniforms.uResolution.value.set(pw, ph);
    this.blurMaterial.uniforms.uResolution.value.set(pw, ph);
  }

  render(renderer) {
    const cam = this.game.camera;
    const u = this.aoMaterial.uniforms;

    // Ortho frustum half-extent in world units and the linear depth range.
    u.uHalfExtent.value.set((cam.right - cam.left) * 0.5, (cam.top - cam.bottom) * 0.5);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uRadius.value = this.radius;
    u.uIntensity.value = this.intensity;
    u.uBias.value = this.bias;
    // World radius → screen pixels. Constant on screen regardless of zoom is
    // WRONG here: contact shadows are a world-space phenomenon, so as the
    // camera zooms in the halo must grow with the object.
    u.uRadiusPx.value = this.radius / ((cam.top - cam.bottom)) * this.rtAO.height;

    // Both quads cover their target completely, so no clear is needed and the
    // renderer's clear state is left untouched.
    const prev = renderer.getRenderTarget();
    this._quad.material = this.aoMaterial;
    renderer.setRenderTarget(this.rtAO);
    this._quad.render(renderer);

    this.blurMaterial.uniforms.tAO.value = this.rtAO.texture;
    this.blurMaterial.uniforms.uNear.value = cam.near;
    this.blurMaterial.uniforms.uFar.value = cam.far;
    this._quad.material = this.blurMaterial;
    renderer.setRenderTarget(this.rtBlur);
    this._quad.render(renderer);

    renderer.setRenderTarget(prev);
  }

  dispose() {
    this.rtAO.dispose(); this.rtBlur.dispose();
    this.aoMaterial.dispose(); this.blurMaterial.dispose();
    this._quad.dispose();
  }
}

// 12-tap golden-angle spiral. Fixed table, rotated per pixel.
const AOShader = {
  name: 'KRContactAO',
  uniforms: {
    tNormal: { value: null },
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uHalfExtent: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 1 },
    uFar: { value: 420 },
    uRadius: { value: 1.1 },
    uRadiusPx: { value: 24 },
    uIntensity: { value: 1.3 },
    uBias: { value: 0.03 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tNormal;
    uniform sampler2D tDepth;
    uniform vec2  uResolution, uHalfExtent;
    uniform float uNear, uFar, uRadius, uRadiusPx, uIntensity, uBias;
    varying vec2 vUv;

    const int TAPS = 12;

    float linearDepth( vec2 uv ) {
      // Orthographic: window z is linear in view depth.
      return uNear + texture2D( tDepth, uv ).x * ( uFar - uNear );
    }
    vec3 viewPos( vec2 uv, float d ) {
      return vec3( ( uv * 2.0 - 1.0 ) * uHalfExtent, -d );
    }
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {
      float d = linearDepth( vUv );
      if ( d >= uFar - 0.5 ) { gl_FragColor = vec4( 1.0 ); return; }

      vec4 nm = texture2D( tNormal, vUv );
      vec3 n = normalize( nm.xyz * 2.0 - 1.0 );
      vec3 p = viewPos( vUv, d );

      float ang = hash12( floor( gl_FragCoord.xy ) ) * 6.28318530718;
      vec2 texel = 1.0 / uResolution;

      float occ = 0.0;
      for ( int i = 0; i < TAPS; i ++ ) {
        float fi = float( i );
        // Golden-angle spiral: even areal coverage with no clumping.
        float a = fi * 2.39996323 + ang;
        float r = sqrt( ( fi + 0.5 ) / float( TAPS ) );
        vec2 off = vec2( cos( a ), sin( a ) ) * r * uRadiusPx * texel;
        vec2 suv = vUv + off;
        if ( suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0 ) continue;

        float sd = linearDepth( suv );
        vec3 sp = viewPos( suv, sd );
        vec3 v = sp - p;
        float len = length( v );
        if ( len < 1e-4 ) continue;
        float ndv = dot( n, v / len );
        // Range check keeps a distant silhouette from haloing the background.
        float atten = 1.0 - smoothstep( uRadius * 0.55, uRadius, len );
        occ += max( ndv - uBias, 0.0 ) * atten;
      }
      occ /= float( TAPS );
      float ao = clamp( 1.0 - occ * uIntensity * 2.6, 0.0, 1.0 );
      // Sharpen the falloff so it reads as a tight painted halo at the contact
      // line rather than as a soft global dimming.
      ao = pow( ao, 1.45 );
      gl_FragColor = vec4( ao, ao, ao, 1.0 );
    }
  `,
};

// Depth-aware 9-tap cross blur; cheap and enough at half res.
const AOBlurShader = {
  name: 'KRContactAOBlur',
  uniforms: {
    tAO: { value: null },
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 1 },
    uFar: { value: 420 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tAO, tDepth;
    uniform vec2 uResolution;
    uniform float uNear, uFar;
    varying vec2 vUv;

    float lin( vec2 uv ) { return uNear + texture2D( tDepth, uv ).x * ( uFar - uNear ); }

    void main() {
      vec2 texel = 1.0 / uResolution;
      float dc = lin( vUv );
      float sum = 0.0, wsum = 0.0;
      for ( int y = -2; y <= 2; y ++ ) {
        for ( int x = -2; x <= 2; x ++ ) {
          vec2 uv = vUv + vec2( float( x ), float( y ) ) * texel;
          float dd = lin( uv );
          float w = exp( -abs( dd - dc ) * 3.0 );
          sum += texture2D( tAO, uv ).r * w;
          wsum += w;
        }
      }
      float ao = sum / max( wsum, 1e-4 );
      gl_FragColor = vec4( ao, ao, ao, 1.0 );
    }
  `,
};
