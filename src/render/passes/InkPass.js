import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HEX, col } from '../../core/Palette.js';
import { LUMA, INK_OF } from '../glsl.js';

/**
 * The ink pass — selective, coloured outlines + contact-shadow composite.
 *
 * OWNER: rendering agent. This is the single highest-leverage effect in the
 * project; read style bible §3.3 before changing a number in it.
 *
 * WHAT THE BIBLE ACTUALLY SAYS, AND HOW EACH CLAUSE IS IMPLEMENTED
 * ----------------------------------------------------------------
 * "Weight: 2–4 px at 1920×1080, roughly 3 px is the norm."
 *      → `uWidthPx`. Sampled in SCREEN space, so the line is 3 px whether the
 *        camera is framing the whole level or a single tower. A world-space
 *        outline (inverted hull scaled in object space) would fatten as you
 *        zoom and is the classic tell of a 3D game pretending to be 2D.
 *
 * "It is not black. It is a very dark, saturated version of the object's own
 *  local colour: green creatures get #1E3312-ish lines, red demons #3A1010."
 *      → The ink colour is derived per pixel from the beauty buffer at the
 *        edge pixel itself: normalise to hue, gamma-boost saturation, crush
 *        value. No per-object outline colour to author, and it is automatically
 *        right for a multi-coloured actor (a blue soldier with a gold shield
 *        gets a navy line round the body and a brown line round the shield).
 *
 * "Terrain and background have no outline at all."
 *      → Every sample is gated on the G-buffer actor mask. The centre pixel
 *        must be an actor for any ink to be laid down, which also puts the line
 *        INSIDE the silhouette where a brush line sits, rather than smeared
 *        into the grass behind it.
 *
 * "It is not uniform. The line thickens on the shadow side and at forms'
 *  undersides, and thins or disappears entirely on the lit upper-left edge."
 *      → The screen-space gradient of the depth field gives the direction the
 *        edge faces. Dotted against the projected key direction, that scales
 *        the line weight from ~0.35× on the lit upper-left to ~1.25× on the
 *        shadowed underside.
 *
 * Edge detection uses three signals so it catches everything a painter would
 * draw: mask discontinuity (actor against world — the silhouette), depth
 * discontinuity (one actor overlapping another), and normal discontinuity
 * (interior creases like a roof meeting a wall at the same depth).
 *
 * The AO composite is folded into this pass rather than getting its own
 * full-screen pass — same read of tDiffuse, one less round trip.
 */
export function makeInkPass(game, gbuffer, aoPass) {
  const pass = new ShaderPass(InkShader);
  const u = pass.uniforms;
  u.tNormal.value = gbuffer.target.texture;
  u.tDepth.value = gbuffer.target.depthTexture;
  u.tAO.value = aoPass.texture;
  u.uAOColor.value = col(HEX.shadowTint).clone();

  pass.syncFrame = () => {
    const cam = game.camera;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    // Depth-edge threshold has to be expressed in world units, and the world
    // size of one pixel changes with zoom, so scale with the frustum height.
    // uResolution is the effective backbuffer size, written by PostStack.setSize.
    u.uDepthScale.value = (cam.top - cam.bottom) / Math.max(1, u.uResolution.value.y);

    // Project the key light onto the screen so the "thin on the lit edge" rule
    // follows the sun if a level ever moves it.
    const k = game.materials?.shared?.uKeyDirW?.value;
    if (k) {
      _v.copy(k).applyMatrix3(_n.getNormalMatrix(cam.matrixWorldInverse));
      u.uKeyScreenDir.value.set(_v.x, _v.y).normalize();
    }
  };
  return pass;
}

const _v = new THREE.Vector3();
const _n = new THREE.Matrix3();

const InkShader = {
  name: 'KRInkPass',
  uniforms: {
    tDiffuse: { value: null },
    tNormal: { value: null },
    tDepth: { value: null },
    tAO: { value: null },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uNear: { value: 1 },
    uFar: { value: 420 },
    uDepthScale: { value: 0.04 },
    uKeyScreenDir: { value: new THREE.Vector2(-0.6, 0.8) },

    uWidthPx: { value: 1.35 },      // half-width; total line ≈ 2 * this + 1
    uInkStrength: { value: 0.92 },
    uInkValue: { value: 0.16 },
    uInkSat: { value: 1.85 },
    uInkFloor: { value: 0.006 },
    uDepthThresh: { value: 1.6 },   // in pixels-of-world at the current zoom
    uNormalThresh: { value: 0.42 },
    uNormalSharp: { value: 1.9 },
    uLitThin: { value: 0.52 },      // how much the lit upper-left edge thins

    uAOStrength: { value: 1.00 },
    uAOColor: { value: new THREE.Color(0.35, 0.38, 0.56) },
    uDebug: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tNormal, tDepth, tAO;
    uniform vec2  uResolution, uKeyScreenDir;
    uniform float uNear, uFar, uDepthScale;
    uniform float uWidthPx, uInkStrength, uInkValue, uInkSat, uInkFloor;
    uniform float uDepthThresh, uNormalThresh, uNormalSharp, uLitThin;
    uniform float uAOStrength, uDebug;
    uniform vec3  uAOColor;
    varying vec2 vUv;

    ${LUMA}
    ${INK_OF}

    float linDepth( vec2 uv ) {
      return uNear + texture2D( tDepth, uv ).x * ( uFar - uNear );
    }

    void main() {
      vec4 base = texture2D( tDiffuse, vUv );
      vec2 texel = 1.0 / uResolution;

      // ---------------------------------------------------------- contact AO
      float ao = texture2D( tAO, vUv ).r;
      float occ = ( 1.0 - ao ) * uAOStrength;
      // Darken toward a blue-violet, never toward black (§3.2).
      vec3 shaded = base.rgb * ( 1.0 - occ );
      shaded = mix( shaded, shaded * uAOColor * 2.0, occ * 0.55 );
      base.rgb = shaded;

      // --------------------------------------------------------------- ink
      vec4  cN = texture2D( tNormal, vUv );
      float cMask = cN.a;

      if ( uDebug > 0.5 ) {
        if ( uDebug < 1.5 ) { gl_FragColor = vec4( vec3( cMask ), 1.0 ); return; }
        if ( uDebug < 2.5 ) { gl_FragColor = vec4( vec3( ao ), 1.0 ); return; }
        if ( uDebug > 3.5 && uDebug < 4.5 ) { gl_FragColor = vec4( cN.xyz, 1.0 ); return; }
      }

      if ( cMask < 0.5 ) {
        if ( uDebug > 2.5 && uDebug < 3.5 ) { gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 ); return; }
        if ( uDebug > 4.5 ) { gl_FragColor = vec4( 1.0, 1.0, 1.0, 1.0 ); return; }
        gl_FragColor = base; return;
      }

      vec3  cNrm = normalize( cN.xyz * 2.0 - 1.0 );
      float cD   = linDepth( vUv );

      float maskEdge = 0.0;
      float depthEdge = 0.0;
      float normEdge = 0.0;
      vec2  edgeDir = vec2( 0.0 );

      // A raw |depth difference| test inks every flat surface the camera sees
      // obliquely — at a 53° pitch that is the entire ground plane and the top
      // of every tower. So compare each neighbour against the depth PREDICTED
      // by the centre pixel's own tangent plane instead, and widen the
      // tolerance on grazing surfaces where that prediction gets shaky.
      float nz = max( cNrm.z, 0.2 );
      float thresh = uDepthScale * uDepthThresh / nz;

      // 8 taps on a ring of radius uWidthPx. A ring rather than a cross so a
      // diagonal silhouette gets the same weight as a vertical one.
      for ( int i = 0; i < 8; i ++ ) {
        float a = float( i ) * 0.78539816;
        vec2 o = vec2( cos( a ), sin( a ) ) * uWidthPx;
        vec2 suv = vUv + o * texel;

        vec4  sN = texture2D( tNormal, suv );
        float sD = linDepth( suv );

        // Depth the tangent plane says this neighbour should be at.
        vec2  world = o * uDepthScale;
        float predicted = cD + ( cNrm.x * world.x + cNrm.y * world.y ) / nz;

        // A neighbour that is not an actor means we are on the silhouette.
        float dm = max( 0.0, cMask - sN.a );
        // Only ink where the neighbour RECEDES, so the line lands on the near
        // surface and a shared edge is never drawn twice.
        float dd = clamp( ( sD - predicted ) / thresh, 0.0, 1.0 );
        float dn = 1.0 - dot( cNrm, normalize( sN.xyz * 2.0 - 1.0 ) );
        dn = smoothstep( uNormalThresh, uNormalThresh * uNormalSharp, dn ) * sN.a;

        float e = max( dm, dd );
        maskEdge = max( maskEdge, dm );
        depthEdge = max( depthEdge, dd );
        normEdge = max( normEdge, dn );
        edgeDir += o * e;
      }

      float edge = max( max( maskEdge, depthEdge ), normEdge * 0.85 );
      if ( uDebug > 2.5 && uDebug < 3.5 ) {
        gl_FragColor = vec4( maskEdge, depthEdge, normEdge, 1.0 ); return;
      }
      if ( edge <= 0.001 ) {
        if ( uDebug > 4.5 ) { gl_FragColor = vec4( 1.0 ); return; }
        gl_FragColor = base; return;
      }

      // §3.3 — brush weight. Thin where the edge faces the key, fat on the
      // shadowed underside. edgeDir points from the surface toward whatever is
      // behind it, i.e. outward along the silhouette.
      float facing = dot( normalize( edgeDir + vec2( 1e-5 ) ), uKeyScreenDir );
      float weight = mix( 1.25, 1.0 - uLitThin, clamp( facing * 0.5 + 0.5, 0.0, 1.0 ) );
      edge = clamp( edge * weight, 0.0, 1.0 );
      edge = smoothstep( 0.06, 0.55, edge );

      vec3 inkCol = krInkOf( base.rgb, uInkValue, uInkSat, uInkFloor );
      if ( uDebug > 4.5 ) { gl_FragColor = vec4( vec3( 1.0 - edge ), 1.0 ); return; }
      gl_FragColor = vec4( mix( base.rgb, inkCol, edge * uInkStrength ), base.a );
    }
  `,
};
