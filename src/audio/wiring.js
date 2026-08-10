import { DEATH_BY_ENEMY, DEATH_BY_KIND, PROJECTILE_SOUNDS } from './sounds.js';

// Phase names, duplicated rather than imported: contract §4 is explicit that
// subsystems talk through the bus instead of importing each other, and these
// three strings are part of the `phase:changed` payload contract already.
const PHASE_PREPARE = 'prepare';
const PHASE_BATTLE = 'battle';
const PHASE_VICTORY = 'victory';
const PHASE_DEFEAT = 'defeat';

/**
 * Event subscriptions.
 *
 * Contract §4 lists the events every lane already emits, and the brief for this
 * lane is explicit: subscribe to those rather than asking other lanes to add
 * `game.audio.play()` calls. Everything below is driven from the bus, so no
 * other lane's file changes for audio to exist.
 *
 * Where a lane ALREADY calls `play()` directly (fire:*, enemyDeath) the
 * catalogue registers that name as silent and the real sound is voiced here,
 * because the event payload carries information the direct call does not — the
 * projectile kind, the enemy family. See the "Silent aliases" block in
 * sounds.js.
 *
 * Every handler must be allocation-free: these run inside fixedUpdate during a
 * 30-enemy wave.
 */

/** Reused across handlers so a hot event never allocates a position object. */
const _pos = { x: 0, y: 0, z: 0 };
const _opt = { position: null };

function at(x, y, z) { _pos.x = x; _pos.y = y; _pos.z = z; _opt.position = _pos; return _opt; }
function atObj(p, yOffset = 0) {
  if (!p) { _opt.position = null; return _opt; }
  return at(p.x, (p.y ?? 0) + yOffset, p.z);
}

export function wireEvents(audio, game) {
  const ev = game.events;
  const off = [];
  const on = (type, fn) => off.push(ev.on(type, fn));

  // ------------------------------------------------------------ 1. impact

  // Tower firing. `tower:fired` is emitted immediately after the tower lane's
  // own play('fire:<family>'), which is registered silent — this handler is the
  // one that makes noise, because only it can see stats.projectile and so tell
  // a musketeer's crack from a ranger's twang.
  on('tower:fired', ({ tower }) => {
    const kind = tower?.stats?.projectile;
    const pair = PROJECTILE_SOUNDS[kind];
    if (!pair) return;
    audio.play(pair[0], atObj(tower, 2.4));
  });

  // Per-hit. `enemy:damaged` fires for every damage application including
  // status ticks; we only voice hits that came from a tower (a `family` field
  // is the tell — units and DoTs have none), because unit melee already has its
  // own `melee` call site and a poison tick should be silent.
  on('enemy:damaged', ({ enemy, amount, source }) => {
    if (!(amount > 0) || !source || !source.family) return;
    const pair = PROJECTILE_SOUNDS[source.stats?.projectile];
    const name = pair && pair[1];
    if (!name) return;   // shells are voiced by the splash `explosion`
    audio.play(name, atObj(enemy?.pos));
  });

  // Enemies connecting with a blocking soldier or the hero.
  on('enemy:attack', ({ target }) => {
    audio.play('enemyHit', atObj(target?.pos));
  });

  // ------------------------------------------------- 2. deaths / economy

  on('enemy:died', ({ enemy }) => {
    const def = enemy?.def;
    const name = (def && (DEATH_BY_ENEMY[def.id] || DEATH_BY_KIND[def.kind])) || 'death:generic';
    audio.play(name, atObj(enemy?.pos));
  });

  on('unit:died', ({ unit }) => {
    // The hero going down is a match event, not a casualty; it gets its own cue
    // from `hero:died` below.
    if (unit?.kind === 'hero') return;
    audio.play('unitDown', atObj(unit?.pos));
  });

  on('tower:sold', () => audio.play('sell'));

  // Gold. A kill payout is a small coin tick (throttled hard in the catalogue —
  // eight simultaneous kills must not become eight coins); wave bonuses and
  // refunds get the full handful.
  on('gold:changed', ({ delta, reason }) => {
    if (delta <= 0) return;
    audio.play(reason === 'kill' ? 'gold' : 'goldBig');
  });
  on('gold:insufficient', () => audio.play('invalid'));

  // ------------------------------------------------- 3. wave / lives / end

  on('wave:started', () => audio.play('waveStart'));
  on('wave:earlyBonus', () => audio.play('goldBig'));

  on('lives:changed', ({ delta }) => { if (delta < 0) audio.play('lifeLost'); });

  on('phase:changed', ({ phase }) => {
    if (phase === PHASE_VICTORY) { audio.play('victory'); audio.setMusicIntensity(0); audio.stopMusic(); }
    else if (phase === PHASE_DEFEAT) { audio.play('defeat'); audio.setMusicIntensity(0); audio.stopMusic(); }
    else if (phase === PHASE_BATTLE) { audio.setMusicIntensity(1); audio.startMusic(); }
    else if (phase === PHASE_PREPARE) { audio.setMusicIntensity(0.3); audio.startMusic(); }
  });

  on('level:loaded', () => {
    audio.startAmbient();
    audio.setMusicIntensity(0.3);
    audio.startMusic();
  });

  // ------------------------------------------------------- hero / spells

  on('enemy:spawned', ({ enemy }) => {
    if (enemy?.def?.kind === 'boss') audio.play('bossSpawn');
  });
  on('hero:spawned', () => audio.play('heroSpawn'));
  on('hero:respawned', () => audio.play('heroSpawn'));
  on('hero:died', ({ hero }) => audio.play('heroDown', atObj(hero?.pos)));
  on('barracks:rally', ({ tower }) => audio.play('rally', atObj(tower)));
  on('spell:notReady', () => audio.play('invalid'));
  on('spell:targeting', () => audio.play('panelOpen'));
  on('spell:cancelled', () => audio.play('panelClose'));

  // ------------------------------------------------------------- 5. UI

  on('input:plotClicked', () => audio.play('panelOpen'));
  on('tower:selected', ({ tower }) => { if (tower) audio.play('panelOpen'); else audio.play('panelClose'); });
  on('ui:pauseToggled', () => audio.play('uiClick'));
  on('ui:speedChanged', () => audio.play('uiClick'));

  // The harness reseeds and re-poses between shots; stop the bed so a live
  // debug session does not accumulate ambient layers.
  on('debug:reseed', () => audio.resetThrottles());

  return () => { for (const f of off) f(); off.length = 0; };
}
