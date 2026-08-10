import * as THREE from 'three';
import { HEX, col } from '../core/Palette.js';
import { NOISE2, NOISE3, LUMA } from './glsl.js';

/**
 * Shared stylised material factory — the painterly surface model.
 *
 * OWNER: rendering agent. Other systems must request materials from here rather
 * than constructing their own, so a single retune propagates everywhere and we
 * keep the program count (and therefore draw calls) low.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS SHADER IS DOING, AND WHY
 * ---------------------------------------------------------------------------
 * Kingdom Rush is hand-painted 2D. A default PBR lambert term reads as plastic
 * because three things are missing: the terminator is a perfect smooth circle,
 * the shadow is a value-only darkening of the albedo, and the surface has no
 * stroke. This material fixes all three, on one shared program:
 *
 *  1. BROKEN TERMINATOR. N·L is perturbed by world-space value noise before it
 *     is ramped, so the light/shadow boundary wobbles like a brush edge instead
 *     of following the geometry exactly. Because the noise is sampled in WORLD
 *     space and the camera is orthographic, the wobble is a constant size on
 *     screen — a real brush, not a shrink-wrapped texture.
 *
 *  2. WARM-TO-COOL RAMP. The lit→shadow transition is a three-stop COLOUR ramp,
 *     not a scalar: warm cream highlight → warm saturated terminator →
 *     cool blue-violet core shadow. Style bible §3.2: "grass #4EAB02 shadows to
 *     #374920 — a hue rotation from H93 to H86 with S dropping 98→56". Painters
 *     rotate hue into shadow; multiplying by grey is what makes CG look dead.
 *     Ambient/hemisphere light in shadow is additionally desaturated toward
 *     `shadowTint` at constant luminance, which is that hue rotation exactly.
 *
 *  3. BRUSH TEXTURE. An anisotropic world-space noise gives the diffuse a faint
 *     directional stroke, plus a broader tonal mottle. Detail density is kept
 *     low per §3.4 — this is a tooth, not a texture.
 *
 * Plus a thin, warm, top-weighted rim (§4.2 "enemy silhouettes are lifted by a
 * thin bright rim") that automatically backs off on emissive surfaces so glowing
 * crystals do not blow out into white blobs.
 *
 * ---------------------------------------------------------------------------
 * 4. THE SHADING DIRECTION IS NOT THE SHADOW DIRECTION.  (wave-C fix)
 * ---------------------------------------------------------------------------
 * This is the fix for the value inversion three lanes filed as NEEDS-render.
 *
 * Bible §1.2 is explicit that Kingdom Rush uses TWO projections at once: the
 * ground is seen from ~53°, but "in every single reference image you see
 * enemies' faces and chests, never the tops of their heads." The same split
 * applies to light. In the reference plates the sun is up-screen-left AND the
 * camera-facing front of every tower, hut and creature is *painted lit* — you
 * never see a KR tower whose front door is the darkest thing on screen.
 *
 * We were shading with the shadow-caster's direction, which under yaw 0 is
 * (-0.42, +0.83, -0.35): its Z points AWAY from the camera. A camera-facing
 * vertical wall has world normal ~(0,0,1), so N·L = -0.35 → `smoothstep(-0.10,
 * 0.34, ·)` = 0. Every front face in the game was receiving exactly zero key
 * light and living on ambient alone, while the ground plane (0,1,0) took the
 * full 0.83. That is the measured inversion: towers V42-47 against grass V57.
 *
 * The second half of the same bug was the shadow recovery below. When the real
 * N·L is <= 0, three contributes nothing to directDiffuse, so `krGotL/krRefL`
 * came out 0 and *pinned* the surface fully shadowed no matter what the ramp
 * said. Geometric self-shadowing must not be read as shadow-map occlusion.
 *
 * So: shadow maps keep using the real light (shadows still fall down-right on
 * the ground, per §3.1), and the painterly ramp uses a separate `uShadeDirW`
 * that LightingRig tilts over the camera's shoulder. Result, for yaw 0:
 *   camera-facing wall  N·L ≈ 0.68   ← brightest, as painted in kr-11/kr-06
 *   ground / roof       N·L ≈ 0.62
 *   screen-left wall    N·L ≈ 0.40
 *   screen-right wall   N·L ≈ -0.40  ← the shaded side, sun is up-left
 *
 * SHADOW RECOVERY. three has already folded the shadow map into
 * `reflectedLight.directDiffuse` by the time we can intervene. We recover the
 * scalar attenuation by dividing the achieved luminance by the unshadowed
 * Lambert reference. That is exact for a single directional light, which is why
 * LightingRig runs exactly one (key); fill comes from the hemisphere, which
 * lands in indirectDiffuse and does not pollute the ratio. The ratio is only
 * meaningful where the real N·L is positive, so it is faded out below that.
 *
 * SUBCLASS, NOT onBeforeCompile-ON-AN-INSTANCE. `Material.copy()` does not copy
 * own function properties, so a material stylised by assigning `onBeforeCompile`
 * loses all of it the moment somebody calls `.clone()` — which World.js does for
 * the terrain and the path ribbons. Putting the hook on the prototype makes the
 * look survive cloning.
 */

const LUMA_JS = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

export class MaterialLibrary {
  constructor() {
    this.name = 'materials';
    this.cache = new Map();
    this.gradientMap = null;

    /**
     * Uniform objects shared by reference across every stylised material, so a
     * single write here retunes the whole frame. LightingRig owns `uKeyDirW`.
     */
    this.shared = {
      // The real (shadow-casting) key direction. Used for the shadow-map
      // attenuation recovery and for the ink pass's "thin on the lit edge" rule.
      uKeyDirW:       { value: new THREE.Vector3(-0.42, 0.79, -0.44) },
      // The PAINTED light direction — tilted over the camera's shoulder so
      // camera-facing faces read lit. See note 4 in the header. LightingRig
      // derives and publishes this; the default matches yaw 0.
      uShadeDirW:     { value: new THREE.Vector3(-0.42, 0.60, 0.68).normalize() },
      uLightCol:      { value: new THREE.Vector3(1.14, 1.07, 0.94) },
      uMidCol:        { value: new THREE.Vector3(0.62, 0.52, 0.41) },
      // The direct-light term in the umbra: a cool blue-violet, not an absence
      // of light. It does NOT have to satisfy CONTRACT 5a's V >= 22 on its own
      // — GradePass ends with a softplus black floor that catches the whole
      // frame at V22 — so this can stay dark enough to give the form real
      // modelling instead of pre-emptively flattening it.
      uShadeCol:      { value: new THREE.Vector3(0.115, 0.135, 0.215) },
      uShadowTintCol: { value: col(HEX.shadowTint).clone() },
      uBandSoft:      { value: 0.11 },
      uTermScaleA:    { value: 1.05 },
      uTermScaleB:    { value: 3.30 },
      uBrushDir:      { value: new THREE.Vector2(Math.cos(-0.42), Math.sin(-0.42)) },
      uBrushScale:    { value: 2.15 },
      uMottleScale:   { value: 0.28 },
      uRimGain:       { value: 0.42 },
      uInkFacing:     { value: 0.0 },   // reserved: per-material ink override
    };
  }

  init(game) {
    this.game = game;
    this.gradientMap = makeToonRamp(4);
  }

  /**
   * Lock the brush texture to a constant SCREEN size.
   *
   * The stroke is sampled in world space, which under an orthographic camera is
   * a fixed screen size for any given zoom — but only for that zoom. Left as a
   * constant world frequency it aliases into a cross-hatch moiré the moment the
   * camera pulls back far enough that one stroke lands inside a few pixels,
   * which is exactly what happens at the level-overview framing. Driving the
   * frequency from pixels-per-world-unit keeps the tooth at a painterly ~30 px
   * whatever the framing, and keeps the fine octave above the aliasing floor.
   *
   * Runs in render() (presentation only, no gameplay state touched).
   */
  render() {
    const r = this.game.renderer;
    const pxPerUnit = r.height / Math.max(1e-3, r.cam._viewHeight);
    this.shared.uBrushScale.value = pxPerUnit / 30;
    this.shared.uMottleScale.value = pxPerUnit / 150;
  }

  /**
   * @param {object} o
   * @param {number} o.color        base sRGB hex
   * @param {number} [o.roughness]
   * @param {number} [o.metalness]
   * @param {number} [o.rim]        rim light strength, 0 disables
   * @param {number} [o.rimColor]
   * @param {number} [o.rimPower]
   * @param {number} [o.bands]      diffuse quantisation steps, 0 = smooth
   * @param {boolean}[o.flat]       flat shading for faceted low-poly forms
   * @param {number} [o.emissive]
   * @param {number} [o.emissiveIntensity]
   * @param {number} [o.shadowTint] 0..1, how far shadow hue-rotates to blue-violet
   * @param {number} [o.brush]      0..1, directional stroke strength
   * @param {number} [o.terminator] 0..1, how ragged the light/shadow boundary is
   */
  stylized(o = {}) {
    const key = JSON.stringify(o);
    const hit = this.cache.get(key);
    if (hit) return hit;

    const mat = new StylizedMaterial({
      color: col(o.color ?? 0xffffff),
      roughness: o.roughness ?? 0.85,
      metalness: o.metalness ?? 0.0,
      flatShading: !!o.flat,
      emissive: o.emissive !== undefined ? col(o.emissive) : new THREE.Color(0, 0, 0),
      emissiveIntensity: o.emissiveIntensity ?? 1,
      transparent: !!o.transparent,
      opacity: o.opacity ?? 1,
      side: o.side ?? THREE.FrontSide,
      alphaTest: o.alphaTest ?? 0,
      map: o.map ?? null,
      normalMap: o.normalMap ?? null,
    }, this.shared, o);

    this.cache.set(key, mat);
    return mat;
  }

  /** Unlit material for overlay-layer elements (rings, bars, text sprites). */
  overlay(o = {}) {
    const key = 'ov' + JSON.stringify(o);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const mat = new THREE.MeshBasicMaterial({
      color: col(o.color ?? 0xffffff),
      transparent: o.transparent ?? true,
      opacity: o.opacity ?? 1,
      depthTest: o.depthTest ?? false,
      depthWrite: false,
      side: o.side ?? THREE.DoubleSide,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      map: o.map ?? null,
      toneMapped: o.toneMapped ?? false,
    });
    // Overlays must never be swapped out by the G-buffer's overrideMaterial.
    mat.allowOverride = false;
    this.cache.set(key, mat);
    return mat;
  }

  /**
   * Cross-lane hook: force an object in or out of the ink/outline set.
   * The ink pass otherwise infers actor-hood from the scene graph (see
   * `src/render/GBuffer.js`), which is correct for everything built so far.
   *
   *   game.materials.markActor(mesh)         // outline it
   *   game.materials.markActor(mesh, false)  // terrain-like, never outlined
   */
  markActor(object3d, on = true) {
    object3d.traverse((o) => { o.userData.ink = on; o.userData.__inkTag = undefined; });
    return object3d;
  }

  dispose() {
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
    this.gradientMap?.dispose();
  }
}

// ---------------------------------------------------------------------------

/**
 * MeshStandardMaterial with the painterly light model injected on the PROTOTYPE
 * so it survives `.clone()`.
 */
class StylizedMaterial extends THREE.MeshStandardMaterial {
  constructor(threeParams, shared, o = {}) {
    super(threeParams);
    this.isStylizedMaterial = true;
    this.shared = shared || {};
    this.krOpts = o;
    this.krUniforms = makeLocalUniforms(o, this.shared);
  }

  copy(source) {
    super.copy(source);
    if (source.isStylizedMaterial) {
      this.isStylizedMaterial = true;
      this.shared = source.shared;
      this.krOpts = source.krOpts;
      // Fresh local uniform objects (so a clone can be retuned alone) but the
      // SHARED ones stay shared by reference.
      this.krUniforms = makeLocalUniforms(source.krOpts, source.shared);
    }
    return this;
  }

  /** One program for every stylised variant — everything else is a uniform. */
  customProgramCacheKey() { return 'kr-stylized-2'; }

  onBeforeCompile(shader) {
    Object.assign(shader.uniforms, this.krUniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec3 vKrWorldPos;
        varying vec3 vKrNormalW;
        varying vec3 vKrViewDirW;`)
      .replace('#include <worldpos_vertex>', /* glsl */`#include <worldpos_vertex>
        vec4 krWp = modelMatrix * vec4( transformed, 1.0 );
        vKrWorldPos = krWp.xyz;
        vKrNormalW  = normalize( mat3( modelMatrix ) * objectNormal );
        vKrViewDirW = normalize( cameraPosition - krWp.xyz );`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        ${LUMA}
        ${NOISE2}
        ${NOISE3}
        varying vec3 vKrWorldPos;
        varying vec3 vKrNormalW;
        varying vec3 vKrViewDirW;
        uniform vec3  uKeyDirW;
        uniform vec3  uShadeDirW;
        uniform vec3  uLightCol;
        uniform vec3  uMidCol;
        uniform vec3  uShadeCol;
        uniform vec3  uShadowTintCol;
        uniform float uBandSoft;
        uniform float uTermScaleA;
        uniform float uTermScaleB;
        uniform vec2  uBrushDir;
        uniform float uBrushScale;
        uniform float uMottleScale;
        uniform float uRimGain;

        uniform float uBands;
        uniform float uRimStrength;
        uniform vec3  uRimColor;
        uniform float uRimPower;
        uniform float uShadowTintAmount;
        uniform float uBrushAmount;
        uniform float uTermJitter;
        uniform float uKeyGain;

        // Anisotropic world-space stroke. Projected onto a plane that is
        // oblique to both the ground and to vertical faces so a single lookup
        // works for terrain and for actors, then squashed 5:1 along the brush
        // normal to turn blobs into strokes.
        float krBrush( vec3 wp ) {
          vec2 p = vec2( wp.x * 0.86 - wp.z * 0.51, wp.y * 0.92 + wp.z * 0.58 );
          vec2 r = vec2( p.x * uBrushDir.x - p.y * uBrushDir.y,
                       ( p.x * uBrushDir.y + p.y * uBrushDir.x ) * 5.0 );
          float a = krNoise2( r * uBrushScale );
          float b = krNoise2( r * uBrushScale * 2.0 + 19.3 );
          return a * 0.74 + b * 0.26;
        }`)

      // --- brush + mottle into the albedo, before lighting ------------------
      .replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        {
          float krStroke = krBrush( vKrWorldPos ) - 0.5;
          float krMottle = krNoise3( vKrWorldPos * uMottleScale ) - 0.5;
          diffuseColor.rgb *= 1.0 + krStroke * uBrushAmount + krMottle * uBrushAmount * 1.35;
        }`)

      // --- replace the direct lighting with the painterly ramp --------------
      .replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
        #if ( NUM_DIR_LIGHTS > 0 )
        {
          vec3  krL  = directionalLights[ 0 ].direction;
          vec3  krLc = directionalLights[ 0 ].color;
          float krGeoNdl = dot( normal, krL );

          // Recover the shadow-map attenuation three already applied. Exact for
          // a single directional light (LightingRig guarantees exactly one).
          vec3  krRef  = BRDF_Lambert( material.diffuseColor ) * krLc * max( krGeoNdl, 0.0 );
          float krRefL = max( dot( krRef, KR_LUMA ), 1e-5 );
          float krGotL = dot( reflectedLight.directDiffuse, KR_LUMA );
          // The ratio only carries information where the surface actually faces
          // the light. On a back-facing surface three contributes nothing, and
          // reading that 0 as "occluded" is what pinned every camera-facing
          // wall to the umbra. Fade the recovered term out toward "unoccluded"
          // as the geometric N.L goes negative and let the painted ramp decide.
          float krTrust = smoothstep( 0.0, 0.22, krGeoNdl );
          float krShadow = mix( 1.0, clamp( krGotL / krRefL, 0.0, 1.0 ), krTrust );

          // The PAINTED light: over the camera's shoulder, so front faces read
          // lit (header note 4). Shadow maps keep using the real key above.
          float krNdl = dot( normalize( vKrNormalW ), uShadeDirW );

          // Ragged terminator: two octaves of world-space noise nudge N.L and
          // the shadow edge. Constant screen size under the ortho camera.
          float krJit = ( krNoise3( vKrWorldPos * uTermScaleA ) - 0.5 ) * 0.72
                      + ( krNoise3( vKrWorldPos * uTermScaleB + 7.1 ) - 0.5 ) * 0.28;
          krJit *= uTermJitter;

          // Wrapped diffuse. A hard N.L terminator on a chunky low-poly form
          // drops whole faces to the umbra at once; wrapping keeps the shaded
          // side of a tower in the V22-35 band the reference plates sit in
          // instead of falling off a cliff.
          float krLit = smoothstep( -0.42, 0.46, krNdl + krJit );
          krLit *= clamp( krShadow + krJit * 0.85, 0.0, 1.0 );

          // Painterly banding with a soft riser so it does not alias.
          float krQ = krLit;
          if ( uBands > 0.5 ) {
            float krS = krLit * uBands;
            float krF = floor( krS );
            krQ = ( krF + smoothstep( 0.5 - uBandSoft, 0.5 + uBandSoft, krS - krF ) ) / uBands;
          }

          // Warm-to-cool three-stop ramp: cool core -> warm terminator -> cream.
          vec3 krRamp = mix( mix( uShadeCol, uMidCol, clamp( krQ * 2.0, 0.0, 1.0 ) ),
                             uLightCol, clamp( krQ * 2.0 - 1.0, 0.0, 1.0 ) );

          // RECIPROCAL_PI keeps us on three's own energy scale — RE_Direct
          // divides by PI, so dropping it here would be a 3.14x overexposure.
          reflectedLight.directDiffuse =
            material.diffuseColor * RECIPROCAL_PI * krLc * krRamp * uKeyGain;

          // Ambient/hemisphere in shadow: rotate hue toward blue-violet at
          // roughly constant luminance instead of just going darker (§3.2).
          //
          // The rotation is HALF-WAY toward the tint, not all the way. Bible
          // §3.2's own worked example keeps most of the local hue in shadow —
          // grass #4EAB02 (H93 S98) shadows to #374920 (H86 S56), a hue shift
          // of 7 degrees and a saturation that is still over half. Replacing
          // the chroma outright is what dropped our shadowed terrain to S~39
          // in the beauty buffer, which no amount of grading gets back.
          vec3  krInd = reflectedLight.indirectDiffuse;
          float krIndL = dot( krInd, KR_LUMA );
          vec3  krCool = mix( uShadowTintCol * ( krIndL * 2.05 ), krInd, 0.45 );
          reflectedLight.indirectDiffuse =
            mix( mix( krInd, krCool, uShadowTintAmount ), krInd, krQ );

          // Contact-ish darkening on downward faces — cheap fake AO that keeps
          // undersides from floating even before the screen-space pass.
          float krDown = clamp( -vKrNormalW.y, 0.0, 1.0 );
          reflectedLight.indirectDiffuse *= 1.0 - krDown * 0.45;
        }
        #endif`)

      // --- thin warm rim, backed off on emissives ---------------------------
      .replace('#include <opaque_fragment>', /* glsl */`
        if ( uRimStrength > 0.001 ) {
          vec3 krNw = normalize( vKrNormalW );
          float krF = 1.0 - clamp( dot( krNw, normalize( vKrViewDirW ) ), 0.0, 1.0 );
          krF = pow( krF, uRimPower );
          // Weight toward the key-lit upper edge; the shadow side keeps a
          // faint cool trace so the silhouette never disappears (§3.3: the
          // brush line thins on the lit edge, the rim does the opposite).
          float krUp = clamp( dot( krNw, uKeyDirW ) * 0.5 + 0.5, 0.0, 1.0 );
          float krRim = krF * mix( 0.22, 1.0, krUp * krUp );
          // A glowing crystal must not also carry a white rim: that is what
          // turns the mage orb into a blown-out blob.
          float krEm = clamp( dot( totalEmissiveRadiance, KR_LUMA ) * 1.6, 0.0, 1.0 );
          outgoingLight += uRimColor * ( krRim * uRimStrength * uRimGain * ( 1.0 - krEm ) );
        }
        #include <opaque_fragment>`);
  }
}

function makeLocalUniforms(o = {}, shared = {}) {
  const rim = o.rim ?? 0.5;
  return {
    ...shared,
    uBands:            { value: o.bands ?? 4 },
    uRimStrength:      { value: rim },
    uRimColor:         { value: col(o.rimColor ?? HEX.sunWarm).clone() },
    uRimPower:         { value: o.rimPower ?? 3.4 },
    uShadowTintAmount: { value: o.shadowTint ?? 0.50 },
    uBrushAmount:      { value: o.brush ?? 0.10 },
    uTermJitter:       { value: o.terminator ?? 0.16 },
    uKeyGain:          { value: o.keyGain ?? 1.0 },
  };
}

/** N-step greyscale ramp used as a toon gradient map. */
function makeToonRamp(steps = 4) {
  const data = new Uint8Array(steps);
  for (let i = 0; i < steps; i++) data[i] = Math.round((i / (steps - 1)) * 255);
  const tex = new THREE.DataTexture(data, steps, 1, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export { LUMA_JS };
