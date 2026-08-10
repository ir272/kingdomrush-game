import * as THREE from 'three';

/**
 * Actor-aware G-buffer: view-space normal (RGB) + actor mask (A) + a real
 * 24-bit depth texture.
 *
 * OWNER: rendering agent.
 *
 * WHY THIS EXISTS
 * ---------------
 * Style bible §3.3 is unusually specific and unusually important: Kingdom Rush
 * inks *actors* — towers, enemies, soldiers, props — and inks *nothing else*.
 * "Terrain and background have no outline at all… This is a large part of why
 * the actors pop: they are the only outlined objects on screen." A uniform
 * screen-space edge filter over the whole frame gets that exactly backwards and
 * produces the coloured-pencil look that every generic toon shader has.
 *
 * So the ink pass needs to know, per pixel, whether it is looking at an actor.
 * That is the A channel here. The same buffer's depth + normals then feed the
 * ambient-occlusion pass, so one extra geometry pass serves both effects.
 *
 * HOW THE MASK IS PRODUCED
 * ------------------------
 * `scene.overrideMaterial` gives every object the same material, so the mask
 * cannot be a per-object attribute. Instead the scene is drawn twice with two
 * different override materials, with the actor set toggled via `visible`:
 * pass 1 draws non-actors (mask 0) and lays down depth, pass 2 draws actors
 * (mask 1) against that depth. Total geometry cost is one extra pass over the
 * scene, not two.
 *
 * Classification is inferred from the scene graph so that no other lane has to
 * cooperate: the top-level group an object hangs under (`towers`, `enemies`,
 * `units`, `projectiles`, `world`) tells us what it is, and inside `world` the
 * terrain mesh and the `path:*` ribbons are the only things that are ground.
 * Any lane that needs to override can call `game.materials.markActor(obj,bool)`.
 *
 * DETERMINISM: no randomness, no clocks. Same scene in, same buffer out.
 */

const ACTOR_ROOTS = new Set(['towers', 'enemies', 'units', 'projectiles', 'actors', 'heroes']);
const GROUND_ROOTS = new Set(['world', 'terrain', 'decals']);

export class GBuffer {
  constructor(game) {
    this.game = game;
    const w = game.renderer.width, h = game.renderer.height;

    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;

    this.target = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      depthTexture: depth,
      generateMipmaps: false,
    });
    this.target.texture.name = 'GBuffer.normalMask';
    this.target.texture.colorSpace = THREE.NoColorSpace;

    this.matGround = makeGMaterial(0.0);
    this.matActor = makeGMaterial(1.0);

    // Reused every frame; never reallocated in the render path.
    this.actors = [];
    this.grounds = [];
    this.skips = [];
    this._clearColor = new THREE.Color(0, 0, 0);
    this._savedClear = new THREE.Color();
    this._collect = this._collect.bind(this);
  }

  setSize(w, h, pixelRatio = 1) {
    const pw = Math.max(1, Math.round(w * pixelRatio));
    const ph = Math.max(1, Math.round(h * pixelRatio));
    this.target.setSize(pw, ph);
  }

  // --------------------------------------------------------- classification
  _classify(o) {
    const explicit = o.userData?.ink;
    if (explicit === true) return 1;
    if (explicit === false) return 0;

    // Walk to the top-level named group under the scene root.
    let n = o, rootName = '';
    while (n && n.parent) {
      if (n.parent.isScene) { rootName = n.name || ''; break; }
      n = n.parent;
    }
    if (ACTOR_ROOTS.has(rootName)) return 1;
    if (GROUND_ROOTS.has(rootName)) {
      const nm = o.name || '';
      // Everything the world lane puts down that is not literally the ground
      // plane or a path ribbon is a prop, and props are inked (§3.3).
      if (nm === 'terrain' || nm.startsWith('path:') || nm.startsWith('decal')) return 0;
      return 1;
    }
    // Unknown provenance: do not ink. Silence is the safe default — a missing
    // outline is invisible, a wrong one draws the critic's eye immediately.
    return 0;
  }

  _collect(o) {
    if (!o.visible) return;
    // Overlay layer (health bars, range rings, damage text) is presentation
    // chrome and is excluded by the camera layer mask, not by us.
    if (!o.layers.test(LAYER0)) return;
    if (!o.isMesh) {
      // Particle Points / Sprites / Lines live on layer 0 but are not surfaces.
      // They must be hidden for BOTH sub-passes or they would be drawn with
      // the override material and stamp bogus normals and ink into the buffer.
      if (o.isPoints || o.isSprite || o.isLine) this.skips.push(o);
      return;
    }
    if (o.material && o.material.allowOverride === false) { this.skips.push(o); return; }
    if (this._classify(o)) this.actors.push(o); else this.grounds.push(o);
  }

  /**
   * Render the buffer. Call before the beauty pass.
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   */
  render(scene, camera) {
    const gl = this.game.renderer.renderer;

    this.actors.length = 0;
    this.grounds.length = 0;
    this.skips.length = 0;
    scene.traverse(this._collect);

    // Save renderer state we are about to trample.
    const prevTarget = gl.getRenderTarget();
    const prevAutoClear = gl.autoClear;
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    const prevFog = scene.fog;
    const prevShadowAuto = gl.shadowMap.autoUpdate;
    const prevMask = camera.layers.mask;
    gl.getClearColor(this._savedClear);
    const prevAlpha = gl.getClearAlpha();

    // The shadow maps were already built for this frame (or will be by the
    // beauty pass); re-rendering them twice more here would triple their cost.
    gl.shadowMap.autoUpdate = false;
    scene.background = null;
    scene.fog = null;
    camera.layers.set(0);
    gl.setRenderTarget(this.target);
    gl.setClearColor(this._clearColor, 0);
    gl.autoClear = false;
    gl.clear(true, true, false);

    for (let i = 0; i < this.skips.length; i++) this.skips[i].visible = false;

    for (let i = 0; i < this.actors.length; i++) this.actors[i].visible = false;
    scene.overrideMaterial = this.matGround;
    gl.render(scene, camera);
    for (let i = 0; i < this.actors.length; i++) this.actors[i].visible = true;

    for (let i = 0; i < this.grounds.length; i++) this.grounds[i].visible = false;
    scene.overrideMaterial = this.matActor;
    gl.render(scene, camera);
    for (let i = 0; i < this.grounds.length; i++) this.grounds[i].visible = true;

    for (let i = 0; i < this.skips.length; i++) this.skips[i].visible = true;

    // Restore.
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    scene.fog = prevFog;
    camera.layers.mask = prevMask;
    gl.autoClear = prevAutoClear;
    gl.shadowMap.autoUpdate = prevShadowAuto;
    gl.setClearColor(this._savedClear, prevAlpha);
    gl.setRenderTarget(prevTarget);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.matGround.dispose();
    this.matActor.dispose();
  }
}

const LAYER0 = new THREE.Layers();
LAYER0.set(0);

/**
 * Writes view-space normal into RGB and a constant mask into A. Built out of
 * three's own chunks so instanced and morphed geometry keep working if another
 * lane starts using them.
 */
function makeGMaterial(mask) {
  return new THREE.ShaderMaterial({
    uniforms: { uMask: { value: mask } },
    vertexShader: /* glsl */`
      #include <common>
      varying vec3 vGNormal;
      void main() {
        #include <beginnormal_vertex>
        #include <morphinstance_vertex>
        #include <morphnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vGNormal = normalize( transformedNormal );
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uMask;
      varying vec3 vGNormal;
      void main() {
        vec3 n = normalize( vGNormal );
        if ( ! gl_FrontFacing ) n = -n;
        gl_FragColor = vec4( n * 0.5 + 0.5, uMask );
      }
    `,
    side: THREE.FrontSide,
  });
}
