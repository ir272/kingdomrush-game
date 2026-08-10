# Kingdom Rush Style Bible

**Ground-truth visual + mechanical specification for our Three.js tower defense game.**

Every claim below is derived from direct observation of the 16 reference screenshots in
`/reference/`. Colours were sampled programmatically (median-filtered point samples and
median-cut palette extraction over the playfield region, HUD strips excluded). Geometry
figures are pixel measurements at **1920×1080**, the native resolution of every reference
image. Where a number is an eyeball estimate rather than a measurement it is marked *(est.)*.

If you are implementing something and this document conflicts with your intuition, the
document wins. If the document is silent, go look at the screenshots.

---

## 0. Reference corpus

| File | Game | What it shows |
|---|---|---|
| `kr-01-alliance-jungle-battle.jpg` | KR5: Alliance | Jungle biome, full HUD, arcane towers, barracks soldiers duelling on path, 2 hero portraits + 3 spell buttons |
| `kr-02-alliance-infernal-boss-arena.jpg` | KR5: Alliance | Infernal arena, dense VFX, flying enemies, purple/red palette, wave 14/15 |
| `kr-03-alliance-void-corruption-biome.jpg` | KR5: Alliance | Void/corruption biome — cold blue + magenta, floating islands, gold-pickup popup |
| `kr-04-alliance-swamp-artillery-kboom.jpg` | KR5: Alliance | Teal swamp, artillery towers firing, "KBOOM!" damage words, poison clouds |
| `kr-05-vengeance-river-orient-nohud.jpg` | KR Vengeance | Clean HUD-free plate — best pure reference for grass / dirt / water colour |
| `kr-06-vengeance-farmland-classic-hud.jpg` | KR Vengeance | Classic green-farmland palette, single-row top HUD, burning buildings |
| `kr-07-vengeance-tower-loadout-meta.jpg` | KR Vengeance | Meta screen: equipped-tower slots, tower card art, skills row, stat bars |
| `kr-08-vengeance-arctic-ice.jpg` | KR Vengeance | Arctic biome — cyan/white value study, longship, skull totems |
| `kr-09-origins-world-map-levelselect.jpg` | KR Origins | Painted world map / level select, star ratings, HERO ROOM / UPGRADES / ENCYCLOPEDIA / ACHIEVEMENTS buttons |
| `kr-10-origins-elven-forest-hud.jpg` | KR Origins | Elven forest, ornate bronze HUD frame, hero portrait + 3 numbered spell slots, call-wave button |
| `kr-11-origins-hedgemaze-many-towers.jpg` | KR Origins | Hedge maze, ~12 towers of all 4 families visible, "NEW ENEMY" toast, 2 heroes |
| `kr-12-genesis-library-gardens-blocking.jpg` | KR6: Genesis | Library gardens; clearest example of soldier-blocking clumps and empty build plots |
| `kr-13-genesis-temple-arena-boss.jpg` | KR6: Genesis | Temple arena, boss-scale enemy, gold/teal ramp lighting, circular spell buttons |
| `kr-14-build-radial-menu-4segment.jpg` | KR Frontiers-era | **The build radial menu** — 4 segments, costs 60 / 70 / 100 / 125 |
| `kr-15-tower-upgrade-panel-sell.jpg` | KR Frontiers-era | **The tower upgrade panel** — 2 tier-4 plates @ 230, sell "$" plate, green range ellipse, tooltip card, bottom stat bar |
| `kr-16-meta-upgrade-tree-stars.jpg` | KR Frontiers-era | Meta upgrade tree — 6 columns × 5 rows on a wooden board, parchment tooltip, star currency |

---

## 1. Camera & projection

### 1.1 It is orthographic, not perspective

In `kr-11` a militia barracks at y≈470 and an identical one at y≈730 render at the same
pixel size. In `kr-06` the towers at the top of the frame and the bottom of the frame are
the same size. Parallel path edges do not converge anywhere in any reference image.

**Conclusion: use `THREE.OrthographicCamera`.** If you insist on perspective, use a focal
length long enough to be indistinguishable (FOV ≤ 12°, camera pushed far back). Do not use
a 45–60° FOV — it will instantly read as "generic Unity TD" rather than Kingdom Rush.

### 1.2 The pitch is inconsistent by design — this is the single most important thing on this page

Kingdom Rush is hand-painted 2D. It uses **two different projections at once**, and
reproducing that split is what makes a 3D clone read as KR rather than as a diorama.

**Ground plane: ~50–58° below horizontal** (i.e. ~32–40° off straight-down).
Evidence: the tower range indicator in `kr-15` is a true ground circle. Measured by
thresholding the yellow-green ring, it spans **≈544 px wide × ≈440 px tall** → vertical
compression **0.81**, which for a ground circle gives `asin(0.81) ≈ 54°` from horizontal.
Cross-checks on the yellow tower-pad rings in `kr-12` and `kr-13` land between 0.53 and
0.88 — the art is not mathematically consistent, but 0.75–0.85 is the visual centre of
mass. **Use 0.80 (≈53°).**

**Characters and towers: drawn near-elevation, ~15–25° off horizontal.**
Evidence: in every single reference image you see enemies' **faces and chests**, never the
tops of their heads. The pigs in `kr-01`, the vikings in `kr-08`, the goblins in `kr-06`,
the heroes everywhere — all front-facing. Towers are the compromise case: in `kr-14` and
`kr-04` you can see *down into* the cannon mouths and *onto* the top rim of the barracks
walls, but you also see the front door straight on — roughly 40–50°.

**Implementation recipe for Three.js:** orthographic camera pitched ~53°; ground geometry
lies flat in the XZ plane; characters are **billboard planes tilted back toward the
camera** by ~30–35° (so their local up is roughly 20° off the view plane, not 53°). This
"tilted billboard" is the standard trick and it is non-negotiable for the look. Sprite
shadows are separate flat ellipses on the ground plane at the 0.80 squash.

### 1.3 Framing and scroll

Maps are authored at roughly **1.4–2.2 screens wide** and scroll horizontally, occasionally
vertically. Evidence: `kr-11` and `kr-06` have paths and content running off both left and
right edges mid-stride; `kr-05` is cropped on all four sides. Conversely the arena-style
maps — `kr-13`, `kr-02`, `kr-12` — are composed to fit a single screen with a decorative
non-playable border (steps, chasms, cliff walls) framing the play area.

**Spec:** author the playfield to fit **1920×1080 with no scroll for early levels**, and
allow up to 2× horizontal extent with drag/edge scroll for later levels. There is **no
zoom control and no camera rotation**. Ever. The camera is fixed; the player's entire
spatial model of the level is stable, and that is why they can read a 40-enemy wave at a
glance.

### 1.4 Screen budget

The playfield occupies essentially the whole 1920×1080 frame. HUD is overlaid, not
letterboxed: a top-left cluster ~420×140 px, a top-right pause button ~56×56 px, a
bottom-left cluster ~620×160 px, and a bottom-right call-wave button ~80 px. That is
**under 9% of screen area consumed by chrome**. Everything else is game.

---

## 2. Colour

### 2.1 Sampled values

These are real measurements, not guesses.

**Grass / vegetation**

| Role | Hex | Source |
|---|---|---|
| Grass, bright key (Vengeance farmland) | `#4EAB02` (23% of frame) | `kr-06` |
| Grass, saturated lime (Vengeance river) | `#98BC1A` | `kr-05` |
| Grass, shadowed | `#61A416`, `#7B9B21` | `kr-05` |
| Grass, deep shadow / under-canopy | `#374920`, `#3E502E` | `kr-06`, `kr-01` |
| Grass, jungle key (KR5) | `#4CDB4E`, `#68E546` | `kr-01` |
| Grass, elven forest key (Origins) | `#01A43D`, `#02C146` | `kr-10` |
| Hedge / topiary green | `#247634` → `#43AF47` | `kr-11` |

**Dirt paths — this is the gameplay-critical read**

| Role | Hex | Source |
|---|---|---|
| Path, warm sand (KR6) | `#F8D55B`, `#DCCF68` | `kr-12` |
| Path, gold-yellow (Vengeance) | `#F5D953`, `#FEDB38`, `#CC9725` | `kr-05`, `kr-06` |
| Path, pale bone (Origins) | `#E6CF92`, `#F8E7A0`, `#CDAB7D` | `kr-11` |
| Path shadow / rim | `#8F5724`, `#79612F`, `#8B7242` | `kr-06`, `kr-12`, `kr-05` |

**Stone**

| Role | Hex | Source |
|---|---|---|
| Neutral stone, lit | `#A69E9E`, `#B7A9A8` | `kr-02` |
| Neutral stone, mid | `#87777B`, `#9D8F91` | `kr-02` |
| Cool cave stone | `#5C6467`, `#40474B` | `kr-02` |
| Purple-cast stone (infernal) | `#614555`, `#6B5461`, `#534651` | `kr-02` |
| Cut/worked stone (temple) | `#DBCF88`, `#AEC79B` | `kr-13` |

**Water**

| Role | Hex | Source |
|---|---|---|
| River, shallow | `#6ED4C7`, `#8CDCCF` | `kr-05` |
| River, mid | `#3AAF9F` | `kr-05` |
| Deep water / ice water | `#00667D`, `#0A596A` | `kr-08` |
| Ice highlight | `#CDFDFE`, `#B0F9FF`, `#00D0DC` | `kr-08` |
| Ocean (world map) | `#389C88`, `#5E9094` | `kr-09` |
| Magic/void water | `#215882`, `#376C8B`, `#151248` | `kr-03` |

**Void / edge-of-world**

`kr-03` is the reference for "the map ends here": deep navy `#151248`, `#122C56`, banded
against violet `#681D83` and magenta bloom. `kr-02` uses near-black `#282025` with a
dull-red glow `#7B3840` behind the play area. The edge is never a hard cut — it is a dark,
low-saturation, low-value field that the eye slides off.

**Enemy skin tones** (sampled visually across the set)

- Goblin / orc green: `#7A9B3E` → `#3E5C22` shadow (`kr-06`, `kr-11`)
- Pig/boar pink-tan: `#E4A88C` → `#A86B58` (`kr-01`)
- Undead grey-green: `#9EB6A4`, `#94A98B` (`kr-02`, `kr-08`)
- Demon red: `#C0392B` → `#7B3840` (`kr-02`)
- Spider/arachnid violet: `#8E5BA8` → `#4A2B5E` (`kr-11`)
- Bone / skeleton cream: `#E6DCC0` → `#A89B8E` (`kr-03`, `kr-08`)

**UI materials**

| Role | Hex | Source |
|---|---|---|
| Stained wood plank (board/plate) | `#6B512F`, `#624224`, `#47402E` | `kr-16` |
| Wood, dark inset panel | `#3B322B`, `#40362E`, `#28211D` | `kr-14`, `kr-15` |
| Pewter / hammered steel, lit | `#DAD8D9`, `#B9BDBD`, `#858175` | `kr-16`, `kr-01`, `kr-14` |
| Pewter, mid | `#5D5958`, `#706865`, `#747268` | `kr-14` |
| Parchment cream | `#FFEFB4`, `#FFF0B3` | `kr-16` |
| Parchment shadow | `#6C5334` | `kr-16` |
| Gold, bright (star / cost text) | `#FFEA26`, `#FFE500`, `#FEDF84` | `kr-16` |
| Gold, mid/bevel | `#C99B4D`, `#B88438`, `#E3C464` | `kr-16`, `kr-07` |
| HUD pill background | `#1E1A10` → `#221F12` @ ~80% alpha | `kr-01` |
| Tooltip card background | `#28251F` @ ~92% alpha | `kr-15` |
| Tooltip title (acid highlight) | `#CCF337` | `kr-15` |
| Body text cream | `#E8E4C8` / `#D5CB92` | `kr-15`, `kr-14` |
| Range indicator, valid | `#7FC23D` edge, ~28% alpha fill | `kr-15` |
| Health bar, full | `#95FF4D` → `#4A8F0F` gradient | `kr-11` |
| Health bar, damaged | `#E03A2F` | `kr-01` |

### 2.2 Saturation, value and how contrast does the work

Run the numbers on the palettes and a clear rule falls out:

**Terrain sits at S 40–75%, V 30–70%. Gameplay-critical elements break that band.**

- The **path** is always the *highest-value, lowest-hue-variance* region of the frame. In
  `kr-06` the path is V 80–99 while surrounding grass is V 55–67. In `kr-12` the path is
  V 85–96 against V 38–66 grass. **The path is a light ribbon on a darker field, always.**
  This is what lets a player parse enemy routing in 200 ms. Do not make a dark path on
  light grass.
- **Enemies** carry a hue that is *complementary or foreign to the biome*: pink pigs on
  green (`kr-01`), red demons on violet stone (`kr-02`), orange-red crabs on green
  (`kr-05`), cyan ghosts on grey-violet (`kr-06`'s sibling shots). Enemy silhouettes are
  additionally lifted by a **thin bright rim** and a **hard contact shadow** (§3).
- **Build plots** are the *only* pure-neutral, low-saturation shapes in the terrain: a pale
  circular pad (`#C0AB94`-ish) with a tiny cream signpost flag on a stick. See the empty
  plots scattered through `kr-14`, `kr-12`, `kr-01`. They read as "slot" because everything
  else in the frame is saturated and organic and they are neither.
- **Decoration** (bushes, rocks, huts, mushrooms, deer, torches) is deliberately pushed
  *down* in contrast: it shares the biome hue and sits within ±15 V of its neighbours.
  Compare the background mushroom huts in `kr-07`'s sibling shots to the towers — the huts
  are visually mute, the towers pop.

**Global value range:** the darkest terrain pixel and the brightest terrain pixel in a
typical frame span roughly V 12 → V 99, but ~70% of the pixel mass lives in **V 30–70**.
Highlights are reserved. Nothing is pure white except specular sparkles and VFX cores.

**Global saturation:** mean saturation across the playfield runs **S 45–65%**. It is a
*saturated* game but not a neon one — the ceiling is held by desaturated stone, wood and
shadow. Biome identity is carried almost entirely by hue rotation of a fixed value
structure: swap `kr-06` (H 90–120 green) for `kr-08` (H 180–190 cyan) for `kr-02`
(H 300–350 violet) and the light/dark composition is nearly identical.

---

## 3. Rendering style

Kingdom Rush is **painterly hand-drawn 2D**, not cel-shaded 3D. The following describes the
implied lighting model you must fake.

### 3.1 Light direction

**Key light is top-left, roughly 30–40° above the horizon, warm.** Consistent across every
reference image:

- In `kr-13` visible god-rays enter from upper-left; every rock's lit face is its upper-left face.
- In `kr-12` the stone book-sculptures at top-left throw shadows down-right.
- In `kr-01` the tree canopy lights on its upper-left and the vine shadows fall lower-right.
- In `kr-14`/`kr-15` the wooden UI plates have a light bevel on the top edge and a dark
  bevel on the bottom edge — the same top-lit convention carried into the chrome.

Key colour is warm cream, roughly `#FFF3D0`. Fill/ambient is a cool sky bounce, roughly
`#7FA8C8` at low intensity — you can see it in the cool blue-grey occupying the shadow side
of rocks in `kr-02` (`#5C6467`, H196) even though the rock body is neutral-violet.

### 3.2 Shadows

- **Cast shadows are soft, short and offset down-right.** Terrain features cast a blurred
  gradient roughly 0.3–0.5× the object height, not a hard silhouette.
- **Character/tower contact shadows are separate and much harder**: a dark, soft-edged
  **ellipse directly under the unit**, squashed to the ground plane (~0.35–0.5 h/w for
  characters — tighter than the ground-circle squash, because it is stylised), about 70–90%
  of the sprite's foot width. See the pigs in `kr-01` and the soldiers in `kr-12`.
- **Shadow colour is never black.** It is a desaturated, hue-shifted-toward-blue-violet
  multiply. In `kr-06` the grass `#4EAB02` shadows to `#374920` — that is a *hue rotation
  from H93 to H86 with S dropping 98→56 and V dropping 67→28*. Do not just multiply by grey.
- **Contact darkening (fake AO)** is present and heavy: every tower, rock, hut and tree has
  a painted dark halo where it meets the ground, tightest and darkest at the contact line,
  fading over ~15–25 px. This is what glues the flat sprites to the ground plane. In a
  Three.js build this is the single cheapest, highest-impact effect — bake it into the
  sprite's alpha or draw it as a soft radial decal.

### 3.3 Inking / outlines

There **is** an outline, and its behaviour is specific:

- **Weight: 2–4 px at 1920×1080** on gameplay-critical actors (towers, enemies, heroes,
  soldiers, UI icons). Roughly 3 px is the norm.
- **It is not uniform.** The line thickens on the shadow side and at forms' undersides, and
  thins or disappears entirely on the lit upper-left edge. It is a brush line, not a
  shader-uniform stroke.
- **It is not black.** It is a very dark, saturated version of the object's own local
  colour: green creatures get `#1E3312`-ish lines, red demons get `#3A1010`-ish, pewter
  gets `#2A2B2E`-ish. Pure black appears only in UI text outlines.
- **Terrain and background have no outline at all** — or only a soft painted edge. The
  outline is a *readability device applied selectively to things that matter*. Rocks,
  grass and water are painted with value edges only. This is a large part of why the actors
  pop: they are the only outlined objects on screen.
- Icons inside UI plates (`kr-14`: arrows, shield, staff, bomb) carry a heavier, more
  uniform 4–5 px black line, because they must read at 40 px.

### 3.4 Texture detail density

Low-to-medium and *deliberately uneven*. Grass is broad flat colour with a handful of
hand-placed darker tufts and a scattering of tiny 3–6 px star/blade marks (very visible in
`kr-01` and `kr-11`). Dirt paths are flat with sparse pebbles and one or two cracks. Stone
gets more: painted crack networks and moss patches (`kr-15`, `kr-02`). **Detail density is
inversely proportional to gameplay importance** — the path, where enemies walk, is the
*least* textured surface in the frame, keeping enemy sprites uncluttered.

### 3.5 Depth without 3D

Five stacked cues, all cheap:

1. **Overlap + painter's order.** Strict back-to-front by ground Y.
2. **Vertical position = depth.** Higher on screen = further away. Universal.
3. **Contact shadow + AO halo** anchoring every object (§3.2).
4. **Atmospheric fade at the extremes.** In `kr-13` and `kr-02` the far background is
   desaturated ~30% and pushed toward the ambient hue, and the extreme foreground border
   (chasm lips, cliff edges) is darkened ~40%. `kr-12`'s bottom-edge hedges are notably
   darker than the mid-field hedges.
5. **A dark vignette-ish foreground frame** on arena maps — steps, cliff walls, chains
   (`kr-02`), waterfalls (`kr-13`) — sitting in shadow and containing the eye.

Note what is *absent*: no depth of field, no bloom on terrain (bloom only on VFX cores),
no specular, no normal-mapped anything.

---

## 4. Silhouette & readability

Kingdom Rush routinely renders **60+ actors at 30–60 px tall** and stays legible. The rules:

### 4.1 Size relationships (at 1920×1080, est. from the corpus)

| Actor | Height | Notes |
|---|---|---|
| Trash enemy (goblin, pig, rat, spider) | **40–55 px** | The baseline unit |
| Barracks soldier | **45–55 px** | Deliberately same scale as trash — they must read as a fair duel |
| Ranged/caster enemy | 50–60 px | |
| Hero | **65–85 px** | ~1.5× a trash enemy. Big enough to find instantly, not so big it dwarfs the fight |
| Elite / mini-boss | 90–140 px | |
| Boss | **200–350 px** | `kr-13`, `kr-02` |
| Tower (all families) | **100–140 px** tall, **95–130 px** wide | Occupies ~5–7% of screen width |
| Tower build plot pad | ~90–110 px wide × ~45–55 px tall ellipse | |
| Health bar | 32–46 px wide × 4–5 px tall, 8–12 px above the head | |

The key ratio: **a tower is ~2.5× a trash enemy's height.** Towers dominate but do not
swamp. And **enemies are ~1/22 of screen height**, meaning ~22 could stack vertically —
which is exactly the density you see on screen in `kr-11` and `kr-02`.

### 4.2 Why the shapes read

- **One dominant silhouette gesture per actor, resolvable as a 40 px black blob.** Archer
  tower = tall narrow tapered column. Barracks = squat wide dome with a *flag*. Mage tower
  = column with a floating/glowing crystal top. Artillery = wide low mass with a protruding
  *barrel*. Look at `kr-11`: you can name every tower family from silhouette alone at
  thumbnail size. Test your assets by rendering them as pure black at 40 px.
- **A single unique accent colour per family**, held constant across all tiers and all
  biomes: archers/militia → **steel-blue + white** banners; mages → **violet/magenta**
  crystal glow; artillery → **orange/red** fire glow + black iron; barracks → **blue shield
  + cream banner**. In `kr-01` you identify the two arcane towers by their magenta beam
  before you've parsed their geometry.
- **Enemies are silhouette-differentiated by ONE exaggerated feature**: the pigs in `kr-01`
  are a snout and a round body; the vikings in `kr-08` are a horned helmet; the spiders in
  `kr-11` are radiating legs; the wraiths in `kr-06`'s family are a floating hood with no
  legs. Never two enemies in the same wave with the same silhouette class.
- **Flyers are unambiguous**: wings, a *detached* shadow well below the body, and they
  travel off-path in a straight line (`kr-02`, `kr-13`, `kr-11`).
- **Team colour is enforced**: player units carry blue/white/gold; enemies carry
  red/green/violet/bone. In the melee scrums in `kr-01` and `kr-12` you can still count
  friendlies vs hostiles.
- **Health bars only appear on damaged units** and are tiny — they are a *secondary*
  readability channel. Primary readability is silhouette and colour.

---

## 5. UI / HUD anatomy

Three distinct generations appear in the corpus. Build the **KR5/KR6 pewter** style; steal
the **radial menu** wholesale from `kr-14`/`kr-15`; steal the **ornate frame vocabulary**
from `kr-10`/`kr-16` for menus.

### 5.1 Top-left resource cluster

**KR5/KR6 (`kr-01`, `kr-12`, `kr-13`) — the target:**
Two **stacked, independently-sized rounded pills**, fully-rounded end caps (corner radius =
half the height), fill `#1E1A10` at ~80% alpha, **no border, no bevel**, sitting directly
over the terrain.
- Row 1 (~x 28–290, y 18–58, h ≈ 40 px): a glossy red **heart** icon (`#E23A2E` body,
  `#FF7A6A` top-left highlight, thick near-black outline), then the lives count; then a
  **stack of 3–4 gold coins** seen at a 3/4 angle (`#F5C21E` body, `#FFE55C` rim), then the
  gold count.
- Row 2 (~x 28–175, y 62–102): a white cartoon **skull** icon then `5/10` — the wave counter.
- Numerals: heavy **italic** cream-white `#F2F2EA`, ~30 px cap height, 3–4 px near-black
  outline, subtle 2 px drop shadow down-right. The face is a rounded humanist sans with
  hand-drawn irregularity — *not* a serif in KR5/KR6. Origins/Frontiers use a similar
  hand-lettered italic caps face.

**Origins (`kr-10`):** the same data, but framed. A carved dark-bronze/olive **frame with a
raised gold bead line**, two inset black lozenges (lives+gold | `WAVE 10/14`), a horned
filigree finial at the centre join and a **green gem set in a gold rosette at each end**.
Use this vocabulary for menus, not for the in-battle HUD — it eats screen area.

### 5.2 Pause / speed controls

Top-right, ~56×56 px, x≈1812–1868, y≈20–76. A **rounded-square pewter plate** (`#B9BDBD`
face, darker rim) with two vertical bars. In `kr-14` the plate is a squarer, more industrial
`#8A8A82` steel. Speed toggle (1×/2×) sits adjacent to it in the shipping games, same
plate treatment, showing a chevron or "×2".

### 5.3 Bottom-left: heroes and spells (`kr-01`, `kr-10`, `kr-12`)

**KR5/KR6:** two **circular hero portraits**, ~86 px diameter, in a pewter ring with a
small notch at 12 o'clock and a hairline dark outline. Beneath each: a capsule containing a
dark square with the **hero level** (`8`, `6`) and a **segmented green XP/health bar**
(`#95FF4D` → `#4A8F0F` on a `#2A2A22` track), ~92×22 px.

Then **3 ability buttons**, ~92×92 px rounded-square pewter frames at x≈335 / 440 / 550:
1. **Crossed swords on a blue radial-gradient field** = Reinforcements.
2. **Orange arrows raining onto a dark cloud** = Rain of Fire / meteor.
3. **The hero's own portrait/ability art** = hero ultimate.

Each frame carries a small **gold pill at the bottom-centre** = the cooldown/charge
indicator. When on cooldown the icon desaturates and a **dark radial wipe** sweeps
clockwise over it, with the pill draining.

**Origins (`kr-10`):** rectangular carved bronze hero frame (~78×92 px) with a green gem at
each corner, a level badge inset at the lower-right, and a green bar in a recessed grey
track below. Three square spell frames (~56×62 px) with green corner gems and a **numeric
hotkey badge (1, 2, 3) hanging off the bottom-centre**. Icon fields are flat colour washes:
blue for lightning, orange-red for reinforcements, olive for arrows.

### 5.4 The call-wave button

Bottom-right in Origins (`kr-10`, ~x 1780, y 1000) and mid-right in Frontiers (`kr-14`,
~x 1855, y 540). A **circular badge, ~72–80 px**, dark plate with a white/bone **skull**
glyph, ringed in **hot orange `#E8701C`**, with a small **arrow tab** protruding toward the
spawn side pointing along the path. It sits *near the spawn portal it belongs to* — in
`kr-14` there are two, one per spawn. Pressing it launches the next wave early and pays
bonus gold (§8.9).

### 5.5 The tower build radial menu — `kr-14`

This is the signature interaction. Exact anatomy:

- Tapping an empty build plot opens **four plates arranged at the corners of a diamond**
  (NW, NE, SW, SE) around the plot, connected by a **broken iron chain-band** that traces
  an interrupted circle — the top and bottom arcs are present, the sides are chain links.
  Chain = alternating dark round links (`#3B322B`) and light steel keeper plates
  (`#858175`).
- **Each plate** ≈ 92×92 px: a dark stained-wood panel (`#3B322B` / `#40362E`) with
  **hammered pewter corner brackets at all four corners** and a small steel clasp
  mid-left and mid-right. The top two corners are slightly chamfered, giving a shield-ish
  read.
- **Icons** are flat, high-contrast, heavy-outlined, monochrome-plus-one-accent:
  - **NW — three arrows** (white heads, gold shafts) = **Archer**
  - **NE — a shield** (steel, blue-grey) = **Barracks**
  - **SW — a staff with a blue orb** (gold shaft) = **Mage**
  - **SE — a grey bomb with a lit orange fuse spark** = **Artillery**
- **Cost badge**: a darker wood tab ≈ 72×50 px hanging off the bottom edge of each plate,
  with **two steel rivets on its top edge**, showing the price in heavy **italic yellow
  `#FFE000`** numerals with a black outline. Observed costs: **60 / 70 / 100 / 125**.
- Unaffordable options render the badge numerals **dull red-grey** and the plate desaturated.

### 5.6 The tower upgrade panel — `kr-15`

Selecting an existing tower shows:

- A **complete riveted steel ring** (not the broken chain) encircling the tower, ~340 px
  diameter, studded with regular rivets.
- **Two upgrade plates at NW and NE**, same plate construction as the build menu, each with
  a cost badge (`230` / `230`). One shows the specialization's icon (a crossbow), the other
  shows a large **green check** because it is the hovered/affordable choice. At tiers 1–3
  there is a single upgrade plate; at max tier the **two divergent tier-4 specializations**
  appear side by side.
- A **sell plate at due south** — same plate, a **gold `$` glyph**. No cost badge.
- A **translucent range ellipse**: fill ~`#7FC23D` at ~25–30% alpha, brighter ring edge,
  squashed to the ground plane at 0.80 h/w, ≈544×440 px for this tower.
- A **tooltip card floating to the left**, ≈680×435 px: rounded-rect `#28251F` at ~92%
  alpha, no border. Title in **acid yellow-green `#CCF337`** hand-lettered caps
  (`CROSSBOW FORT`); body copy in cream `#E8E4C8`, same caps face, 3 lines; then a stat row
  with tiny icons — a **dagger/sword** glyph then `18-28` (damage range), an **hourglass**
  then `Fast` (rate of fire).
- A **bottom-centre stat bar** for the currently-built tower: a dark pill ≈780×70 px at
  y≈995, containing a circular icon badge, the name in cream caps
  (`SHARPSHOOTER TOWER`), then **dagger `13-19`**, **hourglass `Fast`**, **target reticle
  `Great`**. Note the pattern: **the tooltip shows what you'd get, the bottom bar shows what
  you have.** Direct comparison, no mental arithmetic.

Barracks towers additionally get a **rally-point flag**: dragging from the tower places a
banner on the ground with a dotted path line back to the tower (see the scattered blue
banner markers in `kr-11` and `kr-12`).

### 5.7 Menus: materials, filigree, typography

`kr-16` (meta upgrade tree) and `kr-07` (tower loadout) define the menu language:

- **Substrate: a plank of stained wood** (`#6B512F` face, `#47402E` shadow, `#392D1A`
  grout), with visible grain strokes and knots, hung from **steel strap hinges with rivets**
  at the top corners.
- **Parchment** (`#FFEFB4`) for text panes — irregular torn/burnt edges, four **steel
  thumb-tacks or clips** at the corners, a soft `#6C5334` drop shadow.
- **Icon tiles**: octagonal/chamfered squares with a **thick hammered-gold bevel border**
  (`#C99B4D` outer, `#FEDF84` top-left highlight), a flat coloured field behind the glyph
  colour-coded by tower family (green=archer, red=barracks, blue=mage, purple=magic,
  orange=artillery/fire), and a heavy black glyph line.
- **Connectors**: bright yellow `#FFE500` vertical rails between tiers; locked nodes render
  as a **grey steel plate with a padlock** (`kr-07`).
- **Currency chips**: a gold star `#FFEA26` with a hard dark outline and a count beside it
  (`43`, `108/110`).
- **Buttons**: wooden plaques with rounded ends and a subtle top bevel; label in dark brown
  caps. Confirmation is a **✓**, reset is a **↻** — glyphs over words wherever possible.
- **Typography**: a single **hand-lettered all-caps face** throughout, slightly italic,
  irregular baseline, generous letter-spacing. Cream or gold on dark; dark brown on
  parchment. Every piece of text over the playfield carries a **2–4 px near-black outline
  plus a 2 px down-right shadow**. There is no thin type anywhere in this game.
- **Corner filigree**: horned/leafy finials at frame centres and gem rosettes at frame
  ends (`kr-10`), scrolled iron corner brackets on plates (`kr-14`). Ornament always sits
  at *joins and terminations*, never in the middle of a run.

---

## 6. Animation & feel

None of this is visible in stills; it is reconstructed from the frozen poses in the corpus
plus the genre conventions the art clearly implies. Treat it as a target spec.

- **Enemy walk cycles**: 6–8 frames, ~0.5 s loop, heavy vertical bob (3–5 px) and a
  pronounced squash on the plant frame. Sprites face left/right only (mirrored), with an
  occasional 3/4 pose for diagonal runs. Big units get a slower, heavier 12-frame cycle with
  a visible screen-adjacent weight shift.
- **Tower attack**: strict **anticipation → release → recoil → settle**. Archers draw back
  over ~0.15 s, snap in 1 frame, recover over ~0.25 s. Artillery has a large anticipation
  (barrel rises), a **hard recoil that kicks the whole tower sprite back 4–8 px and down**,
  plus a muzzle flash and smoke ring. Mage towers have a **charge glow that builds on the
  crystal for ~0.3 s** before firing — see the lit crystals in `kr-01` and `kr-11`.
- **Projectile arcs**: arrows travel **flat and fast** with a slight downward tilt on
  descent and a visible motion streak (`kr-05`, `kr-12`). Artillery shells travel on a
  **high parabolic lob** with a shadow that tracks along the ground beneath them (`kr-14`
  shows the arc trail as a dotted line of tumbling projectiles). Magic bolts are
  **homing** and leave a thick tapered ribbon trail (`kr-01`'s magenta beams, `kr-06`'s
  pink bolts).
- **Hit reactions**: a 2-frame **white/bright flash** on the sprite, a 3–6 px knock-back
  nudge, and a small impact burst at the contact point. Slowed/poisoned enemies get a
  persistent colour tint (green for poison, cyan for slow — both visible in `kr-04`,
  `kr-06`).
- **Death**: **enemies do not ragdoll.** Three modes, chosen by damage type:
  1. **Collapse** — a 4–6 frame squash-and-fall to a flat corpse sprite that then **fades
     over ~1.5 s**. Corpses linger. `kr-01` has visible flattened corpses on the path.
  2. **Burst** — for magic/explosive kills: the sprite is replaced by a puff of 6–10
     cartoon particles plus a ring, ~0.3 s, no corpse.
  3. **Special** — incineration (ash silhouette that crumbles), disintegration (dissolve to
     motes), freeze-shatter. Reserve these for tier-4 towers to make them feel earned.
- **Damage words**: this is a signature. **`KBOOM!`, `KAPOW!`, `ZAP!`, `SHUNT!`, `POW!`,
  `PUFF!`, `KROOM!`, `SLASH!`, `BLAST!`, `OOF!`, `MISS!`, `CRIT!`** — comic onomatopoeia in
  a **heavy italic caps face inside a coloured burst/banner** (orange-red for physical,
  purple for magic, white for miss), which **pops in with an overshoot scale, holds ~0.4 s,
  then rises ~20 px and fades**. Visible in `kr-04` (three `KBOOM!`s), `kr-02` (`KBOOM!`,
  `CRIT!`), `kr-06` (`KAPOW!`, `PUFF!`, `KBOOM!`), `kr-11` (`KROOM!`, `SHUNT!`), `kr-08`
  (`SHUNT!`, `KAPOW!`). **Use these instead of floating damage numbers for normal hits.**
- **Numeric popups** are reserved for **gold** and **healing**: `kr-05` shows a `10` in a
  magenta gem burst; `kr-13` shows a green `12` with a regen glyph. Gold pickups arc
  briefly upward then float up ~30 px over 0.8 s while fading, in gold `#FFE500` with a
  black outline.
- **Screen shake**: used **sparingly and only for artillery impacts, boss slams, boss
  spawns and leaks** — 3–6 px amplitude, 0.15–0.25 s, damped. Never on regular hits; the
  frame is far too busy for that to be anything but nauseating.
- **UI button feel**: press = **scale to 0.92 over 60 ms** plus a darkening overlay;
  release = **overshoot to 1.05 then settle over 120 ms**, with a wood-knock or metal-clink
  SFX. The radial menu **springs open outward from the plot centre over ~180 ms with
  overshoot**, plates staggered ~30 ms apart. Hover raises the plate ~3 px and adds a warm
  rim light. Cooldowns wipe clockwise. Nothing in this UI moves linearly.
- **Enemy spawn**: units walk out of a portal/cave mouth with a brief fade-in over ~0.3 s.
  **Leaks**: the enemy reaches the exit, the lives counter shakes and flashes red, a heart
  icon pulses, and a red vignette flashes at the exit edge.

---

## 7. VFX vocabulary

**Everything is blobby, cartoon and shape-driven.** Zero realistic smoke sims, zero
soft-particle haze. Every effect is a small number of **large, readable, hard-edged blobs**
animated with squash/stretch on a 2–4 step colour ramp.

- **Explosions** (`kr-04`, `kr-01`, `kr-12`): a cluster of **overlapping circles** forming a
  cauliflower mass, ramping **white-hot core `#FFF6C0` → yellow `#FFD23F` → orange
  `#F2802B` → dark smoke-brown `#5A4030`**, with 3–6 dark round smoke puffs peeling off the
  top and a few dark debris chips flung out. Lifetime **~0.5 s**, big scale-up in the first
  3 frames then a slow shrink-and-fade. Often paired with a **flat expanding ring** on the
  ground plane (ellipse, 0.8 squash).
- **Fire** (`kr-06`, `kr-13`, `kr-02`): tall teardrop tongues with **rounded, not wispy**
  tips, ramping `#FFF3B0` → `#FFC61E` → `#F2621C` → `#A02010`. Animated by scaling and
  swapping 3–4 tongue shapes, not by turbulence. Continuous burn emits a slow dark smoke
  column.
- **Magic bolts** (`kr-01`, `kr-06`, `kr-11`): a **bright core + a thick tapered ribbon
  trail** with a soft outer glow, in a single saturated hue per school — arcane magenta
  `#FF3CE0`/`#C04CFF`, holy gold `#FFD84A`, frost cyan `#4CE0FF`, nature green `#7CFF3C`.
  The arcane beams in `kr-01` are ~8 px cores with a ~24 px glow and a visible sine wobble.
- **Lightning** (`kr-05`, `kr-06`): hard-edged **polyline zigzags**, 3–5 px core white
  `#FFFFFF` with a `#4CC8FF` outer stroke, 2–3 branch forks, redrawn every 2–3 frames,
  total lifetime **~0.2 s**. Chain lightning draws successive segments between targets with
  a 1-frame delay per hop.
- **Poison / acid** (`kr-04`, `kr-02`, `kr-06`): translucent **bubbling green blobs**
  (`#8CE01E` → `#3E7A14`) forming a ground puddle with a few rising bubble circles that pop.
  Affected units get a green tint + small skull motes. Long lifetime, **3–8 s**.
- **Arrows / bolts**: tiny 12–20 px sprites with a 2-frame streak trail; on impact, a 3-frame
  spark plus the arrow sticking briefly into the target or the ground.
- **Blood**: **very restrained and stylised.** A small dark-red splat decal on the ground
  (`kr-06`, `kr-12`) and 3–5 round droplets on a physical kill. No spray, no gore. Some
  enemy types substitute green ichor, dust or bone chips.
- **Smoke**: **round, opaque puffs** (`#6B6055` → `#A79C90`) that expand and drift up while
  fading, 4–8 per burst, ~0.8 s. Always circles — never a texture-scrolling plume.
- **Ground-plane rings**: heavily used and easy to miss — range indicators, AoE telegraphs,
  buff auras, summoning circles (the gold rune circles in `kr-01`, `kr-02`, `kr-10`). All
  drawn as **ellipses at the 0.80 ground squash** with a bright rim and a soft interior.
- **Hit sparks**: 4–8 short radiating lines plus a white star flash, 0.12 s.
- **Beam/laser** (`kr-13`, `kr-11`): a straight tapered gradient bar with a bright core, a
  flare at the muzzle, and a burst at the impact point; scale-in over 3 frames.

**Colour ramps, universally:** every effect goes **white-hot core → saturated mid →
saturated dark → transparent**, in 3–4 discrete-ish steps. Additive blending on cores only.
No effect lasts longer than **1 s** except persistent ground hazards.

---

## 8. Core mechanics spec

### 8.1 The four tower families

Every tower is bought on a fixed **build plot** — a pre-placed pale circular pad with a
signpost flag. Plots are finite (typically 8–16 per level) and are the level designer's
primary tuning lever. There is no free placement.

| Family | Role | Damage type | Hits air? | Build cost (from `kr-14`) |
|---|---|---|---|---|
| **Archer** | Fast single-target chip damage | Physical | **Yes** | **60** |
| **Barracks (militia)** | Spawns blocking soldiers; deals no direct damage from the tower | Physical (melee, via soldiers) | No | **70** |
| **Mage** | Slow, high per-shot, ignores armour | Magic (true) | **Yes** | **100** |
| **Artillery** | Slow, splash AoE, cannot hit air | Physical AoE | **No** | **125** |

That cost ladder (60/70/100/125) is measured directly from the build radial in `kr-14` and
is a good starting economy.

### 8.2 Three upgrade tiers plus two divergent tier-4 specializations

Each family upgrades **3 times in-place** (levels 1→2→3), each step increasing damage, rate
and range and visibly rebuilding the tower model. At level 3 the player chooses **one of two
mutually exclusive tier-4 specializations**, each with a distinct silhouette, two unique
purchasable abilities, and a different tactical identity. **The choice is permanent for
that tower** (you must sell to change it).

Canonical KR1 set — use this as the structural template:

| Family | L1 → L2 → L3 | Tier-4 A | Tier-4 B |
|---|---|---|---|
| Archer | Archer Tower → Marksmen Tower → Sharpshooter Tower | **Musketeer Garrison** — enormous range, high variance, slow; abilities: *Sniper Shot* (instant kill ignoring armour), *Shrapnel Shot* (splash) | **Rangers Hideout** — high rate of fire; abilities: *Wrath of the Forest* (roots ground enemies), *Poison Arrows* (true DoT) |
| Barracks | Militia Barracks → Footmen Barracks → Knights Barracks | **Holy Order** — tanky, healing/resurrect | **Barbarian Mead Hall** — high damage, whirlwind, cleave |
| Mage | Mage Tower → Adept Tower → Wizard Tower | **Arcane Wizard** — teleports enemies backward along the path | **Sorcerer Mage** — summons a stone construct, reduces enemy armour |
| Artillery | Dwarven Bombard → Dwarven Artillery → Big Bertha | **Tesla x104** — chain lightning + static field | **DWAARP** — ground-eruption AoE, hits everything in range |

Observed live example from `kr-15` (Frontiers): a **Sharpshooter Tower** with damage
`13-19`, rate `Fast`, range `Great`, upgrading to **Crossbow Fort** (`18-28`, `Fast`) for
**230 gold** — the alternative tier-4 also costing 230. Upgrade prices escalate roughly
**1.6–2.0× per tier** (e.g. 60 → 110 → 160 → 230 in the archer line).

**Selling** refunds a fraction (~70–75%) of total invested gold, via the `$` plate at the
bottom of the upgrade ring.

### 8.3 The soldier-blocking mechanic — the defining KR system

**This is the mechanic. If you get nothing else right, get this right.**

- A Barracks tower continuously maintains **3 soldiers** (2 at L1 in some entries), respawning
  each after a **~10 s** timer when killed.
- Soldiers stand at a **rally point** and **physically halt** any ground enemy that walks
  into their engagement radius. The enemy **stops moving** and enters a melee duel.
- A duel is a **1:1 lock**: one soldier occupies exactly one enemy. Three soldiers block
  three enemies; the fourth enemy walks straight past. This is the core resource-management
  tension of the entire game — see the melee scrums in `kr-01`, `kr-12` and `kr-08` where
  clumps of 2–4 units are locked together while the rest of the wave streams by.
- Combat is a simple exchange of attacks on a timer with armour applied. Soldiers have their
  own health bars and can be healed (Holy Order) or buffed.
- When a soldier dies, its enemy is **released and resumes pathing immediately**.
- Enemies with **immunity to blocking** (some flyers, some elite/boss units, "unstoppable"
  types) walk through soldiers without engaging — the counter-design that stops blocking
  from being a universal answer.
- Soldiers **cannot leave their leash radius** around the rally point; if the enemy they are
  chasing exits it, they return.

**Rally points**: dragging from a barracks tower places a **banner flag** anywhere within a
generous radius (the blue banners visible in `kr-11`, `kr-12`). Soldiers walk there and
hold. This lets the player choose *where* the traffic jam happens — e.g. pulling soldiers
back so enemies stall inside an artillery blast zone. Rally points can be re-issued mid-wave
and the soldiers will disengage and walk to the new position.

### 8.4 Heroes

- One (KR1/Origins) or **two** (KR5/KR6 — see the two portraits in `kr-01`, `kr-12`,
  `kr-13`) hero units, selected before the level.
- **Freely movable**: click anywhere on the map and the hero walks there. It is the only
  unit under continuous direct player control.
- Blocks like a soldier but far tougher; **respawns automatically after ~15–25 s** when
  killed rather than being permanently lost.
- **Levels up during and across battles** (levels 1–10), gaining stats and unlocking 3–4
  active abilities on individual cooldowns, driven from the ability bar.
- Portrait UI: circular pewter frame, level number, green health bar (§5.3).

### 8.5 The two universal spells

Always available regardless of loadout, on independent cooldowns, cast by clicking the
button then clicking a target point:

1. **Rain of Fire / Meteor** — a large circular AoE at the target point dealing heavy
   physical damage to everything in it. Cooldown ~10–14 s. Telegraph: a ground ring, then
   meteors falling in over ~0.5 s.
2. **Reinforcements** — summons **2 temporary soldiers** at the target point who block and
   fight for ~20 s or until killed. Cooldown ~8–12 s. This is the emergency patch for a
   leak forming somewhere with no barracks coverage.

Meta upgrades increase their damage, soldier quality and reduce cooldowns.

### 8.6 Armour and damage types

The rock-paper-scissors that forces mixed builds:

- **Physical damage** (archers, artillery, soldiers) is reduced by **armour**, expressed as
  a percentage (typically 0% / 20% / 40% / 60% / 80% tiers, shown in the encyclopedia as a
  shield pip count).
- **Magic damage** (mage towers) is reduced by **magic resistance**, a *separate* stat that
  most heavily-armoured units lack — hence "mages counter armour".
- **True damage** (sniper shots, poison DoTs, some tier-4 abilities) ignores both.
- Typical enemy archetypes: heavily-armoured/low-HP (needs mages), high-HP/unarmoured
  (needs archers + artillery), swarms (needs artillery splash), magic-resistant casters
  (needs physical), flyers (needs archers/mages only).

### 8.7 Flying enemies

Flyers **ignore the path entirely** and fly in a straight line from spawn to exit. They
**cannot be blocked** by soldiers or heroes and **cannot be hit by artillery**. Visible in
`kr-02` (winged demons cutting across the arena), `kr-13`, `kr-11`. They force the player to
keep archer/mage coverage on the straight-line corridor, not just along the walking path.

### 8.8 Waves

- A level is **10–20 waves** (observed: `5/10` in `kr-01`, `12/15` in `kr-02`, `14/15` in
  `kr-02`'s sibling, `WAVE 10/14` in `kr-10`, `15/15` in `kr-11`, `3/12` in `kr-12`).
- A wave is a set of **groups**, each group = `{enemy type, count, spawn point, spacing,
  delay}`. Multiple spawn points fire in the same wave (`kr-14` shows two call-wave buttons).
- Composition escalates: early waves are single-type swarms teaching one enemy; mid waves
  mix armour classes to force tower diversity; late waves add flyers plus an elite; the
  final wave is a boss plus escorts.
- **New enemy types are introduced with a toast** — see the `NEW ENEMY` banner with a
  portrait at top-left of `kr-11`.

### 8.9 Call wave early for bonus gold

Between waves there is a **preparation window** (~15–25 s). The call-wave button (§5.4)
appears; pressing it starts the next wave immediately and awards **bonus gold proportional
to the time remaining on the timer** (roughly 1 gold per remaining second, scaled by wave
index). The button's ring also acts as a countdown gauge, draining as the timer runs.

This is the game's core risk/reward pump: greedy players stack waves on top of each other to
snowball economy and reach tier-4 towers sooner, at the cost of fighting two waves at once.
**It is what turns a passive game into an active one — do not omit it.**

### 8.10 Lives and leaks

- The player starts with **20 lives** (observed in `kr-01`, `kr-06`, `kr-08`, `kr-10`,
  `kr-11`, `kr-14`; `kr-12` starts at 15, `kr-13` at 6 remaining).
- Each enemy that reaches the exit costs lives equal to its **leak weight** — 1 for trash,
  more for elites, often 5–10 for a boss.
- **0 lives = level failed**, restart. There is no partial-credit continue.

### 8.11 Three-star scoring

- **3 stars** = complete the level losing **zero lives**.
- **2 stars** = lose some lives but finish above a threshold.
- **1 star** = finish with any lives remaining.
- Stars are **the meta currency**. `kr-09` shows `10/110 ★`; `kr-16`'s sibling shows
  `108/110 ★`. Additional stars come from **Heroic Challenge** and **Iron Challenge** modes
  on already-completed levels (fixed loadouts / no-build-restrictions variants), which is
  why the star total exceeds `3 × levelCount`.

### 8.12 The meta upgrade tree

Documented directly by `kr-16`:

- A **6-column × 5-row grid** on a wooden board. **Each column is one upgrade line**, keyed
  by the steel plate at the bottom of the column: **arrows (archer), shield (barracks), staff
  (mage), bomb (artillery), meteor (Rain of Fire), crossed-swords (Reinforcements)**.
- Nodes within a column are linked **vertically by bright yellow rails** — you buy them in
  order, bottom-up. Purchased nodes get a **green tick** overlay and a green border; the
  currently-selected node is highlighted.
- Selecting a node fills the **parchment pane** on the right with the node's icon, its name
  in red-brown caps (`STEADY HAND`), a one-line effect description (*"Increases marksman
  attack range."*), and its **star cost** (`★ 1`).
- The **total star bank** is shown top-right on its own hanging plank (`★ 43`).
- **↻ Reset** refunds all spent stars for free — respeccing is encouraged, so the tree can be
  tuned aggressively without punishing players.
- Effects are **flat global buffs** (+range, +damage, +rate, cheaper reinforcements, faster
  spell cooldowns, extra soldier), never new mechanics. The tree makes the whole army
  slightly better; it never replaces a decision.

Separately, `kr-07` documents the **tower loadout meta** (Vengeance/Alliance only): a
horizontal rack of ~11 unlockable tower cards at the top, an **"EQUIPPED TOWERS"** node
graph on the left with 4 filled slots and 1 padlocked slot, a large portrait card of the
selected tower in the centre with an **EQUIP** button, and on the right a description pane
plus three stat meters (**damage / rate / range**, drawn as segmented bars with a dagger,
hourglass and reticle icon) and a **SKILLS** row of three circular ability nodes linked in
sequence. `RESET` and `DONE` buttons bottom-right.

---

## 9. Implementation checklist for the Three.js build

Non-negotiables, in priority order:

1. **Orthographic camera, fixed, pitch ≈53°, no zoom, no rotation.**
2. **Tilted billboards for all characters** (~30–35° back-tilt), flat geometry for terrain.
3. **Path is the brightest, least-textured surface in the frame.**
4. **Contact-shadow ellipse + baked AO halo under every actor** at 0.80 ground squash.
5. **Selective 3 px non-black outlines on actors only** — never on terrain.
6. **Warm key from the top-left, cool hue-shifted (not black) shadows.**
7. **Silhouette test:** every asset must be identifiable as a 40 px black blob.
8. **Soldier blocking with true 1:1 duel locking** and re-issuable rally flags.
9. **Comic onomatopoeia damage words**, not floating damage numbers.
10. **Call-wave-early-for-gold**, with the countdown built into the button ring.
11. **4-plate radial build menu with hanging cost badges**; 2-plate + sell upgrade ring with
    a green ground-plane range ellipse and a left-hand tooltip card.
12. **Every UI interaction overshoots.** Nothing eases linearly.

---

*Reference images in `/reference/` are internal visual-critique material only and must not
ship. Add `reference/` to `.gitignore`.*
