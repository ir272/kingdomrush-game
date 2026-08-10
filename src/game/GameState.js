/**
 * Authoritative match state. Everything gameplay-facing that must persist
 * across a level lives here, and mutations emit events so UI never polls.
 */
export const Phase = {
  LOADING: 'loading',
  PREPARE: 'prepare',   // pre-first-wave build time
  BATTLE: 'battle',
  VICTORY: 'victory',
  DEFEAT: 'defeat',
};

export class GameState {
  constructor(events) {
    this.events = events;
    this.reset();
  }

  reset(cfg = {}) {
    this.phase = Phase.LOADING;
    this.gold = cfg.startGold ?? 200;
    this.lives = cfg.startLives ?? 20;
    this.maxLives = this.lives;
    this.wave = 0;
    this.totalWaves = cfg.totalWaves ?? 12;
    this.score = 0;
    this.kills = 0;
    this.leaked = 0;
    this.goldEarned = 0;
    this.goldSpent = 0;
    this.towersBuilt = 0;
    this.selectedEntity = null;
    this.earlyCallBonus = 0;
    this.difficulty = cfg.difficulty ?? 'normal';
  }

  addGold(n, reason = 'kill') {
    if (n <= 0) return;
    this.gold += n;
    this.goldEarned += n;
    this.events.emit('gold:changed', { gold: this.gold, delta: n, reason });
  }

  /** @returns {boolean} whether the purchase went through. */
  spendGold(n, reason = 'build') {
    if (n > this.gold) {
      this.events.emit('gold:insufficient', { needed: n, have: this.gold });
      return false;
    }
    this.gold -= n;
    this.goldSpent += n;
    this.events.emit('gold:changed', { gold: this.gold, delta: -n, reason });
    return true;
  }

  canAfford(n) { return this.gold >= n; }

  loseLives(n, source) {
    if (this.phase === Phase.DEFEAT) return;
    this.lives = Math.max(0, this.lives - n);
    this.leaked += n;
    this.events.emit('lives:changed', { lives: this.lives, delta: -n, source });
    if (this.lives <= 0) this.setPhase(Phase.DEFEAT);
  }

  setPhase(p) {
    if (this.phase === p) return;
    const prev = this.phase;
    this.phase = p;
    this.events.emit('phase:changed', { phase: p, prev });
  }

  /** Kingdom Rush scoring: 3 stars for a flawless clear, 2 for light leakage, 1 for a scrape. */
  get stars() {
    if (this.phase !== Phase.VICTORY) return 0;
    const frac = this.lives / this.maxLives;
    if (frac >= 1) return 3;
    if (frac >= 0.5) return 2;
    return 1;
  }

  snapshot() {
    return {
      phase: this.phase, gold: this.gold, lives: this.lives, wave: this.wave,
      totalWaves: this.totalWaves, kills: this.kills, leaked: this.leaked,
      score: this.score, stars: this.stars,
    };
  }
}
