import * as THREE from 'three';
import { HEX, col } from '../core/Palette.js';

/**
 * TONE MAPPING — Khronos PBR Neutral with the black offset removed.
 *
 * OWNER: rendering agent. Installed once, at module scope.
 *
 * Why not ACES (the previous setting): ACES is a film-camera response and its
 * job is to desaturate as it rolls off. Measured on `battle-noui`, with ACES in
 * the chain the green terrain band tops out around S 40-45 no matter what the
 * grade does — the pipeline physically could not reach the S 62-73 the
 * reference plates sit at (kr-11 green Smed 68). The only greens that ever hit
 * S=100 got there by CLIPPING: ACES' output matrix drove blue negative and it
 * was clamped. Hence the frame the critics saw: clipped-neon terrain and washed
 * everything-else, simultaneously.
 *
 * Why not stock `NeutralToneMapping` either: Khronos Neutral opens with a black
 * offset, `offset = x < 0.08 ? x - 6.25*x*x : 0.04` subtracted from all
 * channels, which crushes the bottom of the range by up to 0.04 linear. That is
 * a fight we do not want to be in, because CONTRACT 5a pins a shadow floor at
 * V >= 22 and this term alone costs about 4 points of V in the umbra. With it
 * removed the curve is exactly identity below 0.8, so the shadow floor computed
 * in GradePass survives to the screen unmodified, and only genuine highlights
 * (VFX cores, emissives) roll off and desaturate toward white.
 */
let _toneInstalled = false;
function installNeutralToneMapping() {
  if (_toneInstalled) return;
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (!chunk.includes(stub)) {
    console.warn('[LightingRig] CustomToneMapping stub changed upstream; ' +
                 'falling back to NeutralToneMapping');
    return;
  }
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(stub, /* glsl */`
    vec3 CustomToneMapping( vec3 color ) {
      color *= toneMappingExposure;
      const float startCompression = 0.80;
      const float desaturation = 0.15;
      float peak = max( color.r, max( color.g, color.b ) );
      if ( peak < startCompression ) return color;
      float d = 1.0 - startCompression;
      float newPeak = 1.0 - d * d / ( peak + d - startCompression );
      color *= newPeak / peak;
      float g = 1.0 - 1.0 / ( desaturation * ( peak - newPeak ) + 1.0 );
      return mix( color, vec3( newPeak ), g );
    }
  `);
  _toneInstalled = true;
}

/**
 * Outdoor rig for the fixed 53° orthographic camera.
 *
 * OWNER: rendering agent.
 *
 * EXACTLY ONE DIRECTIONAL LIGHT. This is a hard constraint, not laziness:
 * MaterialLibrary recovers the shadow-map attenuation by dividing the achieved
 * direct-diffuse luminance by the unshadowed Lambert reference, and that
 * inversion is only exact when a single directional light contributes to
 * `reflectedLight.directDiffuse`. Fill therefore comes from the hemisphere
 * (which lands in indirectDiffuse) and from the shader's own cool shadow ramp.
 * If you add a second DirectionalLight, the terminator will go wrong.
 *
 * DIRECTION (style bible §3.1). Key is top-left and warm in every reference
 * plate: kr-13's god-rays enter upper-left, kr-12's stone sculptures throw
 * shadows down-right, kr-14/kr-15's UI plates carry a light top bevel and a
 * dark bottom bevel. With yaw 0 the camera sits at +Z, so screen-right is +X
 * and screen-down is +Z; a light at (-X, +Y, -Z) therefore throws its shadows
 * down-and-right, which is what we want.
 *
 * ELEVATION is a deliberate compromise between two bible clauses that disagree
 * because the source art is painted, not lit: §3.1 says 30–40° above horizon,
 * §3.2 says cast shadows are 0.3–0.5× the object height (which needs ~65°).
 * We take ~58°, giving a 0.62× shadow — short enough to read as KR, oblique
 * enough that the azimuth is legible.
 *
 * SOFTNESS. Reference shadows are diffuse gradients, not silhouettes, so the
 * rig runs VSM. PCF was tried first and rejected: getting a wide penumbra out
 * of it means a large `shadow.radius`, and a large radius with PCF's handful of
 * taps produces visible stipple banding across every shadow in the frame. VSM
 * blurs the depth moments instead, so the penumbra width is free. Its usual
 * drawback — light bleeding through thin geometry — is a non-issue here: the
 * casters are chunky and the shadow camera is tight.
 */
export class LightingRig {
  constructor() { this.name = 'lighting'; }

  init(game) {
    this.game = game;
    const scene = game.scene;

    // Renderer-level shadow config lives here rather than in core/Renderer.js
    // because shadow softness is a look decision, not a plumbing decision.
    const gl = game.renderer.renderer;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.VSMShadowMap;

    // Tone mapping: see the module-scope note. Neutral-without-black-offset,
    // NOT ACES — ACES capped the achievable terrain saturation at S 40-45.
    installNeutralToneMapping();
    gl.toneMapping = _toneInstalled ? THREE.CustomToneMapping : THREE.NeutralToneMapping;
    gl.toneMappingExposure = 1.06;

    this.key = new THREE.DirectionalLight(col(HEX.sunWarm), 2.6);
    this.key.position.set(-26, 52, -22);
    this.key.castShadow = true;
    const cam = this.key.shadow.camera;
    cam.left = -40; cam.right = 40; cam.top = 32; cam.bottom = -32;
    cam.near = 1; cam.far = 160;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = 0;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 3.0;
    this.key.shadow.blurSamples = 12;
    // Shadows are a hue rotation, not an absence of light. Leave a little key
    // in the umbra and let the material's cool ramp carry the colour.
    this.key.shadow.intensity = 0.92;
    scene.add(this.key);
    scene.add(this.key.target);
    this.key.target.position.set(0, 0, 0);

    // Cool sky above, warm earth bounce below. This is the only fill.
    this.hemi = new THREE.HemisphereLight(col(HEX.skyFill), col(HEX.groundBounce), 0.95);
    scene.add(this.hemi);

    // Barely-there floor so nothing in deep shadow reads as a hole.
    this.ambient = new THREE.AmbientLight(col(HEX.shadowTint), 0.22);
    scene.add(this.ambient);

    // §3.5 cue 4: the far edge of the field desaturates toward the ambient hue.
    // Under an ortho camera at 53° the view-depth spread across a 1080p frame is
    // only ~35 units, so these numbers produce a gradient from none at the
    // bottom of the frame to ~18% at the top — an atmospheric hint, not haze.
    scene.fog = new THREE.Fog(col(HEX.fogFar), 138, 300);
    scene.background = col(HEX.fogFar).clone().multiplyScalar(0.10);

    this._pushKeyDir();
  }

  /**
   * Publish both light directions to the shared stylised uniforms.
   *
   * `uKeyDirW`   — the real, shadow-casting key. Up-screen-left and BEHIND the
   *                subject, which is what throws cast shadows down-and-right on
   *                the ground plane (§3.1). The ink pass also projects this to
   *                screen to thin the outline on the lit edge.
   *
   * `uShadeDirW` — the PAINTED key used by the material's diffuse ramp. Same
   *                azimuth (up-screen-left) but tilted FORWARD, over the
   *                camera's shoulder, so camera-facing surfaces are lit rather
   *                than being the darkest thing in frame. Bible §1.2: the art
   *                shades characters and buildings near-elevation, not from the
   *                53° ground projection. Getting this wrong is what produced
   *                towers at V42-47 against grass at V57.
   *
   * The forward tilt is a mirror of the key's depth component plus a drop in
   * elevation, so a level that re-aims the sun still gets a consistent painted
   * key without having to know about any of this.
   */
  _pushKeyDir() {
    const shared = this.game.materials?.shared;
    if (!shared) return;
    const key = shared.uKeyDirW.value;
    key.copy(this.key.position).sub(this.key.target.position).normalize();

    const shade = shared.uShadeDirW?.value;
    if (!shade) return;
    // Keep the azimuth's left/right sign, flip its depth toward the viewer and
    // flatten the elevation. Normalising afterwards keeps the magnitudes sane
    // for any input direction.
    shade.set(key.x * 0.78, Math.max(0.30, key.y) * 0.72, Math.abs(key.z) + 0.46)
      .normalize();
  }

  /**
   * Apply a level theme.
   *
   * A theme may re-HUE the rig freely — that is how biome identity works in
   * Kingdom Rush (§2.2: "swap kr-06 green for kr-08 cyan for kr-02 violet and
   * the light/dark composition is nearly identical"). It may NOT change the
   * light/dark composition, because the composition is the thing the style
   * bible pins down and the thing the painterly material is calibrated against.
   *
   * So: `keyColor` / `skyColor` / `groundColor` / `fogColor` are honoured.
   * Intensities and directions are house values and are ignored unless the
   * level opts in explicitly via `theme.rig`, which exists for the eventual
   * night / underground / infernal levels that genuinely need a different rig.
   */
  applyTheme(theme = {}) {
    if (theme.keyColor !== undefined) this.key.color.copy(col(theme.keyColor));
    if (theme.skyColor !== undefined) this.hemi.color.copy(col(theme.skyColor));
    if (theme.groundColor !== undefined) this.hemi.groundColor.copy(col(theme.groundColor));
    if (theme.fogColor !== undefined && this.game.scene.fog) {
      this.game.scene.fog.color.copy(col(theme.fogColor));
      this.game.scene.background = col(theme.fogColor).clone().multiplyScalar(0.10);
    }

    const rig = theme.rig;
    if (rig) {
      if (rig.keyIntensity !== undefined) this.key.intensity = rig.keyIntensity;
      if (rig.keyDir) this.key.position.set(...rig.keyDir);
      if (rig.hemiIntensity !== undefined) this.hemi.intensity = rig.hemiIntensity;
      if (rig.ambientIntensity !== undefined) this.ambient.intensity = rig.ambientIntensity;
      if (rig.fogNear !== undefined) this.game.scene.fog.near = rig.fogNear;
      if (rig.fogFar !== undefined) this.game.scene.fog.far = rig.fogFar;
    }

    // Hard rule regardless of theme: the sun is up-screen-left, so shadows fall
    // down-and-right. Every reference plate agrees and the eye reads a broken
    // shadow convention instantly.
    const p = this.key.position;
    if (p.x > 0) p.x = -p.x;
    if (p.z > 0) p.z = -p.z;
    this._pushKeyDir();
  }

  dispose() {
    for (const l of [this.key, this.hemi, this.ambient]) l?.parent?.remove(l);
  }
}
