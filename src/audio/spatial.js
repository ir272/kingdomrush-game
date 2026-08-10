/**
 * Screen-space spatialisation.
 *
 * The camera is a fixed 53-degree orthographic rig (contract §5a) — there is no
 * zoom, no rotation and no perspective divide, so "distance from the listener"
 * in the usual 3D-audio sense is meaningless: every actor on the field is the
 * same distance from the camera. What the player actually perceives is where a
 * thing is *on the screen*, which is exactly what `renderer.worldToScreen`
 * returns. So we pan and attenuate off screen position, not world position.
 *
 * Consequences that fall out of that choice and are the right behaviour anyway:
 *   - an event outside the frame is inaudible, so a wave spawning off-camera on
 *     a scrolling level does not fire thirty sounds at you;
 *   - things near the frame edge sit slightly back in the mix, so the fight in
 *     the middle of the screen stays the loudest thing you hear.
 */

const CENTRE_PAN = 0.78;   // full-width pan authority; 1.0 is uncomfortable on headphones
const EDGE_START = 0.55;   // |ndc| beyond which attenuation begins
const EDGE_FLOOR = 0.42;   // gain multiplier at the very edge of frame
const CULL = 1.22;         // |ndc| beyond which the sound is dropped entirely

/** Reused; spatialise() is called from the sim hot path and must not allocate. */
const _screen = { x: 0, y: 0, visible: true };
const _out = { pan: 0, gain: 1, audible: true };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * @param {any} game
 * @param {{x:number,y?:number,z:number}} pos world position
 * @returns {{pan:number, gain:number, audible:boolean}} shared object — read it, do not retain it
 */
export function spatialise(game, pos) {
  _out.pan = 0; _out.gain = 1; _out.audible = true;
  const r = game.renderer;
  if (!r || !pos || typeof r.worldToScreen !== 'function') return _out;

  const w = r.width || 1920;
  const h = r.height || 1080;
  // Vector3.copy() only reads .x/.y/.z, so a plain {x,y,z} or a tower record
  // works here without us allocating a Vector3 per shot.
  const s = r.worldToScreen(pos, _screen);
  const nx = (s.x / w) * 2 - 1;
  const ny = (s.y / h) * 2 - 1;

  if (!isFinite(nx) || !isFinite(ny)) return _out;
  if (Math.abs(nx) > CULL || Math.abs(ny) > CULL) { _out.audible = false; _out.gain = 0; return _out; }

  _out.pan = clamp(nx, -1, 1) * CENTRE_PAN;

  const off = Math.max(Math.abs(nx), Math.abs(ny));
  if (off > EDGE_START) {
    const k = clamp((off - EDGE_START) / (CULL - EDGE_START), 0, 1);
    _out.gain = 1 - (1 - EDGE_FLOOR) * k;
  }
  return _out;
}
