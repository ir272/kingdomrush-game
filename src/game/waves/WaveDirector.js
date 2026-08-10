import { Phase } from '../GameState.js';

/**
 * Wave scheduling, the call-early gold bonus, and win/lose resolution.
 *
 * OWNER: waves agent — encounter authoring, difficulty curves, boss scripting.
 *
 * Kingdom Rush's pacing hook: each wave has a countdown, and calling it early
 * pays a gold bonus proportional to the time skipped. That single mechanic is
 * what turns the game from "wait and watch" into a risk/economy decision.
 */
const AUTO_DELAY = 22;      // seconds between waves if the player never calls
const FIRST_DELAY = 26;
const EARLY_GOLD_PER_SEC = 1.6;

export class WaveDirector {
  constructor() {
    this.name = 'waves';
    this.waveIndex = -1;
    this.countdown = 0;
    this.spawning = [];
    this.active = false;
    this.allSpawned = false;
  }

  init(game) {
    this.game = game;
    game.events.on('level:loaded', ({ level }) => this.reset(level));
    game.events.on('enemy:died', () => this._checkVictory());
    game.events.on('enemy:leaked', () => this._checkVictory());
  }

  reset(level) {
    this.level = level;
    this.waveIndex = -1;
    this.countdown = FIRST_DELAY;
    this.spawning = [];
    this.active = false;
    this.allSpawned = false;
    this.game.state.wave = 0;
  }

  get totalWaves() { return this.level?.waves.length ?? 0; }
  get hasNextWave() { return this.waveIndex + 1 < this.totalWaves; }
  /** Gold the player would earn by calling the next wave right now. */
  get earlyBonus() { return Math.max(0, Math.floor(this.countdown * EARLY_GOLD_PER_SEC)); }

  /** Player pressed the call-wave button. */
  callWave() {
    if (!this.hasNextWave) return false;
    const bonus = this.earlyBonus;
    if (bonus > 0) {
      this.game.state.addGold(bonus, 'earlyCall');
      this.game.state.earlyCallBonus += bonus;
      this.game.events.emit('wave:earlyBonus', { bonus });
    }
    this._startWave();
    return true;
  }

  _startWave() {
    this.waveIndex++;
    const wave = this.level.waves[this.waveIndex];
    if (!wave) return;
    this.game.state.wave = this.waveIndex + 1;
    this.game.state.setPhase(Phase.BATTLE);
    this.countdown = AUTO_DELAY;
    this.active = true;
    this.allSpawned = false;

    this.spawning = [];
    for (const grp of wave.groups) {
      for (let i = 0; i < grp.count; i++) {
        this.spawning.push({
          type: grp.type,
          at: (grp.t ?? 0) + i * (grp.gap ?? 0.8),
          pathId: grp.pathId,
          hpScale: grp.hpScale ?? 1,
          lateral: grp.lateral,
        });
      }
    }
    this.spawning.sort((a, b) => a.at - b.at);
    this._waveT = 0;
    this.game.events.emit('wave:started', { index: this.waveIndex, wave, total: this.totalWaves });
  }

  fixedUpdate(dt) {
    const st = this.game.state;
    if (st.phase === Phase.VICTORY || st.phase === Phase.DEFEAT) return;

    if (this.active) {
      this._waveT += dt;
      while (this.spawning.length && this.spawning[0].at <= this._waveT) {
        const s = this.spawning.shift();
        this.game.enemies.spawn(s.type, { pathId: s.pathId, hpScale: s.hpScale, lateral: s.lateral });
      }
      if (!this.spawning.length && !this.allSpawned) {
        this.allSpawned = true;
        this.game.events.emit('wave:allSpawned', { index: this.waveIndex });
      }
    }

    if (this.hasNextWave) {
      this.countdown -= dt;
      if (this.countdown <= 0) this._startWave();
    } else if (this.allSpawned) {
      this._checkVictory();
    }
  }

  _checkVictory() {
    const st = this.game.state;
    if (st.phase === Phase.VICTORY || st.phase === Phase.DEFEAT) return;
    if (!this.hasNextWave && this.allSpawned && this.game.enemies.count === 0) {
      st.score = st.kills * 10 + st.lives * 50 + st.earlyCallBonus;
      st.setPhase(Phase.VICTORY);
      this.game.events.emit('level:victory', { stars: st.stars, score: st.score });
    }
  }

  /** Composition preview for the HUD's next-wave button. */
  peekNextWave() {
    const w = this.level?.waves[this.waveIndex + 1];
    if (!w) return null;
    const counts = {};
    for (const g of w.groups) counts[g.type] = (counts[g.type] ?? 0) + g.count;
    return { index: this.waveIndex + 1, counts, reward: w.reward };
  }
}
