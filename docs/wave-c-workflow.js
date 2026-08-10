export const meta = {
  name: 'kr-wave-c',
  description: 'Fix the cross-lane value inversion, faces, UI chrome, combat density and playfield framing',
  phases: [
    { title: 'Arbitrate', detail: 'render lane sets the global value/saturation law first' },
    { title: 'Build', detail: 'world / ui / combat / enemies / units / audio build to it' },
    { title: 'Critique', detail: 'harsh blind A/B grading vs real Kingdom Rush' },
    { title: 'Fix', detail: 'address findings, re-grade' },
    { title: 'Report', detail: 'whole-frame blind A/B and honest synthesis' },
  ],
};

const ROOT = '/Users/ianroybal/kingdomrush-game';

const PREAMBLE = `
You are working in ${ROOT}, a Three.js Kingdom Rush-quality tower defense game.
This is WAVE C. Two previous waves built the environment and the actor models.

BEFORE YOU WRITE ANY CODE, in this order:
1. Read ${ROOT}/docs/CONTRACT.md. Section 5a WAS REWRITTEN THIS WAVE and section
   6 changed — do not work from any memory of it. Targets are now in MEASURED
   SCREEN PIXELS, there is a binding cross-lane value/saturation ordering, and
   the draw budget is 450.
2. Read ${ROOT}/docs/STYLE_BIBLE.md — ground truth, derived from real Kingdom
   Rush screenshots with sampled colours. If your taste disagrees with it, it wins.
3. LOOK at the reference screenshots with the Read tool (it displays images).
   Do not build from memory of what Kingdom Rush looks like.
4. LOOK at where we actually are: Read ${ROOT}/shots/postfix/battle.png and
   battle-noui.png. That is the current game.

WHAT HAPPENED IN WAVE B — read this, it changes what you should work on:
Four lanes (towers, enemies, units, vfx) built models and animation and were
graded twice each by blind critics. Final scores: towers 58, units 48, enemies
38, vfx 38. Every one of the eight blind A/B sheets picked Kingdom Rush, most
"without hesitation". Model quality was NOT the main reason. The main reasons
were cross-lane and nobody owned them:
  - The primary grading frame contained ZERO enemies (fixed this wave — the
    battle scenario now places 30 enemies and asserts on it).
  - Global value/saturation is inverted: terrain is at FULL saturation (S=100)
    while towers sit at S=37 and enemies at S=68, and towers measure median V42-47
    against grass at V57. Buildings and threats are darker than the lawn. In
    Kingdom Rush the ground is the field and the actors are the brightest, most
    saturated things on it.
  - Nothing in the game has a FACE. Seven friendly archetypes, eight enemy types,
    a hero and a boss: zero eyes, zero mouths. Critics called this the dominant
    "not Kingdom Rush" tell at every zoom level.
  - A UI panel was stuck open across four manifest shots, occluding gameplay in
    every frame every critic graded.

HARD RULES:
- Never call Math.random(). Use game.rng / game.rng.fork(salt). Never read
  performance.now() or Date.now() for anything visible — use game.time().
- Gameplay state mutates only in fixedUpdate(dt). render(alpha) is presentation only.
- Orthographic camera, 53 degrees, viewHeight 46. No zoom, no rotation, ever.
- Materials via game.materials.stylized()/.overlay(). Colours from Palette.js.
- Pool and instance anything that appears more than ~8 times.

CAPTURE YOUR WORK:
  cd ${ROOT} && node tools/shot.mjs --manifest=tools/shots/default.json --outdir=shots/<dir>/
  cd ${ROOT} && node tools/shot.mjs --scenario=<name> --advance=<sec> --out=shots/<f>.png --w=1920 --h=1080
Free port is picked automatically; safe to run while other agents work. EXITS
NON-ZERO on any page error. Run it after every meaningful change and Read the PNG.

If the harness reports an error in a file OUTSIDE your lane, another agent is
mid-edit. Wait ~30s and retry. Do NOT fix other lanes' files — report it as a
NEEDS-<lane>: line instead.

Finish by running the harness clean and Reading your own screenshots.
`;

// The render lane runs FIRST and alone: it sets the colour law the other six
// lanes have to build against. Running it concurrently would have six lanes
// chasing a moving target.
const ARBITER = `${PREAMBLE}

YOU ARE THE RENDER LANE and you are running BEFORE every other lane this wave,
because you are arbitrating a decision all of them depend on. You own
src/render/** and src/core/Palette.js.

Three separate lanes filed the same NEEDS-render finding across two rounds and it
is still unfixed. It is now the highest-leverage defect in the project.

1. FIX THE VALUE INVERSION. Measured on shots/postfix/battle-noui.png: grass
   median V57 at S=100 (full saturation); archer tower median V47 with a 10th
   percentile of 15; mage tower V42 p10 17; the warlord boss V25 with a p10 of
   THREE. Kingdom Rush's towers measure median V48-56 with a p10 floor of 22-34.
   Our buildings and our boss are darker than the grass they stand on. The
   towers lane documented authoring a light warm masonry ramp (#A89B8E ->
   #E8E4C8) and the shipping frame does not show it — something in the stylized
   shader is crushing camera-facing walls toward black under the 53-degree
   pitch. Find it and fix it. CONTRACT 5a now sets a binding shadow floor of
   V >= 22; bible 3.2 says shadow is never black.

2. FIX THE SATURATION INVERSION. Terrain is at S=100 and out-shouts every
   character in frame. CONTRACT 5a caps terrain at S <= 82 and requires actors to
   be more saturated and higher-value than the ground. You own Palette.js, so the
   terrain ramp is partly yours — but greenfields.js carries its own biome paint
   block (world lane). Fix what is yours, and emit a precise NEEDS-world: line
   listing the exact hex values the world lane must change. The world lane runs
   after you and will be told to honour it.

3. Then, and only then, the rest of your original brief that is still open:
   contact AO so actors sit in the world, bloom discipline (only genuine
   emissives), and the selective ink pass — the vfx lane reported the terrain ink
   compositing OVER layer-1 particles because GBuffer.js renders LAYER0 only and
   the ink resolves after the particle draw. Fix that ordering.

Your deliverable includes a short, unambiguous COLOUR LAW that the other six
lanes will be handed verbatim: the value band and saturation band for terrain,
buildings, friendly actors, enemy actors, and VFX. State it as numbers. Six
agents are going to build against it, so be decisive rather than hedging.

Do not touch terrain geometry, props, models, UI or particles.`;

const LANES = [
  {
    key: 'world',
    label: 'world',
    owns: 'src/world/**',
    ours: 'battle-noui',
    ref: 'reference/kr-01-alliance-jungle-battle.jpg',
    ref2: 'reference/kr-11-origins-hedgemaze-many-towers.jpg',
    brief: `
YOUR LANE: the environment. You own src/world/**. Your previous pass was good —
the terrain, path, water and scatter are the best-looking part of the game and a
critic called our panel "the prettier one in isolation". The problem is that it
"read as a level-select map, not a battle".

1. FRAMING. The playfield is a diorama viewed from far enough out that the whole
   island fits with a wide dead-ocean margin — roughly 15% of the frame is empty
   water. Kingdom Rush packs comparable content into a much tighter crop, with
   foreground occluders (canopy, cliffs, architecture) framing the screen edges
   so you feel INSIDE a place rather than above a model of one. Tighten it:
   shorten the lane, cut the number of build plots (16 is too many and empty
   plots read as unfinished), push the playfield out to the frame edges, and add
   biome framing at the borders. Compare shots/postfix/battle-noui.png against
   reference/kr-01 and reference/kr-11 side by side and close that gap.

2. cameraHome MUST be viewHeight 46. It is currently 47, which puts every
   measurement in the game 2% out (CONTRACT 5a). If the playfield does not fit at
   46, change the playfield, not the camera.

3. TERRAIN SATURATION. Grass is at S=100 and out-shouts every actor. CONTRACT 5a
   caps terrain at S <= 82. The render lane ran before you and its report contains
   a COLOUR LAW plus an explicit NEEDS-world list of hex values — honour it. The
   biome paint block in src/world/levels/greenfields.js is yours to change.

4. Empty build plots are large pale high-contrast discs and there are 16 of them.
   In the reference they are subtler until hovered. Reduce count, reduce contrast.

Do not touch materials, lighting, post, models, UI or particles.`,
  },

  {
    key: 'ui',
    label: 'ui',
    owns: 'src/ui/**, the #ui-root DOM subtree, and the index.html <style> block',
    ours: 'ui-hud',
    ref: 'reference/kr-06-vengeance-farmland-classic-hud.jpg',
    ref2: 'reference/kr-15-tower-upgrade-panel-sell.jpg',
    brief: `
YOUR LANE: all HUD and menu chrome. You own src/ui/**, the #ui-root DOM subtree
and the index.html <style> block.

FIRST, A BUG, and fix it before anything else: a tower upgrade panel
("Sharpshooters" / "Musketeer Garrison" / "Ranger Hideout") is STUCK OPEN across
multiple manifest shots including battle, battle-heavy, ui-hud and vfx-spell. It
occluded roughly 20% of the frame in every screenshot every critic graded in wave
B, including the second enemy lane. Reproduce it with
  node tools/shot.mjs --scenario=battle --advance=0 --out=shots/ui-bug.png --w=1920 --h=1080
and make the panel close when nothing is selected. This is corrupting other
lanes' grading frames, so it is urgent, not cosmetic.

Then the actual lane work. The HUD appears in 100% of frames and is currently the
most obviously programmer-authored thing on screen. Everything is flat
border-radius rectangles with a thin gold rule.

1. PANEL CHROME. Look at kr-15 and kr-14. Kingdom Rush's panels are carved wood
   and stone with gold corner bosses, bevelled edges, a parchment interior and a
   real drop shadow. Ours are CSS boxes. Rebuild the visual language: the top
   resource bar, the tower upgrade panel, the sell button, the wave counter, the
   call-wave button, the spell buttons and the victory card.

2. THE BUILD RADIAL. kr-14 is the reference: four large segments radiating from
   the plot, each with a big bright saturated icon, a cost, and a clear hover
   state. Ours is four ~56px dark-brown discs at low contrast against grass —
   they nearly vanish. Icons should be ~90px and read instantly.

3. ICONOGRAPHY. Every tower family, tier, specialisation and ability needs a
   distinct readable icon. They are currently text or flat glyphs. These are
   drawn constantly and at small size, so silhouette matters more than detail.

4. TYPOGRAPHY AND NUMBERS. Gold counts, lives, wave number and damage readouts
   need a consistent weight, an outline so they read over any background, and
   proper hierarchy. Bible section 5 has the HUD anatomy.

5. Chrome must stay under 9% of screen area (bible 1.3) — Kingdom Rush's HUD is
   remarkably small for how much it conveys. Do not solve readability by making
   things bigger; solve it with contrast and outlines.

Do not touch anything in src/game, src/render, src/world or src/vfx.`,
  },

  {
    key: 'combat',
    label: 'combat',
    owns: 'src/game/combat/**',
    ours: 'battle-noui',
    ref: 'reference/kr-01-alliance-jungle-battle.jpg',
    ref2: 'reference/kr-04-alliance-swamp-artillery-kboom.jpg',
    brief: `
YOUR LANE: projectiles, damage resolution and damage numbers. You own
src/game/combat/**.

THE HEADLINE PROBLEM: across all twelve manifest captures, with eight towers
nominally firing at thirty enemies, the number of projectiles visible in flight
was ONE. Combat currently has almost no visual evidence that it is happening.
Count the ordnance in the air in reference/kr-01 and reference/kr-04 — arrows,
cannonballs, magic bolts, all mid-arc, all clearly readable. That density is a
huge part of why a Kingdom Rush frame feels alive.

1. GET ORDNANCE IN THE AIR. Raise effective fire rates and, more importantly,
   make flight times long enough that shots are actually visible in a frozen
   frame. An arrow that teleports to its target in 60ms is invisible. Give every
   projectile a real arcing body with a readable silhouette, correct orientation
   along its trajectory, and a trail (request trail visuals from game.vfx.emit —
   the vfx lane owns the particles, you own the projectile body and its motion).

2. PROJECTILE VARIETY per tower family: arrow, musket ball with smoke, magic bolt
   with a glowing core, mortar shell on a high lob with a visible shadow tracking
   it across the ground. The ground shadow under an arcing shell is what sells
   the arc.

3. DAMAGE NUMBERS. The vfx lane's damage banners (KROOM!/BLAST!) were praised as
   genuinely close to the reference, but the numeric damage readouts next to them
   are thin unoutlined yellow glyphs in a completely different visual style. Make
   them consistent: heavy, outlined, scaled by hit magnitude, colour-coded by
   damage type, with a proper pop-and-fade arc.

4. IMPACT TIMING. Damage should land when the projectile visibly arrives, not
   when it is fired. If that is not already true, fix it — it is the difference
   between combat that reads as connected and combat that reads as decoupled.

5. Keep it pooled and deterministic. battle-heavy must stay inside the 450 draw
   budget with a full sky of ordnance.

Do not touch towers, enemies, units, particles or UI.`,
  },

  {
    key: 'enemies',
    label: 'enemies',
    owns: 'src/game/enemies/**',
    ours: 'closeup-enemies',
    ref: 'reference/kr-01-alliance-jungle-battle.jpg',
    ref2: 'reference/kr-12-genesis-library-gardens-blocking.jpg',
    brief: `
YOUR LANE: enemy models, animation and death. You own src/game/enemies/**. This is
round 3. Your models improved a lot in wave B (score 34 -> 38) and the underlying
rig work is good. Three things are still costing you, in order:

1. FACES. No enemy has a face. Not one. No eyes, no mouth, no brow, no tusks
   reading as tusks. A critic called this "the dominant not-Kingdom-Rush tell at
   every zoom level", and it has survived two rounds untouched. At 45px a Kingdom
   Rush goblin still resolves two eyes and a mouth — that is why its characters
   read as characters and ours read as mannequins. Look at reference/kr-01 and
   kr-12 up close. Give every one of the eight types plus the boss a real face
   that reads at 40-55px: high-contrast eye shapes with a dark socket, a mouth,
   species-appropriate brow and jaw. This is the single highest-value thing you
   can do this round.

2. HUE SEPARATION FROM THE BIOME. Goblin, orc, shieldbearer and troll are all
   olive/mid-green standing on bright green grass. Bible 2.2 requires enemies to
   carry a hue foreign to the biome — the reference solves this exact problem with
   pink-skinned pigs and purple-armoured orcs. Also honour the render lane's
   COLOUR LAW from earlier this wave: actors must be more saturated and higher
   value than the ground (CONTRACT 5a).

3. THE BOSS IS A GUNDAM. The warlord is black and dark-red hard-edged box armour
   with rectangular pedestal boots and flat-black shoulder panels. There is
   nothing orcish about it, it is the darkest object in the frame at median V25
   with a p10 of 3, and at ~305px it is 2.3x a tower and occludes build plots and
   the tower it is attacking. Redesign it: organic, orcish, readable, lighter in
   value, and no taller than 2x a tower (CONTRACT 5a).

4. DEPTH SEPARATION IN CROWDS. Three enemies together become mud — a shaman
   renders on top of a troll's head, contact shadows merge into one grey smear
   wider than any actor. Individually fine, collectively unreadable. Add depth
   sorting, tighter contact shadows, and enough silhouette contrast between
   adjacent types that a clot still reads as individuals.

Do not touch materials, lighting, post, terrain, towers, units or particles.`,
  },

  {
    key: 'units',
    label: 'units + hero',
    owns: 'src/game/units/** and src/game/spells/**',
    ours: 'battle-noui',
    ref: 'reference/kr-12-genesis-library-gardens-blocking.jpg',
    ref2: 'reference/kr-01-alliance-jungle-battle.jpg',
    brief: `
YOUR LANE: barracks soldiers, the blocking duel, the hero, and spells. You own
src/game/units/** and src/game/spells/**. Round 3. Your rig and duel choreography
are genuinely good (48/100, up from 42). What is still costing you:

1. FACES. Every head in your roster — militia, footman, knight, paladin,
   barbarian, conscript, hero — is a bare untextured dome or cylinder. The
   barbarian is a grey hemisphere over a flesh chin; the hero is a grey bucket
   with a black slot. Bible 1.2: you see faces and chests in every reference
   frame, and that is why Kingdom Rush characters read as characters. Give every
   archetype a face that resolves at 45px, and give the hero one that resolves at
   75px with real personality. Highest-value item this round.

2. SOLDIERS STILL STACK INTO AN UNREADABLE COLUMN. Three rallied soldiers merge
   into one ~40x95px blue-grey stripe. This destroys the 1:1 duel read that bible
   8.3 calls the defining mechanic of the whole genre. Spread the rally formation,
   stagger depth, and make sure three soldiers at a rally point read as three
   people.

3. THE UNITS AND TOWERS LANES SHARE A PALETTE. Barracks soldiers are steel-blue
   and cream-white; archer and barracks towers are steel-blue accents on
   cream-white masonry. A friendly standing next to its own barracks disappears
   into it. Differentiate — the actors should be the saturated, high-value
   elements and the architecture the field (render lane's COLOUR LAW, CONTRACT 5a).

4. THE HERO SILHOUETTE. At 54px wide against 89px tall the cape makes it read as
   a bell or a tent, not a knight. It also frequently shows us its back, which
   bible 1.2 forbids categorically — clamp the facing so the hero is always at
   least three-quarters toward camera. Rebuild the silhouette so the 40px
   black-blob test returns "hero knight": visible shoulders, legs, a weapon
   breaking the outline, a cape that flares rather than swallows.

5. Reinforcements still summons with no rune circle and no arrival pop; the
   whirlwind ultimate is a thin gold ground ring. Request real visuals from
   game.vfx.emit.

Do not touch materials, lighting, post, terrain, towers, enemies or particles.`,
  },
];

const CRITIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['blindVerdict', 'confidence', 'score', 'shipIt', 'findings', 'summary'],
  properties: {
    blindVerdict: { type: 'string', enum: ['LEFT', 'RIGHT'] },
    confidence: { type: 'string', enum: ['obvious', 'clear', 'marginal'] },
    score: { type: 'integer', minimum: 0, maximum: 100 },
    shipIt: { type: 'boolean' },
    oursWasWhichPanel: { type: 'string', description: 'After unblinding: which panel was ours, and whether your blind pick was ours' },
    scaleCheck: { type: 'string', description: 'Measured pixel dimensions vs CONTRACT 5a bands, including the tower:trash ratio' },
    colourCheck: { type: 'string', description: 'Measured median V and S for terrain, towers, friendly actors and enemy actors, vs the CONTRACT 5a ordering (terrain S<=82, shadow V>=22, actors brighter and more saturated than ground)' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'issue', 'fix'],
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          issue: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
    summary: { type: 'string' },
  },
};

function criticPrompt(lane, round) {
  const dir = `shots/c${round}-${lane.key}`;
  return `${PREAMBLE}

YOU ARE THE CRITIC for the "${lane.label}" lane, wave C round ${round}. You are
NOT the builder and you did not write this code. Be BRUTAL. A generous grade
produces a mediocre game.

The bar: "would a player, shown this next to Kingdom Rush 5, be unable to tell
which is the professional product?" Say exactly why not, in terms the builder can act on.

STEP 1 — CAPTURE.
  cd ${ROOT} && node tools/shot.mjs --manifest=tools/shots/default.json --outdir=${dir}/
Non-zero exit means broken. If the failing file is in ${lane.owns}, that is a
BLOCKER: score <= 20, shipIt false, stop. If it belongs to another lane, wait 30s
and retry once.

Note: the battle scenario now asserts it contains at least 12 enemies and throws
otherwise. If you see that error, report it — it means a lane broke enemy spawning.

STEP 2 — LOOK. Read every PNG. Actually look at them, one at a time.

STEP 3 — MEASURE. Two measurements are mandatory and both go in the schema.
  (a) scaleCheck — measure, in pixels, a tower and a trash enemy in ${dir}/battle.png
      against CONTRACT 5a's bands (tower 100-140 tall / 95-130 wide, trash 40-55,
      ratio 2.4-2.8:1, tower aspect w/h 0.95-1.15). Report actual numbers.
  (b) colourCheck — sample median V and S over regions of ${dir}/battle-noui.png
      for terrain, a tower, a friendly unit and an enemy. CONTRACT 5a requires
      terrain S <= 82, a shadow floor of V >= 22, and actors brighter AND more
      saturated than the ground they stand on. Report actual numbers. This
      ordering was inverted for two entire waves; verify it is fixed.
Anything out of band by more than 20% is a blocker regardless of how pretty it is.

STEP 4 — BLIND A/B.
  cd ${ROOT} && node tools/compare.mjs --ours=${dir}/${lane.ours}.png \\
      --ref=${lane.ref} \\
      --out=compare/${lane.key}-c${round}.png --key=compare/.keys/${lane.key}-c${round}.json \\
      --seed=${lane.key}-c${round}-wavec
DO NOT read anything under compare/.keys/ before deciding. Read ONLY the sheet,
decide which panel is the better-looking game, commit it as blindVerdict. Second
sheet against ${lane.ref2} with seed ${lane.key}-c${round}-b; factor it in.

STEP 5 — UNBLIND, only after deciding:
  node tools/compare.mjs --unblind=compare/.keys/${lane.key}-c${round}.json --verdict=<LEFT|RIGHT>
Report in oursWasWhichPanel. Do NOT revise blindVerdict.

STEP 6 — GRADE against docs/STYLE_BIBLE.md, section by section, specifically and
quantitatively. Vague criticism is useless criticism.

Scoring — be strict:
  0-30 prototype  31-55 hobby  56-75 good indie  76-88 strong but distinguishable
  89-100 genuinely indistinguishable from Kingdom Rush
shipIt false unless score >= 88.

Findings ordered blocker -> major -> minor, each with a concrete fix.`;
}

function fixPrompt(lane, critique, round) {
  return `${PREAMBLE}

YOU ARE THE BUILDER for the "${lane.label}" lane (you own ${lane.owns}), wave C round ${round}.

A harsh critic graded the previous round ${critique.score}/100 (shipIt=${critique.shipIt}):

"${critique.summary}"

Scale measurement: ${critique.scaleCheck || '(not reported)'}

Colour measurement: ${critique.colourCheck || '(not reported)'}

FINDINGS — fix every blocker and every major, not a selection:
${critique.findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.issue}
   FIX: ${f.fix}`).join('\n')}

Your lane brief, still in force:
${lane.brief}

Re-run the harness and Read your own screenshots to confirm you improved the
specific thing the critic named — do not assume an edit worked. Do not report
done until the harness exits clean.`;
}

// ------------------------------------------------------------------ run

const MAX_ROUNDS = 2;
const PASS_SCORE = 88;

phase('Arbitrate');
log('Render lane runs alone first — it sets the colour law the other lanes build against');

const colourLaw = await agent(ARBITER, { label: 'arbiter:render', phase: 'Arbitrate', effort: 'high' });

phase('Build');
log(`Colour law set. Fanning out ${LANES.length} lanes: ${LANES.map((l) => l.key).join(', ')}`);

// Audio has no visual output, so it gets a single build pass and no critic loop —
// a screenshot critic cannot grade it and spending four agents pretending
// otherwise would be theatre.
const audio = agent(`${PREAMBLE}

YOU ARE THE AUDIO LANE. You own src/audio/**. Nothing exists yet.

Kingdom Rush's animation reads as weighty largely because everything LANDS with a
sound. Ours currently reads as floaty partly because nothing does. Impact audio
buys more perceived weight per hour of work than another round of animation.

Build a real audio system: pooled WebAudio sources, a small deterministic
synthesis layer or procedurally-generated buffers (no external asset downloads),
distance attenuation from game.renderer.worldToScreen, per-category volume buses,
and graceful no-op when the AudioContext is suspended (the capture harness runs
headless with no user gesture — audio must never throw there, and must never
block or slow a capture).

Priority order — the impact layer first:
1. Per-hit: arrow thwack, musket crack, magic zap, mortar boom, melee clang.
2. Enemy death per family, tower build, tower upgrade, gold pickup.
3. Wave start horn, life lost, victory and defeat stingers.
4. Ambient bed and a light music loop, both duckable.
5. UI: button press, panel open/close, invalid action.

Wire via game.audio.play(name, { position }). The event names already emitted are
listed in CONTRACT.md section 4 — subscribe to those rather than asking other
lanes to call you.

Verify: the full manifest capture must still exit clean and must not slow down.`, { label: 'build:audio', phase: 'Build' });

const results = await pipeline(
  LANES,

  (lane) => agent(
    `${PREAMBLE}\n${lane.brief}\n\n---\nTHE RENDER LANE'S COLOUR LAW, arbitrated earlier this wave. Build to it:\n\n${colourLaw}\n---\n\nYour output is graded against real Kingdom Rush screenshots by a deliberately harsh critic doing a blind side-by-side. Aim well past "reasonable".`,
    { label: `build:${lane.key}`, phase: 'Build' },
  ),

  async (buildReport, lane) => {
    const history = [];
    let round = 1;
    let critique = null;

    while (round <= MAX_ROUNDS) {
      critique = await agent(criticPrompt(lane, round), {
        label: `critic:${lane.key}#${round}`,
        phase: 'Critique',
        schema: CRITIC_SCHEMA,
        effort: 'high',
      });
      if (!critique) { log(`${lane.key}: critic round ${round} died; stopping`); break; }

      history.push({
        round, score: critique.score, shipIt: critique.shipIt,
        blindVerdict: critique.blindVerdict, confidence: critique.confidence,
        unblind: critique.oursWasWhichPanel,
        scaleCheck: critique.scaleCheck, colourCheck: critique.colourCheck,
        summary: critique.summary,
        blockers: critique.findings.filter((f) => f.severity === 'blocker').length,
        majors: critique.findings.filter((f) => f.severity === 'major').length,
      });

      log(`${lane.key} c${round}: ${critique.score}/100 shipIt=${critique.shipIt} blindPick=${critique.blindVerdict} (${critique.oursWasWhichPanel || '?'})`);

      if (critique.score >= PASS_SCORE && critique.shipIt) { log(`${lane.key}: PASSED at round ${round}`); break; }
      if (round === MAX_ROUNDS) { log(`${lane.key}: hit round cap at ${critique.score}`); break; }

      await agent(fixPrompt(lane, critique, round + 1), { label: `fix:${lane.key}#${round + 1}`, phase: 'Fix' });
      round++;
    }
    return { lane: lane.key, history, final: critique };
  },
);

const audioReport = await audio;

phase('Report');

const clean = results.filter(Boolean);

const summary = await agent(`You are summarising wave C of a multi-agent build of a Three.js Kingdom Rush
clone at ${ROOT}. This wave fixed the global colour law (render, ran first),
then world/ui/combat/enemies/units in parallel with blind-A/B critic loops, plus
an ungraded audio lane.

Per-lane critique histories (JSON):
${JSON.stringify(clean.map((r) => ({ lane: r.lane, history: r.history })), null, 2)}

Audio lane report:
${audioReport}

Do these, in order:
1. Verify the build: cd ${ROOT} && npx esbuild src/main.js --bundle --format=esm --outfile=/dev/null '--external:three' '--external:three/addons/*'
2. Capture: cd ${ROOT} && node tools/shot.mjs --manifest=tools/shots/default.json --outdir=shots/final-wavec/
3. Read every screenshot.
4. Whole-frame blind A/B: compare shots/final-wavec/battle-noui.png against
   reference/kr-01-alliance-jungle-battle.jpg (seed wavec-wholeframe), decide
   BEFORE unblinding, then unblind and report honestly whether we won. Do a
   second against reference/kr-06 (seed wavec-wholeframe-b).
5. Report draws/tris/frame timing from the capture report against CONTRACT 6
   (<=450 draws, <=1.2M tris, p95 <=16.6ms).
6. Verify the two defects that poisoned wave B are actually gone: (a) does
   battle.png contain 25+ enemies, and (b) is the value/saturation ordering from
   CONTRACT 5a now correct — measure and state the numbers.

Then write a blunt assessment:
- What genuinely improved, with measurements.
- What is still short of Kingdom Rush, ranked by how much it costs us in the A/B.
- Cross-lane integration problems only visible in the combined frame.
- The single highest-leverage remaining item overall, and your honest overall
  score out of 100 against Kingdom Rush.

Do not claim we match Kingdom Rush if we do not.`, { label: 'synthesis', phase: 'Report', effort: 'high' });

return { colourLaw, lanes: clean.map((r) => ({ lane: r.lane, history: r.history })), audio: audioReport, summary };
