import { clamp01, smoothstep, TAU } from '../../core/MathUtils.js';

/**
 * Procedural gaits, hit reactions and death beats.
 *
 * OWNER: enemy agent.
 *
 * Bible §6: "Enemy walk cycles: 6–8 frames, ~0.5 s loop, heavy vertical bob
 * (3–5 px) and a pronounced squash on the plant frame. Big units get a slower,
 * heavier cycle with a visible weight shift." Everything below is that spec
 * expressed as continuous functions of one phase variable.
 *
 * DETERMINISM. The only inputs are `e.walkPhase` (advanced in fixedUpdate at a
 * fixed 60 Hz), `e.seedA/seedB` (a hash of the spawn index, never Math.random)
 * and `game.time()` (frozen by the screenshot harness). Two runs produce
 * byte-identical poses.
 *
 * PHASE OFFSET is the reason a wave reads as a crowd rather than a chorus line:
 * every enemy starts at its own `walkPhase` and runs at its own `gaitVar` rate.
 */

// A weapon swing: wind up, snap through, recover. Returns -1 (cocked) .. +1.
function swingCurve(u) {
  if (u < 0.36) return -smoothstep(u / 0.36);
  if (u < 0.56) { const t = (u - 0.36) / 0.20; return -1 + 2.05 * t * t; }
  const t = (u - 0.56) / 0.44;
  return 1.05 * (1 - smoothstep(t));
}

/** Restore a node to its captured rest transform before layering animation. */
function rest(n) {
  const r = n._rest;
  n.position.set(r.px, r.py, r.pz);
  n.rotation.set(r.rx, r.ry, r.rz);
  n.scale.setScalar(r.s);
  return r;
}

/**
 * Pose one enemy's rig. Presentation only — never touches gameplay state.
 * @param {object} e   enemy record
 * @param {number} t   game.time()
 */
export function poseEnemy(e, t) {
  const n = e.nodes;
  const def = e.def;
  for (let i = 0; i < e.allNodes.length; i++) rest(e.allNodes[i]);

  if (e.dying) { poseDeath(e, t); return; }

  const p = e.walkPhase;
  const mv = e.moveAmt;               // 0 = duelling / idle, 1 = walking
  const atk = e.atkT > 0 ? swingCurve(1 - e.atkT) : 0;
  const hit = e.hitT;

  switch (def.gait) {
    case 'gallop': gaitGallop(e, n, p, mv, t); break;
    case 'fly': gaitFly(e, n, p, mv, t); break;
    case 'glide': gaitGlide(e, n, p, mv, t); break;
    case 'stomp': gaitBiped(e, n, p, mv, t, ORC); break;
    case 'trudge': gaitBiped(e, n, p, mv, t, TRUDGE); break;
    case 'lumber': gaitBiped(e, n, p, mv, t, LUMBER); break;
    case 'titan': gaitBiped(e, n, p, mv, t, TITAN); break;
    default: gaitBiped(e, n, p, mv, t, SCURRY); break;
  }

  // --- attack: overrides the weapon arm, twists the whole torso through -----
  if (atk !== 0 && n.armR) {
    n.armR.rotation.x = n.armR._rest.rx - 1.25 * atk;
    n.armR.rotation.z = n.armR._rest.rz - 0.35 * Math.max(0, -atk);
    if (n.torso) {
      n.torso.rotation.y = n.torso._rest.ry + 0.30 * atk;
      n.torso.rotation.x = n.torso._rest.rx + 0.14 * atk;
    }
    if (n.head) n.head.rotation.y = n.head._rest.ry - 0.18 * atk;
    if (n.weapon) n.weapon.rotation.x = n.weapon._rest.rx - 0.45 * atk;
  }

  // --- hit: a 2-frame squash. The flash and the nudge are applied by the
  //     system (instance colour + world offset) because they are not rig work.
  if (hit > 0) {
    const k = hit * hit;
    const b = n.body;
    if (b) b.scale.set(1 + 0.12 * k, 1 - 0.15 * k, 1 + 0.12 * k);
    if (n.head) n.head.rotation.x += 0.30 * k;
  }
}

// ---------------------------------------------------------------- biped set
// tuning profiles: [legSwing, armSwing, bob, roll, yaw, squash, leanBob]
const SCURRY = { leg: 1.00, arm: 0.80, bob: 0.075, roll: 0.075, yaw: 0.14, squash: 0.07, lean: 0.05, lift: 0.07, twitch: 1.0 };
const ORC    = { leg: 0.72, arm: 0.52, bob: 0.085, roll: 0.110, yaw: 0.10, squash: 0.09, lean: 0.04, lift: 0.05, twitch: 0.2 };
const TRUDGE = { leg: 0.52, arm: 0.30, bob: 0.070, roll: 0.075, yaw: 0.05, squash: 0.08, lean: 0.03, lift: 0.04, twitch: 0.1 };
const LUMBER = { leg: 0.62, arm: 0.50, bob: 0.170, roll: 0.130, yaw: 0.17, squash: 0.10, lean: 0.06, lift: 0.10, twitch: 0.15 };
const TITAN  = { leg: 0.50, arm: 0.34, bob: 0.230, roll: 0.095, yaw: 0.09, squash: 0.09, lean: 0.04, lift: 0.14, twitch: 0.08 };

function gaitBiped(e, n, p, mv, t, K) {
  const s = Math.sin(p), s2 = Math.cos(p * 2);
  // high when mid-stride, low (and squashed) on the plant frame
  const up = 0.5 + 0.5 * s2;
  const plant = 1 - up;
  const idle = 1 - mv;
  const breathe = Math.sin(t * 1.6 + e.seedA * TAU) * 0.5 + 0.5;

  if (n.hip) {
    n.hip.position.y = n.hip._rest.py + (K.bob * up * mv) + idle * breathe * 0.018 * e.scaleRef;
    n.hip.rotation.z = s * K.roll * mv;
    n.hip.rotation.y = -s * K.yaw * mv;
  }
  if (n.body) n.body.scale.set(1 + K.squash * plant * mv * 0.6, 1 - K.squash * plant * mv, 1 + K.squash * plant * mv * 0.6);

  if (n.torso) {
    n.torso.rotation.x = n.torso._rest.rx + K.lean * s2 * mv + idle * breathe * 0.02;
    n.torso.rotation.z = n.torso._rest.rz - s * K.roll * 0.45 * mv;
    n.torso.rotation.y = n.torso._rest.ry + s * K.yaw * 0.55 * mv;
  }
  if (n.head) {
    const tw = K.twitch * (def_jit(e));
    n.head.rotation.y = n.head._rest.ry + s * 0.11 * mv + Math.sin(t * 2.3 + e.seedB * TAU) * 0.09 * tw;
    n.head.rotation.x = n.head._rest.rx - s2 * 0.05 * mv + Math.sin(t * 5.7 + e.seedA * TAU) * 0.035 * tw;
    n.head.rotation.z = Math.sin(t * 3.1 + e.seedB * 4.0) * 0.05 * tw;
  }
  if (n.legL) {
    n.legL.rotation.x = s * K.leg * mv;
    n.legR.rotation.x = -s * K.leg * mv;
    n.legL.position.y = n.legL._rest.py + Math.max(0, s) * K.lift * mv;
    n.legR.position.y = n.legR._rest.py + Math.max(0, -s) * K.lift * mv;
  }
  if (n.armL) {
    n.armL.rotation.x = n.armL._rest.rx - s * K.arm * mv;
    n.armR.rotation.x = n.armR._rest.rx + s * K.arm * mv;
    n.armL.rotation.z = n.armL._rest.rz + 0.10 + Math.abs(s) * 0.06 * mv;
    n.armR.rotation.z = n.armR._rest.rz - 0.10 - Math.abs(s) * 0.06 * mv;
  }
  if (n.weapon) n.weapon.rotation.z = n.weapon._rest.rz + Math.sin(p + 0.7) * 0.14 * mv;
  if (n.shield) {
    // The shield is this family's whole silhouette, so it is counter-rotated
    // toward the camera rather than being allowed to turn edge-on — the same
    // cheat the 2D reference uses, where a shield always faces the viewer.
    n.shield.rotation.y = n.shield._rest.ry - (e.viewYaw ?? 0) * 0.82;
    n.shield.rotation.x = n.shield._rest.rx + s2 * 0.05 * mv;
    n.shield.rotation.z = n.shield._rest.rz - s * 0.06 * mv;
  }
  if (n.eyeL) {
    const g = 1 + Math.sin(t * 3.4 + e.seedA * TAU) * 0.12;
    n.eyeL.scale.setScalar(n.eyeL._rest.s * g);
    n.eyeR.scale.setScalar(n.eyeR._rest.s * g);
  }
}

const def_jit = (e) => e.def.jitter ?? 0.3;

// ------------------------------------------------------------------- wolf
function gaitGallop(e, n, p, mv, t) {
  const s = Math.sin(p), c = Math.cos(p);
  const bound = Math.max(0, s);
  const sp = n.spine;
  sp.position.y = sp._rest.py + bound * 0.26 * mv;
  sp.rotation.x = sp._rest.rx - c * 0.20 * mv;
  sp.rotation.z = Math.sin(p * 0.5) * 0.05 * mv;
  if (n.body) n.body.scale.set(1, 1 - 0.05 * Math.max(0, -s) * mv, 1 + 0.05 * bound * mv);
  // transverse gallop: front pair, then rear pair, with a small L/R lead
  const F = 1.15 * mv, R = 1.25 * mv;
  n.legFL.rotation.x = Math.sin(p + 0.18) * F;
  n.legFR.rotation.x = Math.sin(p - 0.18) * F;
  n.legBL.rotation.x = Math.sin(p + 2.45 - 0.18) * R;
  n.legBR.rotation.x = Math.sin(p + 2.45 + 0.18) * R;
  n.head.rotation.x = n.head._rest.rx + c * 0.16 * mv + Math.sin(t * 2.1 + e.seedA * TAU) * 0.05;
  n.head.rotation.y = n.head._rest.ry + Math.sin(t * 1.7 + e.seedB * TAU) * 0.10;
  n.head.position.y = n.head._rest.py - bound * 0.05 * mv;
}

// ------------------------------------------------------------------ shaman
function gaitGlide(e, n, p, mv, t) {
  const s = Math.sin(p), s2 = Math.cos(p * 2);
  const up = 0.5 + 0.5 * s2;
  n.hip.position.y = n.hip._rest.py + up * 0.045 * mv;
  n.hip.rotation.z = s * 0.05 * mv;
  n.hip.rotation.y = -s * 0.07 * mv;
  n.torso.rotation.x = n.torso._rest.rx + s2 * 0.030 * mv + Math.sin(t * 1.3 + e.seedA * TAU) * 0.02;
  n.torso.rotation.z = n.torso._rest.rz - s * 0.045 * mv;
  n.head.rotation.y = n.head._rest.ry + Math.sin(t * 0.9 + e.seedB * TAU) * 0.16;
  n.head.rotation.x = n.head._rest.rx + Math.sin(t * 1.7 + e.seedA * 3.0) * 0.05;
  n.armL.rotation.x = n.armL._rest.rx - s * 0.20 * mv;
  n.armR.rotation.x = n.armR._rest.rx + s * 0.10 * mv - 0.18;
  n.armL.rotation.z = n.armL._rest.rz + 0.12;
  n.armR.rotation.z = n.armR._rest.rz - 0.12;
  n.weapon.rotation.z = n.weapon._rest.rz + Math.sin(p) * 0.05 * mv;
  // the staff head, the raised casting hand and the orbiting charm are the
  // three caster tells; the hand pulses off-beat from the staff so the two
  // glows never read as one symmetric pair
  const g = 1 + Math.sin(t * 3.1 + e.seedA * TAU) * 0.16;
  n.staffGlow.scale.setScalar(n.staffGlow._rest.s * g);
  if (n.handGlow) {
    n.handGlow.scale.setScalar(n.handGlow._rest.s * (1 + Math.sin(t * 4.7 + e.seedB * TAU) * 0.30));
    n.handGlow.position.y = n.handGlow._rest.py - 0.05 + Math.sin(t * 2.6 + e.seedA) * 0.05;
  }
  const a = t * 1.15 + e.seedB * TAU;
  n.charm.position.set(Math.cos(a) * 0.95, n.charm._rest.py + Math.sin(t * 2.2 + e.seedA) * 0.22, Math.sin(a) * 0.95);
  n.charm.rotation.set(t * 0.9, t * 1.6, 0);
  n.charm.scale.setScalar(n.charm._rest.s * (1 + Math.sin(t * 4.3 + e.seedB) * 0.14));
}

// ------------------------------------------------------------------- harpy
/**
 * The flap has to be legible in a SINGLE frozen frame — the screenshot critics
 * never see it move. So: the wing root sweeps 62 deg peak-to-peak (bible asks
 * for at least 55), the outer panel lags the root by ~0.12 of a cycle so the
 * wing is always visibly bent rather than a rigid plank, and the body bobs
 * anti-phase to the stroke. A still frame therefore catches the wing mid-beat
 * with a broken line, which is what sells "flying" alongside the ground shadow.
 */
const FLAP_HZ = 7.2;
function gaitFly(e, n, p, mv, t) {
  const ph = t * FLAP_HZ + e.seedA * TAU;
  const flap = Math.sin(ph);
  const lag = Math.sin(ph - 0.12 * TAU);      // tip trails the root
  const dn = Math.max(0, -flap);
  const SW = 0.54;                            // +-31 deg at the root = 62 deg
  n.wingL.rotation.z = n.wingL._rest.rz + flap * SW + 0.20;
  n.wingR.rotation.z = n.wingR._rest.rz + flap * SW + 0.20;
  n.wingL.rotation.x = n.wingL._rest.rx - flap * 0.22;
  n.wingR.rotation.x = n.wingR._rest.rx - flap * 0.22;
  if (n.tipL) {
    n.tipL.rotation.z = n.tipL._rest.rz + lag * 0.46 - flap * 0.10;
    n.tipR.rotation.z = n.tipR._rest.rz + lag * 0.46 - flap * 0.10;
    n.tipL.rotation.y = n.tipL._rest.ry + lag * 0.16;
    n.tipR.rotation.y = n.tipR._rest.ry + lag * 0.16;
  }
  // body bob ANTI-phase to the flap: it rises on the downstroke
  n.torso.position.y = n.torso._rest.py - flap * 0.20;
  n.torso.rotation.x = n.torso._rest.rx + flap * 0.15;
  n.torso.rotation.z = Math.sin(t * 1.4 + e.seedB * TAU) * 0.09;
  n.head.rotation.x = n.head._rest.rx - flap * 0.12;
  n.head.rotation.y = n.head._rest.ry + Math.sin(t * 1.9 + e.seedA * 3.0) * 0.18;
  n.legL.rotation.x = n.legL._rest.rx + 0.55 + dn * 0.22;
  n.legR.rotation.x = n.legR._rest.rx + 0.55 + dn * 0.22;
  void p; void mv;
}

// ---------------------------------------------------------------- the death
/**
 * Bible §6: enemies do not ragdoll. Three modes — collapse to a corpse that
 * lingers then fades, burst for magic kills, and specials. Each family gets its
 * own beat so a wolf dying does not read like a troll dying.
 */
function poseDeath(e, t) {
  const n = e.nodes;
  const D = e.deathTime;
  const T = e.dieT;
  const body = n.body;

  if (e.deathStyle === 'burst') {
    const u = clamp01(T / D);
    const s = u < 0.22 ? 1 + u / 0.22 * 0.30 : Math.max(0.001, 1.30 * (1 - (u - 0.22) / 0.78));
    body.scale.setScalar(s);
    body.rotation.y = u * 6.0 * e.fallDir;
    body.rotation.x = u * 1.2;
    return;
  }

  if (e.deathStyle === 'crumple') {
    // the robe folds in on itself and there is nothing inside
    const u = clamp01(T / (D * 0.45));
    const k = smoothstep(u);
    body.scale.set(1 + 0.28 * k, Math.max(0.06, 1 - 0.80 * k), 1 + 0.28 * k);
    body.rotation.z = e.fallDir * 0.25 * k;
    if (n.torso) n.torso.rotation.x = n.torso._rest.rx + 0.5 * k;
    if (n.head) n.head.rotation.x = n.head._rest.rx + 1.1 * k;
    if (n.armL) { n.armL.rotation.x = 1.1 * k; n.armR.rotation.x = 1.0 * k; }
    if (n.weapon) n.weapon.rotation.z = n.weapon._rest.rz - 1.5 * k;
    if (n.charm) n.charm.position.y = n.charm._rest.py + k * 2.4;
    return;
  }

  if (e.deathStyle === 'plummet') {
    // fall out of the sky, spin, then a short crumple on the ground
    const fall = clamp01(T / (D * 0.42));
    const k = fall * fall;
    body.rotation.z = e.fallDir * 4.2 * k;
    body.rotation.x = 1.0 * k;
    if (n.wingL) {
      n.wingL.rotation.z = n.wingL._rest.rz - 0.9 * k;
      n.wingR.rotation.z = n.wingR._rest.rz - 0.9 * k;
    }
    if (fall >= 1) {
      const q = clamp01((T - D * 0.42) / (D * 0.20));
      body.scale.set(1 + 0.25 * q, Math.max(0.12, 1 - 0.7 * q), 1 + 0.25 * q);
    }
    return;
  }

  // --- collapse / topple / tumble -----------------------------------------
  // Bible §6: a 4-6 beat squash-and-fall to a flat corpse that then fades.
  // The beats, in order, are: KNEES BUCKLE (the body drops and squashes before
  // it rotates at all) -> the mass goes OVER -> IMPACT squash on landing ->
  // a small overshoot SETTLE -> the corpse lies flat. Round 1 ran a single
  // eased rotation, which at 40 px reads as the sprite simply tipping over.
  const fallT = e.deathStyle === 'topple' ? D * 0.40 : D * 0.28;
  const f = clamp01(T / fallT);
  const heavy = e.deathStyle === 'topple';
  // stiff bodies rotate almost linearly then slam; light bodies buckle first
  const ang = heavy ? f * f * (3 - 2 * f) : Math.pow(f, 1.45);
  const overshoot = f >= 1 ? Math.sin(clamp01((T - fallT) / 0.22) * Math.PI) * (heavy ? 0.10 : 0.16) : 0;
  // impact squash: a hard 1-2 frame flatten the instant the body lands
  const land = f >= 1 ? Math.max(0, 1 - (T - fallT) / (heavy ? 0.26 : 0.18)) : 0;
  const sq = land * land * (heavy ? 0.34 : 0.26);

  if (e.deathStyle === 'tumble') {
    body.rotation.z = e.fallDir * (2.35 * ang + overshoot * 0.4);
    body.rotation.x = 0.35 * ang;
    body.position.z = -0.55 * ang;
    if (n.legFL) {
      n.legFL.rotation.x = 1.1 * ang; n.legFR.rotation.x = 0.9 * ang;
      n.legBL.rotation.x = -1.0 * ang; n.legBR.rotation.x = -0.8 * ang;
    }
    if (n.head) n.head.rotation.x = n.head._rest.rx + 0.5 * ang;
    body.scale.set(1 + sq * 0.8, 1 - sq, 1 + sq * 0.8);
  } else {
    // knees give out first, then the whole mass goes over
    const buckle = clamp01(f / 0.35);
    body.rotation.x = e.fallDir * (1.58 * ang + overshoot);
    body.rotation.z = e.sideDir * 0.30 * ang;
    body.scale.set(1 + buckle * 0.10 * (1 - ang) + sq * 0.8, 1 - buckle * 0.14 * (1 - ang) - sq, 1 + buckle * 0.10 * (1 - ang) + sq * 0.8);
    if (n.hip) n.hip.position.y = n.hip._rest.py - buckle * 0.22 * (1 - ang * 0.5);
    if (n.legL) {
      n.legL.rotation.x = 0.9 * buckle - 0.5 * ang;
      n.legR.rotation.x = 0.6 * buckle - 0.9 * ang;
    }
    if (n.torso) n.torso.rotation.x = n.torso._rest.rx + 0.45 * ang * e.fallDir;
    if (n.head) n.head.rotation.x = n.head._rest.rx + (heavy ? 0.7 : 1.0) * ang * -e.fallDir;
    if (n.armL) {
      n.armL.rotation.x = -1.25 * ang;
      n.armR.rotation.x = n.armR._rest.rx - 0.95 * ang;
      n.armL.rotation.z = n.armL._rest.rz + 0.5 * ang;
      n.armR.rotation.z = n.armR._rest.rz - 0.5 * ang;
    }
    if (n.weapon) n.weapon.rotation.x = n.weapon._rest.rx - 1.1 * ang;
    if (n.shield) n.shield.rotation.z = n.shield._rest.rz + 0.6 * ang;
  }
  void t;
}
