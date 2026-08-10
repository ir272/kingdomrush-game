import * as THREE from 'three';

/**
 * A flat neutral card laid on the ground plane, for the VFX contact sheet only.
 *
 * §13 finding: round 1 staged the gallery over the level's saturated grass,
 * path and water at viewHeight 24, so twenty-four effects sat on a
 * high-frequency background and the grid did not read as a grid. You cannot
 * judge a silhouette against that.
 *
 * The card is a single unlit quad at value ~V45 mid-grey — dark enough that a
 * white-hot core reads, light enough that dark smoke reads — plus a slightly
 * darker inset so the sheet still looks composed rather than like a bug. It is
 * a DEBUG surface: it lives on layer 0 so effects composite over it normally,
 * but it is marked non-actor so the ink pass leaves it alone, and it is only
 * ever created by a scenario calling `game.vfx.stageCard(...)`.
 */
export class StageCard {
  constructor() { this.mesh = null; }

  /**
   * Show the card and return the world Y of its surface, which callers use as
   * the effective ground plane for the shot.
   *
   * IT HAS TO BE A LAYER-0 SURFACE. A layer-1 overlay quad paints over the
   * terrain's colour but not over the terrain's OUTLINES, because the ink pass
   * is a fullscreen composite driven by the G-buffer — you get a grey X-ray of
   * the level, which is worse than the busy background it replaced. On layer 0
   * with depth writes on and lifted above every hill, the card occludes the
   * terrain in the G-buffer itself, so the ink pass has nothing to draw.
   *
   * @param {object} game @param {number} w @param {number} d depth in Z
   * @param {number} lift height above the world's ground at the camera target
   * @returns {number} world Y of the card surface
   */
  show(game, w = 60, d = 34, lift = 3.5) {
    if (!this.mesh) {
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI / 2);
      // Flat mid-grey at ~V45: dark enough that a white-hot core reads, light
      // enough that dark smoke reads. Deliberately desaturated so it never
      // competes with a hue the effects are trying to communicate.
      const mat = game.materials.stylized({ color: 0x6E6E70, roughness: 1, flat: true });
      this.mesh = new THREE.Mesh(geo, mat);
      this.mesh.name = 'vfx-stage-card';
      this.mesh.frustumCulled = false;
      this.mesh.receiveShadow = false;
      game.scene.add(this.mesh);
    }
    this.mesh.visible = true;
    this.mesh.scale.set(w, 1, d);
    const base = game.world?.heightAt?.(game.renderer.cam.target.x, game.renderer.cam.target.z) ?? 0;
    this.mesh.position.set(game.renderer.cam.target.x, base + lift, game.renderer.cam.target.z);
    return this.mesh.position.y;
  }

  hide() { if (this.mesh) this.mesh.visible = false; }

  dispose() {
    if (!this.mesh) return;
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }
}
