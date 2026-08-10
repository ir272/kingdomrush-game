import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HEX, col } from '../../core/Palette.js';
import { LUMA, NOISE2 } from '../glsl.js';

/**
 * Final colour grade: the "one painting" pass.
 *
 * OWNER: rendering agent.
 *
 * Targets from style bible §2.2, which are unusually measurable:
 *   • mean playfield saturation S 45–65% — saturated, NOT neon.
 *   • ~70% of pixel mass in V 30–70, with the path breaking upward to V 80–99.
 *   • nothing is pure white except specular sparkles and VFX cores.
 *
 * The two non-obvious moves:
 *
 * 1. VALUE-SELECTIVE CONTRAST, not a global S-curve. The bible's whole
 *    readability argument rests on the path being a bright ribbon on a darker
 *    field. A global contrast curve lifts the path and the grass together and
 *    the separation stays where it was. Instead the curve is steepened in the
 *    upper mid-tones (where the path lives) and gently compressed in the lower
 *    mids (where the grass lives), which widens the gap between them without
 *    clipping either.
 *
 * 2. SPLIT-TONE. Highlights drift warm, shadows drift blue-violet. That is the
 *    same rule §3.2 states for shadows, applied globally so the frame reads as
 *    one lighting scenario rather than as many separately-shaded objects.
 *
 * 3. SATURATION SOFT-KNEE, not a global multiply.  (wave-C fix)
 *    The previous `saturation *= 1.16` is half of why the frame measured
 *    S=100 over 50.7% of its pixels: the terrain paint already ships at S 74-90
 *    and a flat gain drives it into the clip, where every green in the biome
 *    collapses onto the same fully-saturated hue and out-shouts every character
 *    standing on it. CONTRACT 5a caps terrain at S <= 82.
 *
 *    So the transfer is `Sout = C * (1 - exp(-G*S/C))`: near-linear with gain G
 *    at the bottom (which LIFTS the low-saturation towers, S 32-46) and
 *    asymptotic to the ceiling C at the top (which PULLS DOWN the clipped
 *    terrain). One curve inverts the ordering the critics flagged, without
 *    anyone having to repaint anything. Measured on kr-11: grass S63, towers
 *    S21-49, path S37 — a ceiling near 0.88 in this space lands there.
 *
 *    Genuine emissives are exempt. A magenta bolt core is supposed to be a
 *    fully saturated hue and it is the one thing in frame allowed to be.
 *
 * 4. SHADOW FLOOR.  (wave-C fix)
 *    Bible §3.2: "shadow colour is never black." CONTRACT 5a makes that
 *    measurable: V >= 22. We measured 26.1% of the frame below V22 against
 *    4.0-4.4% in the reference plates, and a boss bottoming out at V3.
 *
 *    A linear black lift (`lo + c*(1-lo)`) would hit the mid-tones just as hard
 *    and flatten the frame. Instead the floor is a per-channel softplus,
 *    `k * log(1 + exp(c/k))`: it converges to `c` within a fraction of a
 *    percent above ~4k, so the mid-tones and highlights are untouched, and it
 *    bottoms out at `k * ln2` instead of at zero. `k` is tinted blue-violet, so
 *    the floor is a cool shadow rather than a grey fog.
 *
 *    The constant only works because the tone map is identity in the shadows —
 *    see the note at the top of LightingRig.js. Under stock ACES the same lift
 *    landed at V11 and had to be nearly twice as strong, which is what made the
 *    first attempt at this look milky.
 *
 * Grain is a low-amplitude two-octave paper tooth, not film grain: it exists to
 * stop large flat colour fields from looking vector-flat. Both octaves are
 * static in screen space, and `uTime` is pinned by the capture harness, so
 * frames stay byte-identical.
 */
export function makeGradePass() {
  const pass = new ShaderPass(GradeShader);
  const u = pass.uniforms;
  u.uSatGain.value = 3.60;
  u.uSatCeil.value = 0.82;
  u.uContrast.value = 1.14;
  u.uPathPunch.value = 0.16;
  u.uVignette.value = 0.14;
  u.uGrain.value = 0.014;
  u.uPaper.value = 0.030;
  u.uWarmHi.value = col(HEX.sunWarm).clone();
  u.uCoolLo.value = col(HEX.shadowTint).clone();
  u.uSplit.value = 0.16;
  u.uExposure.value = 1.02;
  u.uLift.value = 0.76;

  // Blue-violet shadow floor. `k * ln2` is the value a black pixel lands on,
  // and the tone map is identity down here, so the arithmetic is exact:
  // 0.0578 * ln2 = 0.0401 linear, which encodes to sRGB 0.221 = V22.
  // Pulled 30% toward neutral so the umbra reads as a cool shadow rather than
  // as a blue wash over the whole frame.
  const tint = col(HEX.shadowTint).clone().lerp(new THREE.Color(1, 1, 1), 0.30);
  const mx = Math.max(tint.r, tint.g, tint.b) || 1;
  u.uFloorK.value.copy(tint).multiplyScalar(0.0578 / mx);
  return pass;
}

const GradeShader = {
  name: 'KRGrade',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uExposure: { value: 1.0 },
    uLift: { value: 0.80 },
    uSatGain: { value: 1.50 },
    uSatCeil: { value: 0.88 },
    uContrast: { value: 1.05 },
    uPathPunch: { value: 0.16 },
    uVignette: { value: 0.14 },
    uGrain: { value: 0.014 },
    uPaper: { value: 0.03 },
    uWarmHi: { value: new THREE.Color(1, 0.95, 0.82) },
    uCoolLo: { value: new THREE.Color(0.35, 0.4, 0.56) },
    uSplit: { value: 0.16 },
    uFloorK: { value: new THREE.Color(0.048, 0.063, 0.130) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2  uResolution;
    uniform float uTime, uExposure, uLift, uSatGain, uSatCeil, uContrast, uPathPunch;
    uniform float uVignette, uGrain, uPaper, uSplit;
    uniform vec3  uWarmHi, uCoolLo, uFloorK;
    varying vec2 vUv;

    ${LUMA}
    ${NOISE2}

    // Softplus black-point lift: -> c above ~4k, -> k*ln2 at c = 0.
    float krSoftFloor( float c, float k ) {
      float x = c / max( k, 1e-5 );
      return x > 12.0 ? c : k * log( 1.0 + exp( x ) );
    }

    void main() {
      vec4 c = texture2D( tDiffuse, vUv );
      c.rgb = max( c.rgb * uExposure, 0.0 );

      // (0) MID LIFT. A gamma in linear space: pins 0 and 1, and puts its whole
      // effect in the low mids. Measured against kr-11, whose single most
      // common colour is grass at V61 covering 10.4% of the frame; ours came in
      // at V33. That is not a saturation problem and no amount of contrast
      // fixes it — the terrain simply sat an octave too low. A 0.80 gamma
      // moves linear 0.18 to 0.26 (+46%, V46 -> V55) while moving the path at
      // linear 0.86 by under 3%, so the path/grass separation §2.2 depends on
      // is preserved rather than compressed.
      c.rgb = pow( c.rgb, vec3( uLift ) );

      float l = dot( c.rgb, KR_LUMA );

      // (1) Value-selective contrast. Steepen the upper mids so the path pulls
      // away from the grass; leave the deep shadows alone so they do not crush.
      float pathBand = smoothstep( 0.28, 0.72, l ) * ( 1.0 - smoothstep( 0.80, 1.10, l ) );
      float lift = pathBand * uPathPunch;
      c.rgb *= 1.0 + lift;
      c.rgb = ( c.rgb - 0.36 ) * uContrast + 0.36;

      // (2) Split-tone: warm highlights, blue-violet shadows.
      float l2 = clamp( dot( max( c.rgb, 0.0 ), KR_LUMA ), 0.0, 1.0 );
      vec3 tint = mix( uCoolLo * 2.0, uWarmHi, smoothstep( 0.12, 0.82, l2 ) );
      c.rgb = mix( c.rgb, c.rgb * tint, uSplit );

      // (3) Saturation soft-knee. Done in an approximate display space, because
      // the band the contract and the critics measure in is HSV-on-sRGB, not
      // HSV-on-linear (linear S 0.90 is only sRGB S 0.65 — grading the wrong
      // one is how the terrain ended up clipped).
      {
        float mxLin = max( max( c.r, c.g ), c.b );
        vec3  g  = pow( max( c.rgb, 0.0 ), vec3( 1.0 / 2.2 ) );
        float mx = max( max( g.r, g.g ), g.b );
        float mn = min( min( g.r, g.g ), g.b );
        float s  = mx > 1e-4 ? ( mx - mn ) / mx : 0.0;
        if ( s > 1e-4 ) {
          float sOut = uSatCeil * ( 1.0 - exp( -uSatGain * s / uSatCeil ) );
          float k = sOut / s;
          // A genuine emissive (VFX core, mage crystal) is the one thing in
          // frame allowed to be fully saturated; leave it alone.
          k = mix( k, 1.0, smoothstep( 0.90, 1.40, mxLin ) );
          g = mx - ( mx - g ) * k;
          c.rgb = pow( max( g, 0.0 ), vec3( 2.2 ) );
        }
      }

      // Paper tooth: a broad mottle plus a fine speckle. Screen-space and
      // static — this is canvas, not film grain.
      vec2 px = vUv * uResolution;
      float paper = krNoise2( px * 0.012 ) - 0.5;
      float speck = krNoise2( px * 0.85 + 13.0 ) - 0.5;
      c.rgb *= 1.0 + paper * uPaper + speck * uGrain;

      // §3.5 cue 5: a soft frame that contains the eye. Kept very light — this
      // is not a cinematic vignette, the reference frames are nearly flat.
      vec2 d = ( vUv - 0.5 ) * vec2( 1.0, 0.84 );
      float v = 1.0 - dot( d, d ) * uVignette * 2.2;
      c.rgb *= clamp( v, 0.0, 1.0 );

      // (4) Shadow floor, last, so nothing downstream of here can push a pixel
      // back under it. Blue-violet, per §3.2 — shadow is never black.
      c.rgb = max( c.rgb, 0.0 );
      c.rgb = vec3( krSoftFloor( c.r, uFloorK.r ),
                    krSoftFloor( c.g, uFloorK.g ),
                    krSoftFloor( c.b, uFloorK.b ) );

      gl_FragColor = vec4( c.rgb, c.a );
    }
  `,
};
