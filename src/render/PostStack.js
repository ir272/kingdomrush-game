import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { GBuffer } from './GBuffer.js';
import { AOPass } from './passes/AOPass.js';
import { makeInkPass } from './passes/InkPass.js';
import { makeGradePass } from './passes/GradePass.js';

/**
 * Post-processing chain.
 *
 * OWNER: rendering agent — add passes here, keep the order explicit.
 *
 * ORDER, AND WHY
 * --------------
 * The head of the chain is driven by hand (not by `RenderPass`) because the
 * scene has to be drawn in TWO parts with the ink and AO sandwiched between
 * them. Everything from bloom onward is a plain full-screen chain and lives in
 * the composer.
 *
 *   1. G-buffer          LAYER 0 only: view normals + actor mask + 24-bit depth
 *   2. beauty, LAYER 0   surfaces, into `rtScene` (which owns the depth buffer)
 *   3. AOPass            contact darkening into a half-res buffer
 *   4. InkPass           applies the AO, then lays down the ink   → `rtInk`
 *   5. copy back         `rtInk` → `rtScene`, colour only; depth left intact
 *   6. beauty, LAYER 1   particles, ribbons, decals, bars, damage words —
 *                        depth-tested against the layer-0 depth still in
 *                        `rtScene`, composited OVER the finished ink
 *   7. UnrealBloomPass   emissives only
 *   8. GradePass         lift / curve / saturation knee / split-tone / floor
 *   9. SMAAPass          edge AA
 *  10. OutputPass        tonemap + sRGB
 *
 * WHY STEPS 4-6 ARE SPLIT LIKE THAT  (wave-C fix, filed by the vfx lane)
 * ---------------------------------------------------------------------
 * The G-buffer only ever sees layer 0 — it must, because the mask and the
 * normals are surface properties and a particle sprite has neither. But the ink
 * pass reads its *colour* from the beauty buffer, and the beauty buffer used to
 * already contain the layer-1 particles. So an actor silhouette would ink
 * straight over the top of an explosion drawn in front of it, and the AO would
 * darken the explosion too. Both are the ink pass compositing UNDER-layer
 * geometry OVER an above-layer element.
 *
 * Splitting the beauty render fixes it structurally rather than with a
 * heuristic: layer 1 is drawn after the ink exists, so it can only ever land on
 * top, and it never contributes to (or receives) ink or AO. It still reaches
 * bloom and the grade, so VFX cores still glow and still sit in the same
 * painting.
 *
 * `rtScene` owns a real depth buffer and step 5 rewrites only its colour
 * (depth test and depth write both off, autoClear off), so the layer-1 draw in
 * step 6 still depth-tests correctly against the world — a particle behind a
 * tower is still occluded by it. No depth texture is shared between targets and
 * nothing is re-rasterised; the cost is one extra full-screen blit.
 *
 * AO and ink run BEFORE bloom because they are surface properties: an outline
 * that has been bloomed is a smudge, and a contact shadow that glows is a
 * contradiction.
 *
 * BLOOM. §3.5 is blunt: "no bloom on terrain (bloom only on VFX cores)". The
 * threshold sits above anything a diffuse surface can reach under this rig, so
 * only emissive materials and VFX cores can cross it.
 *
 * Everything time-varying reads `game.time()` so `__GAME__.freezeTime()` yields
 * byte-identical captures.
 */
export class PostStack {
  constructor(game) {
    this.game = game;
    const renderer = game.renderer.renderer;
    const w = game.renderer.width, h = game.renderer.height;

    this.enabled = true;

    this.gbuffer = new GBuffer(game);

    const rtOpts = {
      type: THREE.HalfFloatType,
      samples: 0,
      colorSpace: THREE.LinearSRGBColorSpace,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    };
    // Owns the depth buffer for the whole beauty render. Layer 1 is drawn back
    // into it after the ink resolves, so its depth must survive step 5.
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: true });
    this.rtInk = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: false });

    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(w, h, rtOpts));
    this.composer.setPixelRatio(renderer.getPixelRatio());

    this.ao = new AOPass(game, this.gbuffer);
    this.ink = makeInkPass(game, this.gbuffer, this.ao);
    this.inkQuad = new FullScreenQuad(this.ink.material);
    this.ink.material.depthTest = false;
    this.ink.material.depthWrite = false;

    this.copyMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.copyQuad = new FullScreenQuad(this.copyMaterial);

    // The composer's first pass just lifts the finished beauty into the chain.
    this.sourcePass = new SourcePass(this.rtScene.texture);
    this.composer.addPass(this.sourcePass);

    // strength, radius, threshold.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.34, 1.30);
    useMaxChannelThreshold(this.bloom);
    this.composer.addPass(this.bloom);

    this.grade = makeGradePass();
    this.composer.addPass(this.grade);

    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.setSize(w, h, renderer.getPixelRatio());
  }

  setSize(w, h, pixelRatio = 1) {
    const pw = Math.max(1, Math.round(w * pixelRatio));
    const ph = Math.max(1, Math.round(h * pixelRatio));
    this.composer?.setPixelRatio(pixelRatio);
    this.composer?.setSize(w, h);
    this.rtScene?.setSize(pw, ph);
    this.rtInk?.setSize(pw, ph);
    this.bloom?.setSize(w, h);
    this.gbuffer?.setSize(w, h, pixelRatio);
    this.ao?.setSize(pw, ph);
    if (this.ink) this.ink.uniforms.uResolution.value.set(pw, ph);
    if (this.grade) this.grade.uniforms.uResolution.value.set(pw, ph);
  }

  render(scene, camera) {
    const gl = this.game.renderer.renderer;
    if (!this.enabled) { gl.render(scene, camera); return; }

    this.grade.uniforms.uTime.value = this.game.time();

    // ---- 1. G-buffer (layer 0 only; it manages the layer mask itself) -----
    this.gbuffer.render(scene, camera);
    this.ink.syncFrame();

    const prevMask = camera.layers.mask;
    const prevAutoClear = gl.autoClear;
    const prevTarget = gl.getRenderTarget();

    // ---- 2. beauty, layer 0 -----------------------------------------------
    camera.layers.set(0);
    gl.autoClear = true;
    gl.setRenderTarget(this.rtScene);
    gl.render(scene, camera);

    // ---- 3. contact AO (reads the G-buffer, writes its own targets) -------
    this.ao.render(gl);

    // ---- 4. ink + AO composite: rtScene -> rtInk --------------------------
    this.ink.uniforms.tDiffuse.value = this.rtScene.texture;
    gl.setRenderTarget(this.rtInk);
    gl.autoClear = false;
    this.inkQuad.render(gl);

    // ---- 5. copy the inked colour back, leaving rtScene's depth intact ----
    this.copyMaterial.uniforms.tDiffuse.value = this.rtInk.texture;
    gl.setRenderTarget(this.rtScene);
    this.copyQuad.render(gl);

    // ---- 6. beauty, layer 1: over the ink, still depth-tested -------------
    // `scene.background` MUST be nulled first. WebGLBackground sets
    // `forceClear = true` whenever the background is a Color, and then clears
    // regardless of `autoClear` — which would wipe the ink we just copied in
    // and leave a frame containing nothing but the background and the
    // overlays. (That is exactly the failure this cost an hour to find.)
    const prevBackground = scene.background;
    scene.background = null;
    camera.layers.set(1);
    gl.render(scene, camera);
    scene.background = prevBackground;

    camera.layers.mask = prevMask;
    gl.autoClear = prevAutoClear;
    gl.setRenderTarget(prevTarget);

    // ---- 7-10. bloom / grade / AA / output --------------------------------
    this.sourcePass.material.uniforms.tDiffuse.value = this.rtScene.texture;
    this.composer.render();
  }

  /**
   * Debug views for tuning the ink and AO. `__GAME__` exposes this as
   * `game.post.setDebug('mask'|'ao'|'edge'|'normal'|'ink'|'none')`.
   */
  setDebug(mode) {
    const map = { none: 0, mask: 1, ao: 2, edge: 3, normal: 4, ink: 5 };
    this.ink.uniforms.uDebug.value = map[mode] ?? 0;
  }

  dispose() {
    this.composer?.dispose?.();
    this.gbuffer?.dispose?.();
    this.ao?.dispose?.();
    this.bloom?.dispose?.();
    this.smaa?.dispose?.();
    this.rtScene?.dispose();
    this.rtInk?.dispose();
    this.inkQuad?.dispose();
    this.copyQuad?.dispose();
    this.copyMaterial?.dispose();
  }
}

/** Lifts an externally-owned texture into the composer chain. */
class SourcePass extends Pass {
  constructor(texture) {
    super();
    this.needsSwap = false;
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: texture }, opacity: { value: 1.0 } },
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this._quad = new FullScreenQuad(this.material);
  }

  render(renderer, writeBuffer, readBuffer) {
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this._quad.render(renderer);
  }

  dispose() { this._quad.dispose(); this.material.dispose(); }
}

/**
 * UnrealBloomPass thresholds on LUMINANCE, which is exactly wrong for this art
 * direction: a saturated violet mage crystal at linear (0.9, 0.13, 1.7) has a
 * luminance of only 0.41, well under the level a lit yellow path reaches, so
 * any threshold that spares the terrain also kills every coloured emissive.
 * Switching the high-pass to max-channel separates them cleanly — the path
 * peaks at ~0.9 in its brightest channel, an emissive crosses 1.0 by design.
 */
function useMaxChannelThreshold(bloom) {
  const mat = bloom.materialHighPassFilter;
  const src = mat.fragmentShader;
  const next = src.replace(
    'float v = luminance( texel.xyz );',
    'float v = max( max( texel.x, texel.y ), texel.z );',
  );
  if (next === src) {
    console.warn('[PostStack] bloom high-pass shader changed upstream; ' +
                 'still thresholding on luminance');
    return;
  }
  mat.fragmentShader = next;
  mat.needsUpdate = true;
}
