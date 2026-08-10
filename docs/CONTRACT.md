# Build contract — read this before touching anything

Multiple agents work this repo in parallel. These rules are what keep it from
becoming an unmergeable mess. Violating file ownership will get your work
overwritten.

## 1. File ownership — DO NOT EDIT OUTSIDE YOUR LANE

| Lane | Owns (exclusive write access) |
|---|---|
| **render** | `src/render/**`, `src/core/Palette.js` |
| **world** | `src/world/**` |
| **towers** | `src/game/towers/**` |
| **enemies** | `src/game/enemies/**` |
| **combat** | `src/game/combat/**` |
| **units** | `src/game/units/**`, `src/game/spells/**` |
| **waves** | `src/game/waves/**` |
| **ui** | `src/ui/**`, the `#ui-root` DOM subtree, `index.html` `<style>` |
| **vfx** | `src/vfx/**` |
| **audio** | `src/audio/**` |
| **orchestrator only** | `src/core/**` (except Palette.js), `src/main.js`, `src/game/GameState.js`, `src/game/InputSystem.js`, `tools/**` |

Need a change in someone else's lane or in core? **Do not make it.** Report it in
your final summary as a `NEEDS-CORE:` or `NEEDS-<lane>:` line and work around it.

`src/game/scenarios.js` is **append-only shared**: add your scenarios, never edit
or delete another lane's. Keep the diff to inserted blocks.

## 2. Determinism is mandatory

The visual critics compare screenshots. A frame that differs run-to-run is
ungradeable.

- **Never call `Math.random()`.** Use `game.rng` (seeded mulberry32) or a
  `game.rng.fork(salt)` stream.
- **Never read `performance.now()` or `Date.now()` for anything visible.** Use
  `game.time()` — the harness pins it via `__GAME__.freezeTime()`.
- Gameplay state changes **only** in `fixedUpdate(dt)` (60 Hz fixed step).
  `render(alpha)` may only interpolate and write to Object3D transforms.
- Register async loads with `game.trackAsset(promise)` so the harness waits.

## 3. Subsystem interface

```js
class MySystem {
  name = 'mySystem';
  init(game) {}              // may be async; called in registration order
  fixedUpdate(dt, game) {}   // 60Hz, dt is always exactly 1/60
  update(dtReal, game) {}    // real-time: input, UI tweens, camera smoothing
  render(alpha, game) {}     // presentation only, alpha = interpolation factor
  dispose() {}
}
```

## 4. Cross-system calls (use these, don't import each other)

```js
game.enemies.query(x, z, radius, filter?)   -> array
game.enemies.firstInRange(x, z, radius, filter?)
game.enemies.damage(enemy, amount, 'physical'|'magic'|'true', source)
game.enemies.applyStatus(enemy, { type:'slow'|'stun'|'dot', t, amount, key })
game.combat.spawnProjectile({ kind, from, target, damage, damageType, splash, arc, speed, statuses })
game.combat.spawnDamageNumber(pos, amount, type)
game.vfx.emit(effectName, position, opts)
game.audio.play(soundName, { position })
game.world.heightAt(x, z)        game.world.plotAt(x, z, r)
game.world.mainPath.pointAt(d)   .tangentAt(d)  .headingAt(d)  .projectPoint(x,z)
game.state.addGold(n, reason)    game.state.spendGold(n, reason)
game.renderer.addShake(amount)   game.renderer.worldToScreen(v3)
game.events.on(type, fn)         game.events.emit(type, payload)
```

Events currently emitted: `level:loaded`, `phase:changed`, `gold:changed`,
`lives:changed`, `wave:started`, `wave:allSpawned`, `wave:earlyBonus`,
`enemy:spawned`, `enemy:damaged`, `enemy:died`, `enemy:leaked`, `enemy:attack`,
`unit:died`, `tower:built`, `tower:upgraded`, `tower:sold`, `tower:selected`,
`tower:fired`, `barracks:rally`, `spell:cast`, `spell:targeting`,
`input:plotClicked`, `input:worldClicked`, `input:hoverPlot`, `level:victory`.

## 5. Rendering rules

- Get materials from `game.materials.stylized({...})` / `.overlay({...})`. Do not
  construct raw `MeshStandardMaterial` — shared programs keep draw calls low.
- Colours come from `src/core/Palette.js`. No hardcoded hex in system code.
- Overlay elements (health bars, range rings, floating text) go on **layer 1**
  and use `.overlay()` materials so they stay unlit and unshadowed.
- Anything that can exist in quantity (projectiles, particles, foliage, crowd
  units) must be **pooled and/or instanced**. Per-entity `new Mesh` in a hot path
  is a defect.
- `castShadow` only on things whose shadow reads. Ground clutter should not.

## 5a. WORLD SCALE — measure it, do not compute it

**Targets below are in MEASURED SCREEN PIXELS.** Build your asset, capture
`battle` at 1920x1080, crop, and count pixels. If the measurement is in band,
you are done — regardless of what the world-unit arithmetic says.

### Why the previous version of this section was wrong

It said "1 world unit = 23.5 px" (1080 / viewHeight 46) and gave world-unit
bands. That ignored foreshortening, and three lanes independently measured the
error before anyone caught it. Under an orthographic camera pitched θ above the
horizontal, a world-space **vertical** edge is compressed onto the screen by
`cos θ`, while an object's ground **depth** contributes via `sin θ`:

```
screen_px(h, d) ≈ (h·cos θ + d·sin θ) · H / viewHeight
θ = 53°, H = 1080, viewHeight = 46  →  ≈ 14.1·h + 18.8·d
```

Two consequences that broke round 1:

1. A "2.0-unit" enemy is not 47 px tall. A slim 2.0-tall, 0.7-deep goblin lands
   at ~39 px. Height alone under-delivers by ~20%.
2. **Depth contributes more than height does.** A tower is deep, an enemy is not,
   so towers gain far more apparent height from their footprint. Every lane sat
   legally inside the old world-unit bands and still produced a 3.1–3.5:1
   tower:trash ratio against a stated 2.5:1. Those two numbers were never
   simultaneously satisfiable. **The pixel bands are the real spec; the formula
   is a sizing aid for your first guess only.**

### Targets — measured on a `battle` capture at 1920x1080

| Actor | Height px | Width px |
|---|---|---|
| Trash enemy (goblin, wolf) | **40–55** | — |
| Barracks soldier | **45–55** (same band as trash — the duel must read as a fair fight) | — |
| Ranged / caster enemy | **50–60** | — |
| Hero | **65–85** | ≤ 1.4x its own height |
| Elite / mini-boss | **90–140** | — |
| Boss | **200–350** | must not exceed 2x a tower |
| **Tower (all families)** | **100–140** | **95–130** |
| Build plot pad | ~100 x ~50 ellipse | |
| Health bar | 4–5 tall | 32–46 |

**Tower:trash height ratio: 2.4–2.8 : 1, measured in pixels.** This ratio and the
absolute bands are both binding. If you cannot satisfy both, say so in your
report rather than silently picking one.

**Tower aspect ratio: width/height 0.95–1.15.** Measured directly off kr-11, a
real Kingdom Rush archer tower is 102 px wide x 95 px tall — *wider than it is
tall*. Towers that come out at 0.6 read as chess pieces, not fortifications.
This was the single largest contributor to losing the round-1 blind A/B.

### Camera

The shipping battle camera is `viewHeight = 46`. A level's `cameraHome` must not
override it with a different value — `greenfields` used 47 and put every
measurement in the game 2% out. If the playfield does not fit, change the level,
not the camera.

Camera rules, non-negotiable (bible 1.3): **no player zoom, no camera rotation,
ever.** `__GAME__.setCamera()` may pose the camera for capture — that is a debug
path, not a player one.

### Value and saturation ordering — cross-lane, binding

Measured on `battle-noui`, our terrain is fully saturated (S=100) while towers
sit at S=37 and enemies at S=68; towers measure median V42–47 against grass at
V57. **Kingdom Rush inverts both of these**: the ground is the mid-saturation
*field*, and actors are the lightest, most saturated things standing on it.

- Terrain saturation ceiling: **S ≤ 82**.
- Actors must be **more saturated and higher value than the ground they stand on.**
- **Shadow floor: V ≥ 22.** Bible 3.2 — shadow is never black. Our boss currently
  bottoms out at V3.

No single lane can fix this alone; it is arbitrated by the render lane and every
other lane builds to it.

Silhouette test (bible 4.2): render your asset as a pure black blob at 40 px. If
you cannot name its family, redo it. One dominant gesture per actor — archer =
tall narrow tapered column; barracks = squat wide dome **with a flag**; mage =
column with a floating glowing crystal; artillery = wide low mass **with a
protruding barrel**.

Camera rules, non-negotiable (bible 1.3): **no player zoom, no camera rotation,
ever.** The playfield fills the frame; chrome is under 9% of screen area.
`__GAME__.setCamera()` may pose the camera for capture — that is a debug path.

## 6. Performance budget (enforced by the perf critic)

At 1920x1080 in the `battle-heavy` scenario:
- **p95 frame time ≤ 16.6 ms**, p99 ≤ 22 ms
- **draw calls ≤ 450** (raised from 350: that number was set when a "battle"
  frame held zero enemies. A real 30-enemy frame costs ~342 on its own. We have
  the headroom — p95 is 8.9 ms and triangles are at 45% of budget — and spending
  it on a frame that actually looks like Kingdom Rush is the right trade.)
- **triangles ≤ 1.2 M**
- No GC sawtooth: zero per-frame allocation in `fixedUpdate`/`render` hot paths.

Check with `__GAME__.profile(4)` in the console or via the harness.

## 7. Capture & grading loop

```bash
npm run shot -- --scenario=battle --advance=8 --out=shots/x.png --w=1920 --h=1080
npm run shot -- --manifest=tools/shots/default.json --outdir=shots/   # batch, faster
```

The harness **exits non-zero if the page logged any error** — a red build is an
automatic fail regardless of how the frame looks. Run it before you report done.

Add a scenario to `src/game/scenarios.js` for every feature you build, or the
critics cannot see your work.

## 8. Style ground truth

`docs/STYLE_BIBLE.md` — derived from real Kingdom Rush screenshots in
`reference/`. When the bible and your taste disagree, the bible wins.

Read the reference images directly (the Read tool displays them). Do not guess
at what Kingdom Rush looks like.
