# Wave C — captured state

Written mid-flight so this survives a session boundary. The workflow's own
resume handle is session-scoped; this file is not.

Run id: `wf_82c719b8-dae`  
Script: `scratchpad/kr-wave-c.js` (copied to `docs/wave-c-workflow.js`)  
Clean checkpoint commit: `89a3f14`

## Critic verdicts returned so far

### agent `adad968db` — score 62/100, shipIt=False, confidence=obvious

**Blind A/B:** Sheet 1 (ui-hud vs kr-06): ours was LEFT, I picked RIGHT = Kingdom Rush. Sheet 2 (ui-upgrade-panel vs kr-15): ours was RIGHT, I picked LEFT = Kingdom Rush. Both blind picks landed on Kingdom Rush; the second was picked purely on UI grounds (KR's tooltip and stat bar are roughly 2x the type size and hand-lettered, ours are a small system-font card) despite our terrain being the more attractive of the two panels.

**Scale:** Measured on shots/c1-ui/battle.png at 1920x1080 (connected-component + 8x pixel-grid verification).
TOWERS (w x h px, aspect w/h): archer L 105x135 = 0.78 | barracks mid 112x138 = 0.81 | artillery 106x127 = 0.83 | mage 108x137 = 0.79.
- Height 127-138 -> IN BAND (100-140). Width 105-112 -> IN BAND (95-130).
- Aspect 0.78-0.83 vs required 0.95-1.15 -> OUT OF BAND, 13-18% below the floor on all four families. Still reading as chess pieces, not fortifications; this is the exact failure CONTRACT 5a calls "the single largest contributor to losing the round-1 blind A/B".
TRASH ENEMY: goblin at (1412,285)-(1445,328) = 33w x 43h -> IN BAND (40-55), bottom third.
BARRACKS SOLDIER: (1605,582)-(1638,624) = 33w x 41h -> OUT OF BAND (45-55), 9% under.
TOWER:TRASH RATIO = 135/43 = 3.14:1 (range across families 2.95-3.21) vs required 2.4-2.8 -> OUT OF BAND, 12% over the ceiling.
Note the two constraints are still mutually unsatisfied exactly as CONTRACT 5a warned: heights and widths are legal, ratio and aspect are not. Towers need ~20 px more width (or ~15 px less height) which fixes aspect AND ratio simultaneously.
HEALTH BAR (my lane-adjacent): soldier bar 27x4 px, enemy bars 33-44x4 px vs 32-46 x 4-5 -> the soldier bars are ~16% narrow.

**Colour:** Measured on shots/c1-ui/battle-noui.png, median HSV over background-masked regions (green-hue pixels excluded inside actor boxes, path pixels V>82 excluded under units).
GROUND: grass (411k px) S=52.0 V=49.4 | path (20k px) S=59.1 V=96.9.
TOWERS: archer S=48.2 V=63.1 | barracks S=46.3 V=68.6 | artillery S=42.1 V=54.1 | mage S=50.0 V=65.1.
FRIENDLY UNITS: soldier group S=41.0 V=42.0.
ENEMIES: goblin S=47.6 V=50.2 | enemy group (right lane) S=52.3 V=52.2.
VERDICT vs CONTRACT 5a:
- Terrain S <= 82: PASS. Grass 52, path 59 (was 100 two waves ago). Genuinely fixed.
- Shadow floor V >= 22: PASS, and tightly. Global min V = 22.75, p2 of every actor region = 22.7-24.3. Clamp is clearly in and holding; the V3 boss black is gone.
- Value ordering vs grass: PASS for towers (V 54-69 vs grass 49.4, +5 to +19). Fixed.
- Saturation ordering: FAIL, all six actors. Every single actor is LESS saturated than the ground it stands on: archer -3.8, barracks -5.7, artillery -9.9, mage -2.0, soldier -11.0 vs grass; -11 to -17 vs path. The contract says "actors must be more saturated AND higher value than the ground they stand on" and no actor satisfies the saturation half. The inversion is smaller than wave B (was terrain 100 / towers 37) but it is still an inversion, and it is why the actors sink into the lawn in the blind sheet.
- Value ordering vs the path specifically: units read V 42-52 standing on a V 97 path, a 2:1 inversion. Bible 2.2 does want the path to be the brightest surface, so this is a genuine spec collision - but KR compensates with a hard contact shadow and a bright rim on every sprite, and ours has the shadow but essentially no rim. NEEDS-render / NEEDS-units.

**Summary:** Harness is green (12/12 manifest shots clean on the re-run; one transient page.screenshot timeout on closeup-enemies passed on retry - that was another lane mid-edit, not src/ui). Draw calls peak at 383 against the new 450 budget. Wave B's stuck-panel regression is genuinely fixed: no UI element leaks into any frame that should not have it.

Both blind sheets picked Kingdom Rush, and the second one was picked specifically on UI. That matters: sheet 2 put our prettier terrain against KR's grey rock and KR still won, because its tooltip and bottom stat bar are roughly twice our type size and hand-lettered where ours is Arial Rounded MT Bold in sentence case.

What is genuinely good and should not be touched: the two-pill top-left cluster is close to kr-01's anatomy; the 4-plate build radial with pewter corner brackets, hanging cost tabs and the desaturate-on-unaffordable state is the strongest thing in the lane and is close to shippable; the upgrade ring, sell plate, range ellipse (measured 555x460, squash 0.83 vs the 0.80 spec) and bottom stat bar (723x86 vs 780x70 spec) are all correctly built; the call-wave badge's plate, orange ring, skull and arrow tab match 5.4; the icon sheet is consistent and complete.

What loses the round. First, the bottom-left cluster is ~30% built - no hero portraits, no levels, no XP bars, only two of three spell slots, and flat vector glyphs where KR has painted illustration. Total chrome measures 2.1% of screen against the bible's 9%; the HUD is not restrained, it is missing. Second, the typography is a system font with no @font-face and mixed-case body copy, against a bible that says hand-lettered all-caps everywhere and no thin type anywhere. Third, the tooltip is 379x231 against kr-15's 680x435. Fourth, nothing in the UI overshoots - one @keyframes in the entire stylesheet, when the bible's implementation checklist ends on "every UI interaction overshoots, nothing eases linearly". Fifth, the wave counter reads WAVE 0/5 in all thirteen frames I captured, including a battle frame with 30 enemies on the lane.

On the two mandatory measurements: the colour work has substantially landed - terrain saturation is down from 100 to 52 (ceiling 82, pass), the shadow floor is clamped at V=22.75 (pass), and towers now sit at V 54-69 over grass at V 49 (pass). The saturation half of the ordering is still inverted for all six actors sampled, by 2-11 points. Scale is the other half-fix: tower heights and widths are both legally in band, but aspect is 0.78-0.83 against 0.95-1.15 and the tower:trash ratio is 3.14 against 2.4-2.8. Widening towers by ~20 px of screen width and shaving ~12 px off the finials fixes both at once; shrinking them fixes neither.

Score 62 - good indie. The interaction chrome is nearly there; the persistent chrome, the modals and the type are not.

**Findings:**

- **[blocker]** Bible 5.3 bottom-left cluster is roughly 30% built. KR's is a ~620x160 px cluster: two 86 px circular hero portraits in pewter rings, each with a level badge and a segmented green XP bar, then THREE ~92 px ability frames with fully painted icon art. Ours is a ~200x115 px pair of 76 px plates with flat vector glyphs, no hero, no third spell, no level, no XP bar. In blind sheet 1 the KR panel's bottom-left reads as a character roster with two faces looking at you; ours reads as two toolbar chips. Total chrome area measures ~2.1% of screen against the bible's ~9% budget - the HUD is not restrained, it is missing.
  - FIX: Build the hero cluster in src/ui/chrome.js: two 86 px circular pewter-ring portraits at x 28 and 124, y 900, each with a 92x22 capsule below containing a dark square level number and a segmented #95FF4D->#4A8F0F bar on a #2A2A22 track. Add the third ability frame (hero ultimate) at x 550 so the row is 3 wide. Replace the flat glyph fields with painted icon plates matching kr-01: crossed swords on a blue radial-gradient burst, orange arrows raining onto a dark cloud, hero portrait art. Keep the gold cooldown pill at bottom-centre - that part is already right.
- **[blocker]** CONTRACT 5a's binding cross-lane saturation ordering is still inverted after being called out for two waves. Every actor measured sits 2-11 saturation points BELOW the grass it stands on (towers S 42-50, soldiers S 41, enemies S 48-52; grass S 52, path S 59). Value ordering and the S<=82 terrain ceiling are both fixed, so this is the last leg and it is the one that makes the frame read as a diorama.
  - FIX: NEEDS-render: this is arbitrated by the render lane, not mine. Push actor albedo saturation up ~15-20 points (towers to S 62-68, units/enemies to S 65-75) rather than pulling terrain down further - terrain is already at the bible's 45-65 mean. Cheapest implementation is a saturation multiplier in the stylized() material for actor-tagged meshes only, leaving terrain/foliage untouched. Re-measure battle-noui and require every actor median S > grass median S + 8.
- **[blocker]** Tower aspect ratio is 0.78-0.83 across all four families (105x135, 112x138, 106x127, 108x137) against the required 0.95-1.15, and the tower:trash height ratio is 3.14:1 against 2.4-2.8. Both bands are binding and both are missed in the same direction. A real KR archer tower is 102 px wide x 95 px tall - wider than tall.
  - FIX: NEEDS-towers: widen every tower footprint by ~20-25 px of screen width (which under the 14.1*h + 18.8*d projection means adding roughly 1.2 world units of ground depth/width, not height), and take 10-15 px off the top - drop the flagpole/finial height rather than the masonry. That single change moves aspect to ~1.0 and the ratio to ~2.7, satisfying both bands at once. Do not fix it by shrinking the tower overall; height 127-138 is already legal.
- **[major]** The wave counter reads "WAVE 0/5" in every single graded frame - battle, battle-heavy, ui-hud, ui-build-menu, ui-upgrade-panel, ui-victory, ui-defeat. In battle.png there are 30 enemies mid-lane, soldiers duelling and damage words popping, and the HUD claims zero waves have started. Kingdom Rush never displays wave 0. This is the same class of defect as wave B's stuck panel: a wrong HUD in 100% of the frames every critic grades.
  - FIX: Two-part. In src/ui/UISystem.js _syncResources, clamp the display: `WAVE ${Math.max(1, s.wave)}/${s.totalWaves}` so the prep phase reads 1/5 like kr-10's WAVE 10/14. Then report NEEDS-waves / scenario: the `battle` scenario in src/game/scenarios.js spawns enemies via game.enemies.spawn() directly and never advances game.state.wave, so the counter is genuinely stale - ask the waves owner to set state.wave to a plausible mid-level value (e.g. 3) in that scenario block.
- **[major]** Typography is a system font stack ('Arial Rounded MT Bold','Chalkboard SE','Trebuchet MS') with no @font-face anywhere, and body copy is sentence case. Bible 5.7 is explicit: one hand-lettered all-caps face throughout, slightly italic, irregular baseline, generous letter-spacing, no thin type anywhere. Our tooltip reads "Long-range armour-piercing shots." and the result card reads "Enemies slain / Leaked / Gold earned / Score" in mixed-case italic. Side by side with kr-15's CROSSBOW FORT / TRAINED UNDER MONASTIC DISCIPLINE this is the fastest tell in the whole lane.
  - FIX: Ship a hand-lettered display woff2 (Lilita One, Bowlby One SC, Titan One or similar) as a local @font-face in the index.html <style> block - all three are free and the build is offline so a local file is fine. Set --kr-face to it, add `text-transform:uppercase; letter-spacing:.06em` on .kr-tip p, .kr-statchip, .kr-result-card and the sheet labels. Keep the existing multi-shadow outline recipe; it is already the right weight.
- **[major]** The tooltip card is 379x231 px measured off ui-upgrade-panel.png (CSS width 318 px, title 24 px, body 16 px). Bible 5.6 measures kr-15's at ~680x435 with roughly 34 px titles and 26 px body. Ours is 45% under-sized in both axes. In blind sheet 2 this was the deciding difference: the KR panel's card is a readable slab you parse at a glance, ours is a small dark chip you have to lean into.
  - FIX: In src/ui/chrome.js .kr-tip: width 318px -> 640px, padding 14/18 -> 24/30, h3 24px -> 36px, p 16px -> 26px/1.35, .kr-statchip 17px -> 24px with 34 px icons. Re-check it still clears the left screen edge when the selected tower is at x<700; if not, flip the card to the right side of the ring like kr-15 does when the tower is near the left margin.
- **[major]** Victory and defeat cards (ui-victory.png, ui-defeat.png) are the weakest artefact in the lane. The board is a flat two-stop brown vertical gradient with four identical steel straps at all four corners; the parchment is a plain linear-gradient rounded rect with two dots; "VICTORY" is Arial Rounded Bold Italic; the only button is RETRY, offered even on a win where KR would offer CONTINUE. Bible 5.7 wants stained wood with visible grain strokes and knots, strap hinges with rivets at the TOP corners only, parchment with irregular torn/burnt edges and four thumb-tacks over a #6C5334 drop shadow.
  - FIX: Rework the board SVG in chrome.js: add 6-8 hand-drawn grain strokes and two knots per plank, move the straps to the top two corners only and give them 3 rivets each, and let the plank seams cast a 1 px dark line plus a 1 px light line (top-lit bevel per bible 3.1). Give the parchment a torn-edge clip-path and four steel tacks. Add a CONTINUE button (green wooden plaque, checkmark glyph) as the primary action on the win card with RETRY secondary, and animate the three stars in with a stagger + overshoot instead of drawing them static.
- **[major]** Nothing in the UI overshoots. Grepping src/ui/chrome.js finds exactly one @keyframes (the call-wave urgency pulse) and two transitions, both `filter .1s ease, transform .1s ease`. Bible 5.7/6 and implementation-checklist item 12 are unambiguous: the radial springs open outward from the plot centre over ~180 ms with overshoot and 30 ms plate stagger, press scales to 0.92 over 60 ms, release overshoots to 1.05 and settles over 120 ms, hover raises the plate 3 px with a warm rim light, cooldowns wipe clockwise. None of that exists.
  - FIX: Add a `--kr-spring: cubic-bezier(.34,1.56,.64,1)` var and use it on every transform transition. Give .kr-plate a `kr-pop` keyframe (scale .4 -> 1.06 -> 1, translate from the ring centre) with `animation-delay: calc(var(--i) * 30ms)` set per plate in UISystem._plate(). Add :active { transform:scale(.92) } and :hover { transform:translateY(-3px); filter:brightness(1.12) } on .kr-plate and .kr-spell. Implement the cooldown as a conic-gradient mask that sweeps clockwise rather than a linear bar.
- **[minor]** Pause and speed pads are value-inverted against the reference. Ours are near-black plates (#241D17-ish face) with light glyphs; kr-01 and kr-14 both use a light pewter face (#B9BDBD / #8A8A82) with dark bars and a darker rim. Ours reads as a mobile video-player control rather than a KR pewter pad, and it is the only chrome element in the frame that is darker than its own frame.
  - FIX: Swap .kr-pad's fill to a #B9BDBD -> #858175 vertical gradient with a #2A2B2E 3 px rim and a light top bevel, and recolour the pause/ffwd glyphs to #2A2B2E. Keep the 52 px size and the corner rivets - those already match.
- **[minor]** Plate icons are flat vector fills with no outline. Bible 3.3 is specific: icons inside UI plates carry a heavier, more uniform 4-5 px black line because they must read at 40 px. Visible across the whole ui-icon-sheet.png - the shield, bomb, staff, flame and skull all have a subtle inner shade but zero line, so at the 44 px they render at in the radial they lose their silhouette against the dark wood.
  - FIX: In src/ui/icons.js add a 4 px #16120F stroke (stroke-linejoin:round, paint-order:stroke fill) to every glyph path. That one attribute lifts the whole sheet and costs nothing.
- **[minor]** Build costs are 70/70/100/125. Bible 8.1 measures the ladder directly off kr-14's radial as 60/70/100/125, and calls it a good starting economy. Our archer is 10 gold over.
  - FIX: NEEDS-towers: set the archer family build cost to 60.
- **[minor]** The barracks upgrade ring places the sell plate at SW and the rally flag at SE. Bible 5.6 puts sell at due south. With only two bottom plates the ring reads lopsided, and the sell glyph - the one destructive action - is no longer in the fixed position the player has learned.
  - FIX: Pin sell to due south always and move rally to due east (or west) on barracks rings. The upgrade plates stay at NW/NE.
- **[minor]** The call-wave badge sits parked in the bottom-right screen corner. Bible 5.4 says it sits near the spawn portal it belongs to - kr-14 shows two, one per spawn - and the ring should visibly drain as a countdown gauge. Ours also renders during the victory and defeat modals still ticking a "+41" bonus, which is nonsense once the level has resolved.
  - FIX: Anchor the badge to game.renderer.worldToScreen() of the spawn portal, clamped 60 px inside the viewport, and draw the ring as a conic-gradient that drains with waves.countdown. Hide the badge and its bonus pill whenever a result card is open.
- **[minor]** The gold coin icon at 32 px collapses into an amorphous yellow ellipse with two dark slivers - see the top-left pill crop. Bible 5.1 wants a stack of 3-4 coins seen at a 3/4 angle with a #F5C21E body and a #FFE55C rim, which is what makes it legible at pill size. The skull glyph likewise has no dark outline where the heart does.
  - FIX: Redraw the coin as three stacked ellipses with visible dark separations and a bright top rim, and add the same near-black outline the heart uses to the skull. Both live in src/ui/icons.js.

### agent `a286c6e9e` — score 52/100, shipIt=False, confidence=obvious

**Blind A/B:** Ours was LEFT on BOTH sheets (compare/combat-c1.png vs kr-01, and compare/combat-c1-b.png vs kr-04). I picked RIGHT both times, i.e. I picked Kingdom Rush both times, blind, without hesitation. `--unblind` returned picked=KINGDOM_RUSH, oursWon=false for both.

**Scale:** Measured on shots/c1-combat/battle.png / battle-noui.png at 1920x1080 (5x gridded crops, counted by hand).
TOWER (archer, plot 0, abs x157-265 y353-487): 108 px wide x 119 px tall masonry; 134 px tall including the rooftop archers/flagpole. Second archer tower (abs x1189-1298): 109 x 119 masonry / ~134 full. Contract band 100-140 h / 95-130 w -> BOTH IN BAND.
TOWER ASPECT w/h: 108/119 = 0.91 masonry, 108/134 = 0.81 full silhouette. Band is 0.95-1.15 -> masonry is 4% under (marginal), full silhouette 15% under. Not a blocker (<20%) but the chess-piece read that lost round 1 is still faintly present.
TRASH ENEMY (goblin, bridge cluster abs ~x900-935 y655-710): 44-54 px tall (two samples: 44 and 54), 32-38 px wide. Band 40-55 -> IN BAND.
BARRACKS SOLDIER (abs x1616-1656 y588-633): 45 px tall x 40 px wide. Band 45-55 -> in band, at the floor.
TOWER:TRASH RATIO: 119/48 = 2.48 (masonry) and 134/48 = 2.79 (full silhouette). Band 2.4-2.8 -> IN BAND at both ends. Scale is the one thing this frame gets right.
HEALTH BAR (not my lane): 29 x 3.5 px. Contract 32-46 x 4-5 -> 9% narrow, 12% thin, and drawn on FULL-HEALTH units (~20 of them in battle.png), which bible 4.1 forbids.

**Colour:** Measured on shots/c1-combat/battle-noui.png, median H/S/V over hue-masked boxes, plus whole-frame histograms.
TERRAIN: grass H100 S50.0 V47.1 (bottom-left) and H89 S57.3 V56.1 (mid-right). Path H44 S61.9 V96.5 and H44 S61.5 V95.7. Terrain saturation ceiling S<=82 -> PASS (max 62).
SHADOW FLOOR: whole-frame V p01 = 23, p05 = 27. Contract V>=22 -> PASS. The boss's V3 from last wave is gone.
ACTORS vs GROUND (the binding ordering) -> FAILS FOR EVERY ACTOR CLASS:
  - Tower masonry H43 S50.8 V69.0 vs the grass it stands on S50-57 V47-56. Value: PASS (69 > 56). Saturation: FAIL (50.8 <= 50-57, i.e. equal-to-lower than the lawn).
  - Goblin skin H27 S57.2 V60.0 vs path S61.5 V96. FAIL both: 36 V points DARKER and less saturated than the ground under its feet.
  - Barracks soldier blue H216 S42.7 V38.8 vs path V96/S62. FAIL both, by 57 V points.
  - Orc purple H299 S46.7 V44.3 vs path V96. FAIL both.
GLOBAL: ours mean S 48.5, S p95 = 65, mean V 55.5, V p50 = 53. kr-01: mean S 61.7, S p95 = 97, V p50 = 70. kr-04: mean S 45.8, S p95 = 90. The diagnosis is not "terrain too saturated" any more — terrain is now legal. It is that NOTHING in our frame is allowed above S65, while Kingdom Rush puts 5% of its pixels above S90 and spends all of it on actors and VFX. We have a saturation CEILING where KR has a saturation SPIKE. Same story in value: our actor pixels cluster at V38-69 with no bright accents, KR's actors carry cream/white highlights against near-black ink inside a 45 px silhouette.

**Summary:** Harness clean (exit 0, 12 manifest shots + 3 combat scenarios, battle 362 draws / 875k tris, battle-heavy 383 / 973k — all inside the 450 / 1.2M budget). The battle frame now contains 30 enemies and the UI panel is no longer stuck open, so for the first time the grading frame is actually a battle. Scale is in band across the board — tower 108x119, goblin 44-54, ratio 2.48-2.79 — which is a real fix. Shadow floor V23 is legal. Terrain saturation is legal at S50-62.

And I still picked Kingdom Rush instantly on both blind sheets, and the combat lane owns a large share of why.

The lane's own worst offence is deliberate and documented in its source comments: it ships FLOATING DAMAGE NUMERALS. battle.png carries 46/23/20/3, battle-noui carries 84/83/21, battle-heavy carries 43/31/17, combat-numbers carries 88/134/212 at 37 px cap height. There are ZERO damage numerals in any of the sixteen reference images. Bible §6 and implementation checklist item 9 say in as many words: use comic onomatopoeia, not floating damage numbers, and reserve numerals for gold and healing. The lane read that, wrote it into its own docstring, and built the numbers anyway as a "second channel". The result is a frame that shows SHUNT! and 84 within 60 px of each other — two different feedback grammars from two different games arguing over the same enemy. Worse, `physical` maps to cream #FFEFB4 (V94 S29) and the path measures V96 S62, so the most frequent readout in the game is drawn in the same value and hue family as the surface enemies walk on; and the gold-pickup readout is the same warm-yellow family, so damage and gold are not distinguishable at a glance.

The ordnance itself is better than an empty sky but off-spec in shape. An arrow's three fletch vanes (0.175 x 0.24 boxes) project bigger than its 0.115 head cone, so a volley reads at 1x as three saturated blue confetti squares dragging white smears — I had to zoom to 12x to confirm they were arrows at all, and to confirm they were pointing the right way. The magic bolt has its brightness inverted: the icosahedral "core" is a dull pale-pink faceted lump and the additive glow shell around it is brighter, which is backwards from §7's white-hot-core rule, and the glow washes a soft magenta field roughly 120 x 60 px across the bridge planks — bloom on terrain, which §3.5 explicitly excludes. The bolt body+glow measures ~28 px against a 44-54 px enemy, so it occludes more than half of what it is hitting. The splash explosion resolves as a flat white/cream dust puff with no yellow -> orange -> smoke-brown ramp, no dark smoke puffs and no ground ring (that one is vfx's, but it is the payoff of combat's splash path and it lands on empty ground with no enemy under it in the lane's own ordnance plate).

Density is still thin where it counts. Counting discrete ordnance EVENTS rather than bodies: battle-noui has 2 arrow volleys + 1 bolt = 3; battle-heavy, with 46 enemies and 8 towers, has 2. A three-arrow volley flying abreast at 1 px separation reads as one event, so the "7-11 bodies in flight" in the docstring overstates the visual result by roughly 3x. kr-01 shows four separate magenta beams, a hero shot and an artillery arc at once.

Cross-lane, the binding CONTRACT 5a ordering is not met: measured, every actor class is both darker and less saturated than the ground it stands on, and the whole frame is clipped at S65 while kr-01 reaches S97. The colour inversion was half-fixed — terrain came down, but nothing came up to replace it, so the field is now uniformly mid instead of uniformly wrong.

Credit where due: the numeral typography is genuinely Kingdom Rush (900-weight italic, heavy ink, a magnitude size ramp that works); terminal homing means the frame damage resolves is the frame the body touches; pooling, the single-draw palette-strip trick, the forked RNG stream and the MAX_BODIES ceiling are all correct and cheap. The engineering is good. It is aimed at the wrong target.

**Findings:**

- **[blocker]** Floating damage numerals ship in every gameplay frame, against bible §6 and implementation-checklist item 9, which the lane's own source docstring quotes before overriding. battle.png: 46/23/20/3. battle-noui.png: 84/83/21. battle-heavy.png: 43/31/17. combat-numbers.png: 88/134/212 with a 37 px cap height, larger than a trash enemy's entire head. Zero of the sixteen reference screenshots contain a damage numeral. In battle-noui the numeral '84' and the banner 'SHUNT!' sit 60 px apart — two feedback grammars from two different games arguing over the same enemy. This is the loudest non-Kingdom-Rush tell the combat lane owns and it is the first thing a blind critic's eye lands on.
  - FIX: Stop calling spawnDamageNumber from CombatSystem._impact entirely. Route all normal-hit feedback through the vfx banner channel (game.vfx.emit) and let the comic word carry magnitude via banner scale instead of a numeral. Keep DamageNumberField alive but restrict push() to the 'gold' and 'heal' colour keys it already defines, per bible §6 'numeric popups are reserved for gold and healing'. If numerals are wanted for tuning, gate them behind a game.debug flag that is off in every manifest scenario.
- **[blocker]** Actors are darker AND less saturated than the ground they stand on, failing CONTRACT 5a's binding cross-lane ordering for every actor class. Measured medians on battle-noui: goblin skin S57.2/V60.0 and barracks soldier S42.7/V38.8 standing on path S61.5/V96; orc S46.7/V44.3 on the same path; tower masonry S50.8/V69.0 on grass S50.0-57.3/V47.1-56.1 (value passes, saturation does not). Whole-frame S p95 is 65 against kr-01's 97 — we have a hard saturation ceiling where Kingdom Rush has a saturation spike reserved for actors and VFX. Terrain saturation was fixed (S<=62, legal) but nothing was raised to replace it, so the frame is now uniformly mid rather than uniformly inverted.
  - FIX: Render lane arbitrates. Concretely: lift actor albedos so friendly/enemy body colours land at S70-85 V65-85 and let the grade pass stop clamping the top of the saturation curve, so that a 45 px enemy silhouette carries at least one S>85 accent (cloth, crest, weapon glow) and one near-white highlight against its ink line. Report as NEEDS-render with these measured numbers; combat's contribution is to make sure ordnance and readouts sit above that new ceiling rather than under it.
- **[major]** The magic bolt's brightness is inverted and it blooms onto terrain. boltCoreGeometry is a 0.235 icosahedron on an emissiveIntensity 2.0 material inside a 0.46 additive glow sphere at opacity 0.26; in the render (combat-ordnance, bridge) the core reads as a dull pale-pink faceted lump and the glow around it is the brighter element, which is backwards from §7's 'bright core + thick tapered ribbon + soft outer glow'. The additive shell washes a soft magenta field roughly 120 x 60 px across the bridge planks — bible §3.5 excludes bloom on terrain, it is for VFX cores only. Combined body+glow measures ~28 px against a 44-54 px trash enemy, so the projectile occludes over half the target it is about to hit.
  - FIX: Drop the glow sphere to ~0.30 radius and its opacity to ~0.16 so the halo lands near §7's '~24 px glow' rather than 40 px, and raise the core's emissive (or switch it to an unlit overlay white) so the centre is the brightest pixel in the effect and reads as white-hot, per the universal 'white-hot core -> saturated mid -> saturated dark' ramp. Keep the core geometry but subdivide once more or swap to a sphere — the icosahedron facets are visible at 11 px and read as a polygon, not energy.
- **[major]** Arrow silhouette is dominated by its fletching. arrowGeometry gives the three vanes 0.175 x 0.24 boxes in allyBlue against a 0.115-radius head cone, and under the 53-degree pitch the vanes project larger and far more saturated than the head. At 1x a volley reads as three blue confetti squares dragging white smears; I had to magnify to 12x to confirm they were arrows and that they were pointing forward. The shaft is uiGold #C99B4D but composites to near-white against the ribbon trail, so the arrow is also the highest-value object in the frame — brighter than any actor, inverting the hierarchy bible §2.2 asks for.
  - FIX: Shrink the vanes to roughly 0.10 x 0.16 and move them fully behind the shaft end so they read as a tail flash, not a pennant. Darken the shaft slot from uiGold to a wood brown (something in the HEX.uiWoodDark..rockDark range) so the arrow is a dark dart with a small pewter head and a small blue tail, the way kr-05 and kr-12 draw them, and so it stops out-valuing the actors.
- **[major]** Ordnance density reads far lower than the code believes. Counting discrete visual EVENTS rather than bodies, battle-noui has 2 arrow volleys plus 1 magic bolt = 3, and battle-heavy — 46 enemies, 8 towers — has 2. The three-arrow volley launches simultaneously and flies abreast at roughly 1 px separation, so it composites into one smear and reads as a single event; the docstring's '7-11 bodies in flight' overstates the visual result by about 3x. kr-01 shows four separate magenta beams plus a hero shot plus an artillery arc in one frame.
  - FIX: Stagger the volley: give tracers a launch delay of 40-70 ms each (a negative initial t, or a queued launch in fixedUpdate) so the three arrows string out along the flight line and read as three shots. Raise arrow minFlight from 0.40 to ~0.55 s, which is a further 1.4x on expected bodies in air for free. Then re-count events in battle-noui and target 6+.
- **[major]** Splash impacts resolve as a flat white/cream dust puff. In combat-ordnance the shell detonation is a monochrome cauliflower with no yellow #FFD23F -> orange #F2802B -> smoke-brown #5A4030 ramp, no dark smoke puffs peeling off the top, no debris chips and no flat ground ring — all four are named in bible §7. It also detonates over bare path with no enemy under it, so the lane's own ordnance plate shows a splash hitting nothing.
  - FIX: NEEDS-vfx: give the 'explosion' effect the four-step colour ramp and the 3-6 dark smoke puffs. Combat's part: pass the impact's damage magnitude through in the emit opts so the vfx lane can scale the fireball, and fix the combat-ordnance scenario so the shell column's target is still alive and on screen when the plate is captured.
- **[minor]** Damage readouts collide with health bars. The anti-stack ring in spawnDamageNumber only tests against the last 8 numeral anchors, so in battle-noui the '83' lands on top of the troll's own health bar and the troll's torso, and '84' overlaps two more bars. For tall units the world-space offset (pos.y + height*0.92 + 0.55) only buys about 14 px of screen height per world unit under the 53-degree pitch, which is not enough to clear a 6-unit troll's on-screen mass.
  - FIX: If numerals survive at all, anchor them in SCREEN space via game.renderer.worldToScreen and push them a fixed 18-24 px above the enemy's projected head, and include the health-bar rect in the clash test. Better: delete them per the first blocker and the problem goes away.
- **[minor]** The combat-ordnance critic plate does not show the lane's work. Captured at --advance=0 it puts the four kinds in four different corners of a 1920x1080 frame, the mortar shell has already detonated so neither the shell body nor its tracking ground shadow (the one §6 cue that separates 'flying over' from 'lying on') can be graded, and the bullet is a 3 px gold scratch at the frame edge. A grader who does not know the scenario source will conclude the lane shipped two projectile types.
  - FIX: Freeze the four kinds mid-flight at matched t (advance ~0.20 s, not 0.35 s, and give the shell a longer baseline so it is at apex), lay the four columns out on one horizontal row, and tighten poseCamera so all four bodies plus the shell's ground shadow fit in the middle third of the frame.
- **[minor]** Screen shake fires on every splash impact at a fixed 0.14 regardless of damage or splash radius (CombatSystem._impact). Bible §6 limits shake to artillery impacts, boss slams, spawns and leaks at 3-6 px, and warns that anything more on a busy frame is nauseating. With more than one artillery tower on the board this becomes near-continuous.
  - FIX: Scale the shake by damage relative to a reference artillery shell and clamp the total: skip the call entirely below a damage threshold, and add a per-second shake budget in CombatSystem so N simultaneous splash hits do not sum.
- **[minor]** Two of three arrows in every volley are cosmetic tracers that scatter up to 0.55 world units off target and resolve nothing. In battle-noui they visibly pass beside enemies while the target dies from the invisible middle shot, which is a small but repeated break in cause and effect that Kingdom Rush never commits — every arrow you see reach an enemy connects.
  - FIX: Halve K.scatter for arrows to ~0.28 so tracers land on the target's body rather than beside it, and have the tracer's impact spark fire on the enemy silhouette rather than at its free-space landing point.

### agent `af2b9de5d` — score 61/100, shipIt=False, confidence=obvious

**Blind A/B:** Sheet A (compare/world-c1.png, ref kr-01): ours was LEFT. My blind pick was RIGHT = KINGDOM_RUSH. We lost.
Sheet B (compare/world-c1-b.png, ref kr-11): ours was RIGHT. My blind pick was LEFT = KINGDOM_RUSH. We lost.
Both picks were made at thumbnail size without hesitation; on sheet A the tell was that the left panel is a uniform faceted-polyhedron carpet with no landmark and no focal hierarchy, on sheet B the tell was that the right panel's field is empty lawn while the left is dense hand-painted terrain with readable actors. Neither pick was close.

**Scale:** Measured on shots/c1-world/battle.png @1920x1080 by column/row profile against a hue-masked grass background, cross-checked on 10px-grid crops.

TOWERS (body, excluding crew figures):
- Archer (left, x155-274): 101 w x 107 h, aspect 0.94. With the archer crew on the parapet: 101 x 124, aspect 0.81.
- Barracks (left): 107 w x 117 h, aspect 0.91.
- Artillery (left): 107 w x 117 h, aspect 0.91.
- Mage (mid): ~110 w x ~112 h, aspect ~0.98.
Heights 107-124 px -> IN BAND (100-140). Widths 101-110 px -> IN BAND (95-130).
Aspect w/h 0.86-0.98 -> BELOW the 0.95 floor on 3 of 4 families; archer-with-crew at 0.81 is 15% under. Still chess-piece-leaning, though far better than round 1.

TRASH ENEMY: the isolated melee unit on the bridge (abs 985-1010 x, 649-692 y) measures 38 w x 43 h -> IN BAND (40-55), sitting on the floor of it.
BARRACKS SOLDIER (right path, abs ~1617-1657 x, 580-624 y): 40 w x 44 h -> 2% under the 45-55 band, effectively in band.
CASTER/RANGED ENEMY (abs 1425-1450 x, 269-332 y): 25 w x 63 h -> 5% over the 50-60 band, and aspect 0.40 is a very thin blob.

TOWER:TRASH RATIO = 117 / 43 = 2.72 : 1 -> IN BAND (2.4-2.8). Both the ratio and the absolute bands are satisfied simultaneously; that is a genuine win over wave B.

BUILD PLOT PAD (world lane, abs 390-477 x, 679-752 y): 88 w x 73 h. Spec is ~100 x ~50 (bible 4.1: 90-110 x 45-55). Height is 33% over the 55 max and 46% over the 50 nominal -> OUT OF BAND BY >20%, blocker. The squash is 0.83, i.e. the pad was built at the 0.80 ground-circle squash instead of the tighter ~0.50 squash the reference pads actually use.

Camera: level cameraHome viewHeight = 46, pitch 0.925 rad (53.0 deg) -> compliant.
Draws 362 (battle) / 383 (battle-heavy) vs 450 budget; tris 866k-964k vs 1.2M -> compliant.

**Colour:** Measured on shots/c1-world/battle-noui.png. Terrain = all hue-62-178 pixels frame-wide; actors = non-green pixels inside tight per-actor bboxes. Medians.

TERRAIN
- Grass, frame-wide: H 104.6, S 51.6, V 49.8 (S p90 = 63).
- Grass, centre field: S 51.2 / V 48.6. Grass, mid-right: S 57.9 / V 56.9.
- Path sand (lit): S 56-59, V 96.9 -> the path is the highest-value surface in the frame. Bible 2.2 satisfied.
- Water: S 62.6, V 90.6.
- Build plot pad: H 37.9, S 58.1, V 82.4.
=> TERRAIN SATURATION CEILING S<=82: PASS (S 51.6, comfortable).

SHADOW FLOOR
- V 1st percentile across the whole frame = 22.7. Fraction of pixels below V22 = 0.000.
=> SHADOW FLOOR V>=22: PASS. The wave-B V3 boss floor is gone.

ACTORS vs GROUND (contract 5a: actors must be brighter AND more saturated than the ground)
- Tower archer-L:    S 48.8 / V 66.7
- Tower barracks-L:  S 46.2 / V 64.7
- Tower artillery-L: S 42.0 / V 54.1
- Tower mage-mid:    S 46.6 / V 60.8
- Friendly soldiers (right path): S 54.3 / V 69.8; (bridge group) S 53.1 / V 54.9
- Enemy (bridge):    S 49.8 / V 55.9
- Enemy (caster):    S 45.8 / V 52.5
- Enemy (cluster):   S 51.6 / V 63.1
Ground reference: S 51.6 / V 49.8.
=> VALUE ORDERING: PASS. Every actor sits V 52-70 against ground V 49.8. The wave-B inversion (towers V42-47 on grass V57) is fixed.
=> SATURATION ORDERING: FAIL. All four towers (S 42.0-48.8) and two of three enemies (S 45.8, S 49.8) are AT OR BELOW the ground's S 51.6. Only the friendly soldiers (S 53-54) clear it, by 2 points. Nothing in the frame pops by saturation; everything sits in one 42-54 band. The wave-B inversion was not fixed, it was flattened.

FRAME LEVEL vs REFERENCE (all resampled to 1920x1080)
- ours:  S 51.3 / V 52.9 / Vstd 20.3 / centre V 66.7 / corners V 44.7
- kr-01: S 63.7 / V 69.8 / Vstd 22.5 / centre V 84.3 / corners V 63.1
- kr-11: S 60.9 / V 62.4 / Vstd 20.5 / centre V 76.9 / corners V 51.0
The vignette delta is correct (ours 22.0 vs 21.2/25.9 reference) but the absolute level is 10-17 V and 10-12 S below Kingdom Rush. The authored grassKey 0x83c624 is V77.6/S81.8; it renders on screen at V ~50. TerrainPainter's shade/AO bake is eating ~28 value points off the painted palette. The frame reads overcast.

**Summary:** Harness clean: 12/12 shots, zero page errors, 362 draws in battle and 383 in battle-heavy against a 450 budget, 866k-964k tris against 1.2M. Camera is compliant (viewHeight 46, pitch 53.0 deg). This is a real wave-C improvement and it is measurable: the wave-B value inversion is fixed (every actor sits V 52-70 against ground V 49.8), the shadow floor holds (V p01 = 22.7, zero pixels under V22), terrain saturation is well under the S<=82 ceiling, tower heights 107-124 px and widths 101-110 px are in band, trash lands at 43 px and the tower:trash ratio is 2.72:1 — the two numbers that were never simultaneously satisfiable in wave B now both pass.

It still lost both blind A/Bs at thumbnail size, without hesitation, and the reasons are all world-lane.

The dominant tell is the foliage. Every canopy and bush is a cluster of IcosahedronGeometry(1,0) — 20-face polyhedra — and the ink pass draws a dark line on each interior facet crease, so you can read the wireframe of individual bushes at 1:1. That is 74% of the frame, and bible 3.3 says terrain carries no outline at all. Next to kr-11's painted canopies our panel reads as an asset-pack diorama and the critic's eye lands on it before anything else.

Second: the frame is 10-17 value points and 10-12 saturation points below Kingdom Rush (ours V52.9/S51.3, kr-01 V69.8/S63.7, kr-11 V62.4/S60.9). The vignette shape is right; the whole curve is shifted down. The authored grassKey 0x83c624 is V77.6 and renders at V50 — TerrainPainter's shade/AO bake is eating 28 value points before anything else touches the pixel. The result is an overcast field, and because the bake flattened the terrain's saturation down to 51.6 rather than the actors' up, the CONTRACT 5a chroma ordering still fails: all four towers (S42-49) and two of three enemies (S46, S50) sit at or below the ground they stand on. Wave B's inversion was flattened, not inverted back.

Third: the map has no gateways and no landmark. The spawn portal exists in greenfields.js but on screen it is a boulder pile 90% behind the HUD pills, with a cave mouth that does not connect to the road — the lane starts as a blunt stub 180 px inside the left frame edge, in open grass, despite the file comment claiming it enters from behind the edge. The exit keep sits beside the lane with no arch the path passes through, so the leak point is unexplained. The river ends in a rounded cul-de-sac. There is not one authored focal feature anywhere in the frame; three large lawn pockets carry nothing but clones of the same two bush meshes, and the bottom 15% proscenium is an undifferentiated dark tree mush at V45.

Fourth, and the only hard out-of-band measurement in my lane: build plot pads are 88 x 73 px against the ~100 x 50 spec — 33% over the height ceiling — and they are painted a saturated warm tan (S58/V82) in the same hue family as the lane, where bible 2.2 wants the one pure-neutral low-saturation shape in the terrain. Twelve of them are among the loudest objects in level-overview.png.

Score 61 — good indie. The bones are right: composition legible, path is correctly the brightest surface at V97, scale discipline finally holds, plot siting is sensible, performance has headroom. Fix the foliage geometry and its ink, lift the terrain bake back toward the authored palette while dropping grass chroma to 42-48, rebuild the two gateways so the road enters and exits through architecture, and shrink and neutralise the plots — those four changes are what stand between this and a frame a player would have to look twice at.

**Findings:**

- **[blocker]** CONTRACT 5a saturation ordering is not met. Terrain grass sits at S 51.6; all four towers measure S 42.0-48.8 and two of three sampled enemies measure S 45.8 and S 49.8 — at or below the ground they stand on. Only the friendly soldiers (S 53-54) clear the terrain, by 2 points. The whole frame lives in a 42-54 saturation band, so nothing separates by chroma; the only separation left is value, and value alone is not enough at 40 px (see both blind sheets).
  - FIX: World lane owns the terrain half of this. Drop the grass field to S 40-46 while lifting its value (see next finding) so the field becomes the low-chroma stage it is in kr-11: currently grassKey 0x83c624 is S82/V78 authored, and the bake turns it into S52/V50 — the worst of both. Target painted grass at roughly H95-105 / S 42-48 / V 62-70 on screen. Then the existing tower stone (S46) and enemy hues (S46-52) clear it without any other lane touching a material. Re-measure with the same hue-mask method and require ground S at least 8 points below the median actor S.
- **[blocker]** 74% of the frame is foliage built from IcosahedronGeometry(1,0) — 20-face polyhedra — and the ink pass draws a dark line on every interior facet crease. You can read the wireframe of individual bushes at 1:1 (clearest in the crop around x1550-1920 / y560-920 of world-framing.png). Bible 3.3 is explicit: 'Terrain and background have no outline at all'. This is what both blind sheets were decided on: at thumbnail size our panel reads as a low-poly 3D asset pack and kr-01/kr-11 read as painted art.
  - FIX: Two changes in Props.js. (1) Subdivide the canopy lobes to IcosahedronGeometry(1,1) (80 faces) and compute smooth vertex normals on the canopy meshes only, keeping flat facets on rocks and outcrops where faceting is correct. At a 2.35-unit lobe (~50 px on screen) 80 faces puts the crease angle under the ink threshold. (2) Tag foliage so the crease/normal-discontinuity edge pass skips it and only the outer silhouette line survives — NEEDS-render: an opt-out flag on the ink material, e.g. materials.stylized({ ink: 'silhouette' }). Verify by re-running the g_water crop: no triangle edges should be visible inside any bush.
- **[blocker]** Build plot pads measure 88 px wide x 73 px tall (abs 390-477 x, 679-752 y in world-framing.png) against the CONTRACT 5a spec of ~100 x ~50 — 33% over the 55 px height ceiling, 46% over nominal. They are also the wrong colour: H37.9 / S58.1 / V82.4, a saturated warm tan in the same hue family as the lane, where bible 2.2 calls for 'the only pure-neutral, low-saturation shapes in the terrain', ~#C0AB94 (S23/V75). With twelve of them on screen they are among the loudest shapes in level-overview.png and they read as more dirt, not as slots.
  - FIX: In Plots.js, change the pad ellipse from the 0.80 ground squash to ~0.50 (the reference pads are drawn tighter than a true ground circle because they are stylised) and set radius so the on-screen major axis lands at 95-105 px: currently plotRadius 1.95 at 88 px means widen slightly to ~2.2 and squash the minor axis to ~50 px. Repaint the fill to S 20-28 / V 72-78 neutral bone. Drop the heavy dark stone rim ring — it currently makes each plot read as a cistern — and replace the white square signpost with the cream flag-on-a-stick from kr-14/kr-12.
- **[major]** The whole frame is 10-17 value points darker and 10-12 saturation points flatter than the reference. Ours: median V 52.9 / S 51.3, centre V 66.7. kr-01: V 69.8 / S 63.7, centre V 84.3. kr-11: V 62.4 / S 60.9, centre V 76.9. The vignette shape is right (delta 22.0 vs 21.2/25.9) but the whole curve is shifted down. Authored grassKey 0x83c624 is V77.6; it renders at V ~50 — TerrainPainter's shade/AO bake is removing 28 value points from the painted palette before anything else touches it.
  - FIX: Audit the shade/AO multiply chain in TerrainPainter.js: the painted palette should survive to screen within ~8 V points, not 28. Reduce the global AO/shadow multiply so lit grass lands at V 62-70 and the centre band at V 76-84, and let the contact-shadow decals under actors (which are already correct) do the darkening locally instead of a field-wide multiply. Target: frame median V 62-68, centre V 76-82, corners V 50-58, keeping the 22-point centre-to-corner delta you already have.
- **[major]** The spawn is invisible. greenfields.js places a portal at (-34.5,-18.5) but on screen it is a grey boulder outcrop in the top-left corner, 90% occluded by the HUD lives/gold/wave pills (bible 1.4 reserves top-left ~420x140 px for chrome), with only a small dark violet notch reading as the cave mouth — and it does not connect to the road. The lane's first waypoint is x=-33.2 against frame.minX=-40.9, so the path visibly begins as a blunt rounded stub 180 px inside the left frame edge, in open grass (see the g_spawn crop of world-framing.png: origin 120,180). Enemies walk out of a lawn.
  - FIX: Move the portal onto the lane: put the arch at the lane's first waypoint and extend the waypoint list out past frame.minX (e.g. prepend {x:-44,z:-18}) so the road runs off the left edge as the file's own comment claims it does. Site the portal below the HUD reserve — around z=-12 rather than z=-18.5 — or push the whole spawn to the mid-left edge. Widen the cave mouth so the dark opening is at least 40 px across and give it the warm interior glow kr-06 uses, and lay a short apron of path texture from the mouth to the first waypoint so the road reads as continuous.
- **[major]** The exit gate does not receive the road. The keep at (34.3,12.8) sits beside the lane rather than astride it: the path runs down-left past the near tower and simply stops on grass (crop g_exit2, abs 1480-1920 x, 400-920 y). There is no arch, no portcullis, no doorway the path passes through — the only opening-shaped feature is a staircase that runs up and over the wall. Structurally it reads as a bandstand on a pier. The leak point, which the player must understand instantly, is unexplained.
  - FIX: Rotate and translate the gate in Structures.js/greenfields.js so its arch axis is colinear with the lane tangent at the goal waypoint, and move the goal waypoint to the arch's threshold. Cut a real opening: a dark arch at least 50 px wide with a visible portcullis grille and a warm interior, flanked by the two round towers, banners on the parapet. Run the lane texture 2-3 units through the arch so the road terminates inside the gate, not next to it. Push the goal past frame.maxX (40.9) so the road exits the frame like kr-06's does.
- **[major]** The river is a bathtub. Its northern end (abs ~640-880 x, 150-320 y) is a rounded cul-de-sac walled by a tan cliff — water that begins nowhere. The surface is a single flat value (S 62.6 / V 90.6) with faint horizontal ripple lines: no shallow-rim / deep-centre value split, no shoreline foam, no specular sparkles. Bible 2.1 gives two river values for a reason (#6ED4C7 shallow, #3AAF9F mid). At V90.6 the water is also competing with the path (V96.9) for the frame's brightest surface, which weakens the path's read.
  - FIX: In Water.js, add a depth-driven two-stop ramp: shallow rim #6ED4C7 at the bank, mid #3AAF9F down the channel centre, so median water V lands ~72-78 and the path stays uncontested at V95+. Add a 3-5 px cream foam lip where water meets bank, and a handful of small pooled bright ellipses for specular. Then either run the river off the top frame edge (extend waypoints past frame.minZ -29.8) or turn the north end into a waterfall spilling off the ridge — kr-13 does exactly this and it also gives the map its missing landmark.
- **[major]** The map has no landmark and no focal hierarchy. Every one of the 16 reference frames has a single dominant non-playable feature that anchors the eye — kr-01's giant face-tree top-left plus a waterfall bottom-left, kr-11's waterfall pool, kr-13's temple. Ours is a uniform field: 74% green, one hue family, with three large empty lawn pockets (around abs 1150-1500 x / 700-900 y, 200-500 x / 850-1030 y, and 850-1100 x / 200-400 y) carrying nothing but scattered clones of the same two bush meshes. The bottom 15% band is an undifferentiated dark mush of overlapping treeCanopy instances at V45.1 — the proscenium reads as more field getting darker, not as a designed frame.
  - FIX: Add one authored hero landmark to greenfields.js landmarks — the natural choice is a cliff-and-waterfall feeding the river's north end, at the top-centre where the ridge already is, cut off by the top frame edge. Then break the bottom band with two or three distinct near-edge silhouettes instead of ten identical canopies: a fallen mossy log, a boulder cluster, a broken cart. Fill the empty lawn pockets with hue-foreign props at bible-3.4 density: red-capped mushroom clumps, a small fenced vegetable patch, a stone shrine, a deer — anything that is not another green icosphere.
- **[minor]** Trees and bushes share one shape language. treeBroad, treeRound, bushA and bushB are all clusters of 2-3 scaled icosahedra with a vertical colour ramp; only treePine (stepped cone) and treeDead differ. At 40 px black-blob scale (bible 4.2) a bush and a broadleaf tree are the same silhouette at two sizes, so the frame reads as one prop repeated ~200 times.
  - FIX: Give each foliage family a distinct silhouette gesture the way kr-11 does: broadleaf = a clear vertical trunk with an offset asymmetric crown; bush = a low wide mound with a flat top and no trunk; topiary = a stacked two-ball with a visible waist; add a palm/fern with radiating fronds. Also widen the placement scale jitter — the current range(0.85,1.45) leaves every instance within one size class.
- **[minor]** The lane carries centreline-parallel arc banding — light and dark arcs that follow the path spline (clearly visible contrast-boosted in the crop at abs 1150-1600 x, 300-480 y). It reads as an extruded ribbon with a UV gradient, not a worn trail. Bible 3.4 says the path should be the least textured surface in the frame, and what texture it has should be sparse pebbles and one or two cracks, never structure that tracks the spline.
  - FIX: In TerrainPainter.js remove the along-path gradient term from the lane paint and replace it with spline-independent noise: flat base value plus 15-25 hand-scattered pebble dots and two or three short irregular cracks per screen. Keep the warm brown rim (#8F5724-family) — that part is correct and reads well.
- **[minor]** The riverbank apron is close enough to the lane in hue to read as a second walkable path at a glance. Bank tan sits around H40 against the lane's H44; only value separates them (V ~65 vs V ~97). In level-overview.png the bank strip running down the river's east side scans as a path spur.
  - FIX: Rotate the bank hue away from the lane — toward H25-30 warm brown or H50-55 olive-sand — and drop its saturation another 10 points so it is unambiguously terrain. The lane must stay the only pale-yellow ribbon in the frame.
- **[minor]** Regular horizontal banding in the grass at 4.7 px and 6.4 px period, 11-13x above the local noise floor (FFT over the flat grass patch at abs 200-456 x, 880-1008 y). It is subtle at 1:1 but it is a mechanical, resolution-locked artifact across a field that should read as hand-painted, and it does not scale with ground distance.
  - FIX: Find the source in TerrainPainter's detail layer — most likely a dither or scanline term baked at texture resolution rather than in world units. Either remove it or replace it with the bible-3.4 vocabulary: 3-6 px hand-placed blade/star marks scattered at world-space density, which is what produces kr-01's and kr-11's grass texture.
- **[minor]** Tower aspect ratio w/h measures 0.86-0.98 across the four families (archer 0.94 body / 0.81 with crew, barracks 0.91, artillery 0.91, mage ~0.98) against the CONTRACT 5a band of 0.95-1.15. Heights and widths are individually in band and the 2.72:1 tower:trash ratio is in band, so this is the last piece of the round-1 chess-piece problem still outstanding.
  - FIX: NEEDS-towers: widen the base footprint ~10-15% on archer, barracks and artillery, or shave equivalent height off the parapet, so w/h lands at 1.00-1.10. Note the archer's crew figure on the parapet adds 17 px of height and no width — if the crew is counted in the silhouette it needs to be tucked lower into the crenellations.

### agent `a5a349357` — score 46/100, shipIt=False, confidence=obvious

**Blind A/B:** Sheet A (enemies-c1, vs kr-01): ours was LEFT, I blind-picked RIGHT -> I picked Kingdom Rush. Sheet B (enemies-c1-b, vs kr-12): ours was RIGHT, I blind-picked LEFT -> Kingdom Rush again. Blind pick was NOT ours on either sheet; both unblinds report picked=KINGDOM_RUSH, oursWon=false. Neither call was close - in both sheets the KR panel had dozens of individually readable, brightly-lit little characters with faces and ink lines standing out against a darker field, while our panel had a handful of dark faceted polygon assemblies sinking into a bright path.

**Scale:** Measured on shots/c1-enemies/battle.png @1920x1080, cameraHome. Towers: mid archer x1190-1297/y398-530 = 107w x 132h, aspect 0.81; left archer x161-262/y349-470 = 101w x 121h, aspect 0.83. TOWER ASPECT 0.81-0.83 vs the 0.95-1.15 band = 13-15% under (towers lane, not this one). Tower heights 121-132 are IN the 100-140 band; widths 101-107 IN the 95-130 band. Trash: Goblin 46px tall x 37 wide (measured 71.5x58 in enemies-boss then normalised by the build-pad ruler, 141px there vs 91px in battle; corroborated at ~45px in battle.png x1413-1438) - IN the 40-55 band. Dire Wolf 37px tall x 79 wide (battle.png x1552-1631, y494-531) - 7.5% UNDER the 40px floor and grotesquely wide. TOWER:TRASH RATIO = 132/46 = 2.87:1 on the goblin (band 2.4-2.8, ~2.5% over the ceiling - effectively fixed, was 3.25:1 in wave B) but 132/37 = 3.57:1 on the wolf, 27% over. Other classes: Shaman (caster) 70px tall (battle-noui x1470-1520, y294-364) vs the 50-60 band = +17% OVER. Troll (elite) 91 x 94px (enemies-scale, cameraHome) - in the 90-140 band at the floor. Warlord (boss) 190-203px tall x 190 wide at the 1.55x enemies-boss camera = 123-131px at cameraHome, against a 200-350 band: 35-38% UNDER, and identical in height to an archer tower. That is the one scale blocker.

**Colour:** Measured on shots/c1-enemies/battle-noui.png, medians over masked regions. TERRAIN: grass S 51.6 / V 49.8 (n=1.52M), path S 54.6 / V 78.8 (n=372k), combined S 52.4 / V 54.1. Terrain saturation ceiling S<=82: PASS (was 100 in wave B - genuinely fixed). Shadow floor: frame-wide V minimum = 22.7, p1 = 22.7, so V>=22 PASS (clamped exactly at the floor; boss no longer bottoms out at V3). ORDERING: FAIL for every actor class. Towers S 44.2 / V 49.4. Friendly units S 42.9 / V 43.5. Enemies S 41.0 / V 42.0. All three are LESS saturated AND DARKER than the S 52.4 / V 54.1 ground. The enemy case is the worst because enemies stand on the path, not the grass: goblins on the march column measure S 50.0 / V 50.2 against the path directly under them at S 61.5 / V 95.7 - 45.5 V points DARKER and 11.5 S points less saturated than the surface they walk on. Reference check on the same masks: kr-01 pigs V 86.7 on grass V 72.2 (+14.5); kr-12 enemy clump V 89.8 on grass V 63.9 (+25.9). Kingdom Rush puts actors 15-26 V ABOVE the ground; we put them 12-46 V BELOW it. The inversion the contract calls out is NOT fixed - only the terrain half of it is. Team-colour collision measured too: Dire Wolf blue H209 S41.1 V43.9 vs friendly soldier blue H217 S41.0 V38.4 - 8 degrees of hue, identical saturation, 5.5 V apart.

**Summary:** Harness is green (0 errors, 28 enemies in the battle frame so the >=12 assert passes, 362-383 draws against a 450 budget, 866-964k tris against 1.2M) and this is a real improvement on wave B's 38: the roster now has faces, the hues are genuinely off-biome, the goblin has come into its 40-55px band and the tower:trash ratio is 2.87:1 versus 3.25:1 last wave, and batching is clean and deterministic. But both blind A/B sheets picked Kingdom Rush immediately and neither was close, for reasons that measure out precisely. The cross-lane value ordering is NOT fixed - only the terrain half is. Terrain S is now 52 (ceiling 82, was 100) and the shadow floor sits at V22.7 (>=22), but every actor class is still darker and flatter than the ground: enemies median S 41.0 / V 42.0 against terrain S 52.4 / V 54.1, and goblins on the path measure V 50 against a path at V 96 - 45 points DARKER than what they walk on, where kr-01 and kr-12 put their enemies 15-26 points BRIGHTER. That single number explains the swarm frame reading as a brown caterpillar and the bridge goblins being invisible. On top of it: the boss is 123-131px at shipping scale against a 200-350 band (37% under, and no taller than an archer tower), the Dire Wolf is H209 S41 V44 against the friendly soldier's H217 S41 V38 and is literally the player's team colour, and there is not one pixel of ink on any enemy at any zoom despite bible 3.3 making a 3px non-black contour non-negotiable. Underneath those, the models are assemblies of detached boxes that shatter into confetti in the 40px silhouette test, gouraud facet seams make them read as low-poly 3D rather than painted 2D, the shieldbearer wears a crusader cross, and the harpies have no detached ground shadow. Scale work: goblin 46px, wolf 37px, shaman 70px (+17%), troll 91px, tower 101-107 x 121-132 at aspect 0.81 (a towers-lane miss). NEEDS-towers: tower width/height aspect 0.81-0.83 against a 0.95-1.15 band; the towers are 13-15% too narrow and that is inflating my tower:trash ratio. NEEDS-render: verify the G-buffer ink pass is actually classifying InstancedMesh enemy parts as inkable - if it is not, no amount of enemy-side work will produce an outline. NEEDS-vfx: the slow/shield status bubbles in enemies-hp.png are opaque enough to completely swallow the enemy model; bible 6 wants a colour tint on the sprite, not a glowing sphere over it. Score 46, shipIt false.

**Findings:**

- **[blocker]** FIGURE/GROUND IS STILL INVERTED FOR ENEMIES - the single biggest 'not Kingdom Rush' tell and the one this wave was supposed to close. Goblins walking the path measure median V 50.2 / S 50.0 against a path measuring V 95.7 / S 61.5 directly under their feet: the enemy is 45 value points DARKER than the surface it stands on. Frame-wide, enemies sit at S 41.0 / V 42.0 against terrain at S 52.4 / V 54.1. The reference does the opposite: kr-01 pigs are V 86.7 on V 72.2 grass (+14.5), kr-12 enemies are V 89.8 on V 63.9 grass (+25.9). That is a 60-72 point swing in the wrong direction. This is why enemies-swarm.png reads as one brown caterpillar and why gg_bridge shows goblins that literally vanish into the bridge planks. enemyDefs.js claims 'NO enemy surface is authored below V 30' and 'lit faces reach V85+', but the rendered median is V 50 - whatever is between the authored albedo and the lit pixel is crushing 35+ points of value.
  - FIX: Do not fix this by desaturating terrain again. Raise the enemies. (1) Re-author every skin/cloth/plate base albedo so the LIT face lands V 85-92 and the shadow face never goes below V 55 - roughly +30 V on current values. (2) Add a per-enemy warm top-left key lift in the enemy material (a cheap hemisphere/rim term at the batch level) so the upper 60% of every model reads V 80+. (3) Add a 2-3px bright warm rim on the upper-left silhouette edge (bible 2.2: 'Enemy silhouettes are additionally lifted by a thin bright rim'). Target: re-run the same mask and get enemy median V >= 70 and >= terrain V + 12, verified against the path (V 96), not just the grass.
- **[blocker]** THE BOSS IS THE SIZE OF AN ARCHER TOWER. Gorehorn measures 190-203px tall at the enemies-boss camera, which the build-pad ruler puts at 1.55x cameraHome (pad 141px there vs 91px in battle.png) - so ~123-131px at shipping scale, against a 200-350px band. 37% under the floor, and dead level with a 121-132px archer tower. def.height is 8.4 world units; the projection needs ~12-14 to land in band. A final-wave boss that a player cannot instantly distinguish from a building is a failed encounter, not a scale nit.
  - FIX: Raise warlord def.height from 8.4 to ~13.0 and radius from 2.35 to ~3.0, then RE-MEASURE on a cameraHome frame (enemies-boss currently poses its own camera, so it cannot be used as a ruler). Target 210-250px tall - comfortably inside 200-350 and under the '2x a tower' ceiling of ~264. Widen the horned helm and the cliff pauldrons proportionally so the width grows with it; the silhouette gesture is already the right idea, it is just a quarter of the size it needs to be.
- **[blocker]** THE DIRE WOLF WEARS THE PLAYER'S TEAM COLOUR. Enemy wolf blue measures H209 S41.1 V43.9; the friendly barracks soldier's armour and shield measure H217 S41.0 V38.4. Eight degrees of hue, identical saturation, five points of value. In battle.png at x1552-1631 the wolf is drawn overlapping three blue soldiers and is indistinguishable from them at a glance - I had to crop and enlarge to work out which was which. Bible 4.2 is explicit: 'player units carry blue/white/gold; enemies carry red/green/violet/bone... in the melee scrums you can still count friendlies vs hostiles.' The enemyDefs comment justifies slate blue as 'the one low-saturation type, foreign to the biome', which is true of the grass and false of the army standing next to it.
  - FIX: Pull PELT off the blue ramp entirely. The roster has no bone/undead entry - make the wolf BONE-GREY-GREEN (kr-02/kr-08 undead ramp #9EB6A4 -> #94A98B) lifted to V 80+, or push it to a cold violet-grey around H270 to join the troll faction. Either clears the biome AND the player's blue. Then re-measure hue separation: require >= 45 degrees from H217 or a >= 25 V gap from the soldier.
- **[blocker]** NO INK LINE ON ANY ENEMY. At maximum zoom (enemy-closeup.png, the goblin at 1080px) there is not a single dark contour anywhere on the silhouette - only gouraud facet shading running straight into the background. Bible 3.3 mandates 2-4px (3px norm) non-black outlines on gameplay-critical actors and explicitly notes 'they are the only outlined objects on screen', which is a large part of why KR actors pop. Without it the enemies are 3D props sitting in the scene rather than drawn characters on top of it, and at 40-46px they dissolve into the terrain.
  - FIX: EnemyBatches already parents into a named scene child so GBuffer classifies these as inkable actors - verify that path is actually firing for instanced meshes (a per-enemy check would show whether the G-buffer id is being written for InstancedMesh). If the render lane's ink pass does not cover instanced actors, that is a NEEDS-render line, but the enemies lane should also add a cheap per-model backface-expanded shell at ~3px screen-equivalent in a dark saturated version of each model's own local colour (goblin ~#4A1A10, troll ~#2A0F35, wolf ~#16303E), thickened on the underside and thinned on the upper-left per bible 3.3.
- **[major]** SILHOUETTES FRAGMENT INTO CONFETTI - the models fail the bible 4.2 40px black-blob test. I rendered the roster as pure black at ~40px: the goblin breaks into six disconnected specks (ear spikes float free of the head, the knee and ankle boxes are separated from the shin by visible gaps), the wolf merges into whatever is beside it with no leg or head separation, and the orc is an undifferentiated mass. Only the shieldbearer and the shaman are nameable. enemy-closeup.png shows why: the limbs are literally detached rectangular blocks with air between them, and there are no arms at all on the goblin. 'One dominant silhouette gesture per actor' is not satisfiable when the actor is a loose pile of boxes.
  - FIX: Close every joint gap - the shin, knee and foot must be one continuous mass at 40px. Give the goblin actual arms with a weapon (currently there is nothing between the shoulders and the loincloth). Then run the test yourself: render each type as pure black at 40px on white and confirm you can name it. The stated gestures ('EARS wider than the whole body', 'head thrust past the front paws') are the right ideas but they are not surviving the downsample because the shapes are too thin and too separated to hold at that size - thicken the ear plates and the wolf's muzzle by 2-3x.
- **[major]** FACETED GOURAUD SHADING WITH VISIBLE TRIANGLE SEAMS reads as 'generic low-poly Unity asset', which is the exact style the bible warns against. enemy-closeup.png shows hard triangular facet breaks across the goblin's cheek, brow, belly and thigh. Bible 3 opens with 'Kingdom Rush is painterly hand-drawn 2D, not cel-shaded 3D' and 3.4 specifies broad flat colour with a handful of deliberate value breaks. Our surfaces have ten small arbitrary value breaks per limb, none of them where a painter would put one.
  - FIX: Flatten the shading to 2-3 discrete steps per body part with the break placed deliberately at the form's turn (upper-left lit / lower-right shadow), not per-triangle. Either weld normals so each part shades as one smooth mass and then posterise, or bake flat per-face colours chosen by hand. Also drop the polygon count on the head - the facets are only visible because the head is subdivided; a simpler head with a painted value split will read as more hand-drawn, not less.
- **[major]** THE SHIELDBEARER FLIES A CRUSADER FLAG. Its front face is a crimson tower shield with a large cream cross - the single most recognisable FRIENDLY/holy-order emblem in the genre, and structurally the same motif as the player soldiers' gold-cross-on-blue shield seen at x1600-1660 in battle-noui. In the silhouette test it is the ONLY enemy that reads cleanly, and what it reads as is a knight templar. enemyDefs.js even comments 'bone-cream plate over a crimson shield: bible 4.2 team colour' - the intent was right and the glyph choice undoes it.
  - FIX: Replace the cross with an orcish device: a crude bone/tusk sigil, a jagged eye, or three claw slashes, in bone-cream on crimson so the value contrast survives. Keep the flat-wall silhouette, which is genuinely good.
- **[major]** HARPIES HAVE NO DETACHED GROUND SHADOW and their wings do not read as wings. Zoomed on enemies-flyers.png over water and grass there is no shadow ellipse anywhere below the bodies. Bible 4.2: 'Flyers are unambiguous: wings, a DETACHED shadow well below the body, and they travel off-path in a straight line'; 3.5 lists the detached shadow as one of the five depth cues. Without it there is no way to tell a flyer from a ground unit that happens to be drawn high on screen. The wings themselves are three stacked hard-edged triangles with visible gaps between them and the body - they read as pennants on a pole, and the pink body below reads as a plucked chicken.
  - FIX: Draw a squashed contact ellipse on the ground plane at 0.80 squash directly under each flyer's world XZ, offset well below the body (the flight altitude), softer and ~60% the opacity of a ground unit's shadow - bible 3.2/3.5. Rebuild the wing as one continuous chord-tapered membrane attached to the shoulder, with a visible flap arc in the anim, rather than three detached triangles.
- **[major]** THE SHAMAN IS 17% OVER ITS BAND at 70px measured (battle-noui, x1470-1520, y294-364) against the 50-60px ranged/caster band. It is also taller than a barracks soldier by 15px, which breaks the fair-duel read the contract asks for on the trash/soldier pairing. def.height 3.40 needs to come down to about 2.9.
  - FIX: Drop shaman height 3.40 -> 2.90 and re-measure on a cameraHome frame; target 55-58px. Keep the flared robe width so the silhouette stays distinct at the smaller size - it is one of the two types that currently passes the blob test.
- **[major]** FACES EXIST BUT DO NOT SURVIVE THE BATTLE FRAME. This wave's headline fix is real at closeup - enemy-portraits.png and enemy-closeup.png show eyes, brows, snouts and teeth. But the head is roughly 25% of the model height, so on a 46px goblin the eyes are 2-3px and gone. In kr-01 and kr-11 the head is 35-45% of the sprite and the eyes are 4-6px with a visible dark pupil, which is why you read expression at 40px. Our eyes are also cream ovals with a rectangular dark BAR instead of a pupil, so even at closeup there is no gaze direction.
  - FIX: Push head-to-body ratio to ~1:2.5 on all bipeds (bigger head, shorter body, same total pixel height - this is how KR gets faces to read at 45px). Replace the rectangular pupil bar with a round dark pupil offset toward the travel direction, and darken the eye socket ring so the eye reads as a dark-light-dark sandwich at 3px. Verify by cropping a goblin out of battle.png at 1:1 and checking you can see two eyes.
- **[major]** THE DIRE WOLF IS 79px WIDE AND 37px TALL and reads as a fish. It is 7.5% under the 40px trash floor on height while being wider than a tower is at its base, and against a 132px tower it produces a 3.57:1 ratio - 27% over the 2.4-2.8 ceiling. In enemies-lineup.png and closeup-enemies.png it presents as a smooth blue-grey torpedo with a small head bolted to one end; no legs separate from the body, no shoulder, no haunch.
  - FIX: Compress the body length ~25% and raise the shoulder so the standing height lands 42-46px (matching the goblin), which also brings the ratio to ~2.9:1. Cut deep notches between the four legs and the belly so the black blob shows daylight under the animal - that gap is what makes a quadruped read as a quadruped at 40px (see the kr-01 boars).
- **[minor]** CORPSES ARE FEATURELESS SLABS. death-0.6.png shows deaths resolving into flat coloured planks - one is a bare purple pill on a grey rectangle - with no recognisable creature form, and by 2.0s (enemies-death.png) the path is completely empty. Bible 6 wants 'a 4-6 frame squash-and-fall to a flat corpse sprite that then fades over ~1.5s. Corpses linger. kr-01 has visible flattened corpses on the path.'
  - FIX: Make the corpse a squashed version of the actual model (scale Y to ~0.25, splay the limbs) rather than a substituted slab, and hold it at full opacity for ~1.2s before a 1.5s fade so a busy frame accumulates visible casualties the way kr-01 does.
- **[minor]** THE enemies-scale RULER FRAME IS UNUSABLE AS A RULER. It spawns goblin, orc and troll at the same path distance and they end up stacked on top of one another on the bridge (see sc_en2 crop), so none of the three can be measured without guessing where one ends and the next begins. That is presumably how the builder ended up quoting a goblin measurement that does not match what the shipping frame shows.
  - FIX: Separate the three subjects laterally by at least 2.5 world units and put them on open grass, not on the bridge - the whole point of the frame is that a critic can crop each one cleanly.
- **[minor]** THE BLOCKING CLOT FORMS A SINGLE-FILE COLUMN, not a scrum. enemies-clot.png shows the stalled wave queued along the path axis with each unit almost exactly occluding the one behind it, and the troll drawn overlapping goblins that are nominally in front of it. kr-12 and kr-01 show 2-4 unit clumps spread laterally so every combatant is visible.
  - FIX: Add a small lateral jitter and a soft separation force when enemies stall so a blocked group fans out across the path width instead of stacking along the depth axis; that also fixes the painter's-order ambiguity because the units stop sharing a Z.


## Builder / arbiter reports returned so far

### agent `a0d32c350`

## RENDER LANE — WAVE C, done. Harness clean (12/12 shots, 0 page errors).

Final frames: `/Users/ianroybal/kingdomrush-game/shots/render/` (primary: `battle-noui.png`, plus `render-contact.png`, `render-bloom.png`, `render-ink.png`, `render-surface.png`).

### 1. Value inversion — root-caused and fixed

Two bugs, both in `src/render/MaterialLibrary.js`, both stacking:

- **We were shading with the shadow-caster's direction.** Under yaw 0 the key is `(-0.42, +0.83, -0.35)` — its Z points *away* from the camera. A camera-facing wall has normal `(0,0,1)`, so `N·L = -0.35` → `smoothstep(-0.10, 0.34, ·)` = **0**. Every front face in the game received exactly zero key light while the ground plane took the full 0.83. That is the whole inversion. Fixed by splitting the *shading* direction from the *shadow* direction: `uShadeDirW` is now tilted over the camera's shoulder (LightingRig derives it, shadows still fall down-right). Front face 0.77, ground 0.56, screen-right wall −0.31.
- **The shadow-map recovery pinned it there.** `krShadow = krGotL / krRefL` returns 0 whenever the real `N·L ≤ 0`, because three contributes nothing to `directDiffuse` — geometric self-shadowing was being read as occlusion. Now faded out via `krTrust = smoothstep(0, 0.22, geoNdl)`.

Plus a wrapped terminator (`smoothstep(-0.42, 0.46, ·)`) so chunky low-poly faces don't fall off a cliff, and a **softplus black floor** in `GradePass` (`k·log(1+e^(c/k))`, blue-violet, `k·ln2 = 0.0401` linear = V22 exactly). It converges to identity above ~4k, so mid-tones and highlights are untouched — no milkiness.

### 2. Saturation inversion — the real culprit was ACES

`renderer.toneMapping = ACESFilmicToneMapping` was making the contract unsatisfiable. Measured: with ACES in the chain the green terrain band **tops out at S 40–45 no matter what the grade does**, and the only greens that ever measured S=100 got there by *clipping* — ACES' output matrix drove blue negative and it clamped. So the frame was over-saturated where it clipped and washed out everywhere else, simultaneously. That is the exact split three lanes filed.

Replaced with **Khronos PBR Neutral with the black offset removed** (installed as `CustomToneMapping` in `LightingRig.js`; stock Neutral's `offset = x - 6.25x²` costs ~4 points of V in the umbra and fights the V22 floor). Then in `GradePass`:
- a **saturation soft-knee** `Sout = C(1 − e^(−G·S/C))`, `G=3.6 C=0.82`, done in display space, with genuine emissives exempt — lifts low-saturation buildings, pulls clipped terrain down;
- a **mid-lift gamma** `pow(c, 0.76)` — kr-11's single most common colour is grass at **V61 covering 10.4% of the frame**; ours was at V33. That was not a saturation problem and no contrast curve fixes it.

### Measured, `battle-noui` @1920×1080

| region | before (Vp10 / Vmed / Smed) | now | kr-11 |
|---|---|---|---|
| archer tower | 18 / 51 / 36 | **36 / 62 / 48** | 23 / 47 / 26 |
| mage tower | 17 / 44 / 46 | **33 / 55 / 45** | 33 / 62 / 21 |
| artillery tower | 15 / 51 / 53 | **31 / 58 / 48** | 22 / 47 / 44 |
| warlord boss | **3** / 25 / 65 | **30 / 58 / 51** | — |
| enemy column | 10 / 69 / 66 | **36 / 68 / 58** | 30 / 78 / 36 |
| open grass | 7 / 30 / **100** | **38 / 57 / 57** | 44 / 62 / 63 |
| path | 89 / 92 / 56 | **96 / 97 / 54** | 78 / 94 / 37 |
| **frame at S≥95** | **50.7 %** | **0.0 %** | 0.4 % |
| **frame at V<22** | **26.1 %** | **0.0 %** | 4.0 % |

Actors now out-value the ground everywhere; terrain is at S57, well under the S≤82 ceiling; nothing anywhere is below V22.

### 3. Rest of the brief

- **Contact AO**: radius 0.6→0.82, intensity 1.7→2.15, composite strength 0.80→1.00; `uShadeCol` pushed *darker* (the grade's floor now guarantees V22, so the shader is free to model form properly). Towers, plots and props now sit in the world — see `render-contact.png`.
- **Ink/particle ordering (vfx lane's NEEDS-render)**: fixed structurally in `PostStack.js`. The beauty render is split — layer 0 → `rtScene` → AO → ink → `rtInk` → copy back (colour only, depth preserved) → **layer 1 drawn last, over the finished ink, still depth-tested**. Ink can no longer land on a particle and AO can no longer darken one; VFX still reach bloom and the grade. Cost: one extra full-screen blit, 0 extra geometry.
  - Landmine for anyone touching this: `WebGLBackground` sets `forceClear = true` whenever `scene.background` is a Color and clears **regardless of `autoClear`**. The layer-1 pass must null the background first or it wipes the frame. Commented in place.
- **Bloom discipline**: threshold 1.25→1.30, strength 0.55→0.42. `render-bloom.png` confirms only the mage crystal crosses; path and terrain do not.
- **Palette.js**: five grass entries were over the S≤82 ceiling and are now clamped (hue and value untouched, original sample kept in the comment): `grassLight #98BC1A→#9ABC22`, `grassMid #4EAB02→#5EAB1F`, `grassShade #61A416→#65A41E`, `grassElven #01A43D→#1EA44F`, `grassElvenHi #02C146→#23C15B`.

---

## THE COLOUR LAW — hand this verbatim to every lane

*(Also lives at the top of `src/core/Palette.js` so it can't be lost.)*
Bands are **HSV measured in screen pixels** off a 1920×1080 `battle-noui` capture, not authored hex. Author whatever hex lands your asset in its band.

```
ROLE              V median   V 10th pct   S median   Notes
----------------  ---------  -----------  ---------  ------------------------------
Terrain (ground)     48–62        >= 22      55–75   HARD CEILING S <= 82
Path / walkable      80–99        >= 45      35–60   brightest, least textured
                                                     thing in the frame
Buildings/towers     55–75        22–40      28–55   + ONE family accent at S 70–95
                                                     (crystal, flame, banner) that is
                                                     the only saturated part
Friendly actors      55–80        >= 24      45–75   blue / white / gold
Enemy actors         55–80        >= 24  

---

### agent `abd6e86c9`

AUDIO LANE — DONE. Full manifest captures clean (12/12, zero console errors) and the whole sound catalogue verified by offline render.

## What shipped — `/Users/ianroybal/kingdomrush-game/src/audio/**` (8 files, ~2000 lines, nothing outside the lane touched)

| File | Role |
|---|---|
| `AudioSystem.js` | System entry, `play()`, unlock, buses, self-test, `debug()` |
| `Synth.js` | Baked noise tables (white/pink/brown/crackle) + 9 layer primitives: `tone / noise / thump / clang / pluck / stack / brass / voice / env` |
| `sounds.js` | 44-sound catalogue + enemy→vocal and projectile→shot/hit maps |
| `Mixer.js` | `sfx / ui / music / ambient` buses → duck stage → master → limiter |
| `VoicePool.js` | Pooled channel chains, hard voice cap, priority-based drop |
| `spatial.js` | Pan + attenuation from `renderer.worldToScreen` |
| `Music.js` | Ambient wind/drone bed + lookahead-scheduled procedural loop |
| `wiring.js` | 22 event subscriptions — no other lane calls me |

All four brief priorities are covered: per-hit (arrow thwack, musket crack, magic zap, mortar boom, melee clang, shield block, enemy melee), deaths per family (`gob/beast/orc/flyer/elite/boss` + generic fallback), build/upgrade/sell/gold, wave horn / life lost / victory / defeat, duckable ambient + music, and UI click/hover/panel open/close/invalid.

## Capture safety (verified, not asserted)
No `AudioContext` is constructed until a real pointerdown/keydown. In the headless harness `audio.ctx === null`, `active === false`, and `play()`/`update()` return on their first statement. Measured after `battle-heavy` + `advance(6)`: `{played:0, dropped:0, throttled:0, unknown:0}`, zero allocation, zero throw. Manifest timing and draw counts are unchanged.

## Verification
`game.audio.selfTest()` renders every catalogue entry through an `OfflineAudioContext` (needs no gesture, so it runs in the capture browser) and reports peak/RMS per sound — **44/44 ok**, none silent, none clipped, none threw. Live run with the context unlocked over a `battle-heavy` wave: 67 sounds played, 63 throttled, **0 pool drops**, peak 22/32 voices, no errors. That is the lane's grading surface — a screenshot cannot show audio, so I added no scenario rather than adding a visually empty one.

Levels are calibrated so impacts land in 0.10–0.32 peak, big events 0.39–0.78, with the bed at `music 0.34 / ambient 0.30` under `sfx 1.0` — the wave-B note was that combat reads floaty, and a loud bed is the fastest way to bury the layer that fixes it.

## Two design decisions worth knowing
- `fire:<family>` and `enemyDeath` are registered as **silent** in the catalogue. Those names are already called directly by the tower and enemy lanes, but the direct call cannot see `stats.projectile` or `def.id`. The real sound is voiced from `tower:fired` / `enemy:died`, so a musketeer cracks instead of twanging and a harpy screeches instead of grunting. No other lane's file changed.
- Audio schedules against `ctx.currentTime`, not `game.time()`. The contract's wall-clock ban exists to keep frames reproducible; the harness never unlocks audio, and an audio clock frozen with the render clock would stall mid-note. Documented at the top of `Music.js`.

## Lines for other lanes

**NEEDS-CORE:** `tools/shot.mjs:297` still hardcodes `perf.drawCalls <= 350`. CONTRACT §6 raised the budget to 450. `battle-heavy` profiles at 396–400 draws, p50 8.6 ms, p95 10.3 ms — inside the real budget — but `--profile` reports `✗ OVER BUDGET` and exits non-zero. Any lane running `--profile` will read that as a red build.

**NEEDS-ui:** there is no volume or mute control anywhere. The API is ready: `game.audio.setMasterVolume(v)`, `setBusVolume('music'|'sfx'|'ui'|'ambient', v)`, `setMuted(bool)`, and `game.audio.unlock()` for an explicit "sound on" button. Right now audio only starts on the player's first click anywhere.

**Note for whoever owns the harness loop:** during this session `tools/shot.mjs` failed three separate runs with `__GAME__ is undefined` / `Execution context was destroyed` — Vite HMR reloading the page mid-capture because other agents were saving files. It is not a code fault and it produces a red build indistinguishable from a real one. Building once (`npx vite build`) and capturing against `vite preview --url=...` removes HMR entirely and gave a clean 12/12; that is how the final numbers above were taken.

---

### agent `a3db05b22`

UI lane, wave C — done. Harness clean, 12/12 manifest shots, 0 page errors.

## 1. The stuck panel — root-caused and fixed

It was not a scenario-teardown problem, it was an ownership problem. The upgrade panel was driven purely by *events*: `UISystem` listened to `tower:upgraded` and opened the panel unconditionally. `TowerSystem.upgrade()` fires that event for **every** tower, so any scenario that pre-builds towers (`battle` builds six and upgrades each) left a panel hanging, and nothing ever closed it because nothing owned the question "is anything actually selected right now".

Fix: **the panel is state-driven, not event-driven.** `game.state.selectedEntity` is the single source of truth and `_reconcile()` runs at the top of both `update()` and `render()` — including the one `renderOnce()` the harness issues after every `loadScenario`, so a stale panel physically cannot reach a captured frame. Events only nudge; state decides. Same treatment applied to the build radial (dies when its plot is gone or built on) and to the **result card**, which had the identical latent bug — `ui-defeat` was leaking a DEFEAT screen onto the next `battle` frame until I state-drove `_syncResult()` off `state.phase`.

Verified clean in `battle`, `vfx-spell`, `closeup-tower`, `closeup-enemies`, `battle-heavy`, `ui-hud`.

## 2. What was built

New files, both mine: `/Users/ianroybal/kingdomrush-game/src/ui/chrome.js` (surface language) and `/Users/ianroybal/kingdomrush-game/src/ui/icons.js` (glyphs). `/Users/ianroybal/kingdomrush-game/src/ui/UISystem.js` rewritten. `index.html` untouched — nothing needed it.

- **Panel chrome.** Every plate is now kr-14's construction: a chamfered stained-wood octagon with hammered pewter brackets laid over all four corners, clasps at mid-left/right, a rivet in each bracket, a hanging cost tab with two steel clips and italic `#FFE000` numerals. Drawn as data-URI SVG backgrounds — real chamfers and a hard near-black contour at any DPR, zero DOM nodes, zero WebGL draws.
- **Top-left cluster** rebuilt to bible §5.1: two stacked fully-rounded `#1E1A10 @84%` pills, **no border, no bevel**, heavy *italic* rounded caps in cream with an 8-offset near-black outline. Font is `Arial Rounded MT Bold` obliqued — the closest thing on a stock capture host to KR's hand-lettered face.
- **Build radial** is kr-14 wholesale: four 120×116 plates at the diamond corners connected by an interrupted pewter chain with lozenge keepers at N/E/S/W. Icons are 88 px (was 56 px discs that vanished into grass).
- **Upgrade ring** is kr-15: complete riveted steel ring, upgrade plates NW/NE (one plate goes due north at tiers 1–2), `$` sell plate due south, rally plate for barracks, the acid-green tooltip card beside it, and the bottom-centre stat bar. The reference's split holds — **tooltip = what you'd get, stat bar = what you have.**
- **Call-wave** is the orange-ringed skull badge with the arrow tab, not a text button. Spell tiles are 88 px pewter frames with per-spell colour fields (orange-red / blue per bible §5.3), a gold charge pill hanging off the bottom edge, a hotkey badge, and a cooldown wipe that *desaturates* rather than hides the icon.
- **Victory/defeat** is a plank board with grout, gold bead, four riveted strap hinges, and a tacked parchment pane.
- **Iconography**: 34 glyphs, all flat with `paint-order:stroke` contours. Every tower family × 3 tiers × 2 specialisations has a distinct silhouette, plus spells, HUD and stat glyphs. Iterated against a contact sheet until each one is nameable at plate size.

## 3. Chrome budget (bible 1.3, ≤ 9%)

Measured from DOM rects at 1920×1080, ring counted as its band not its bbox:

| frame | coverage |
|---|---|
| **persistent in-battle HUD (`ui-hud`)** | **2.32 %** |
| build radial open | ~3.9 % |
| upgrade ring + tooltip + stat bar open | ~8.5 % |
| victory card (modal, end of level) | 14.1 % |

Everything in-play is inside the ceiling. (A pixel-diff against `hideUI` reads higher — 6–11% — but that diff is polluted by playfield noise between the two captures, not chrome.)

## 4. Shots

- `/Users/ianroybal/kingdomrush-game/shots/uiC-full/` — the full default manifest, 12/12 clean.
- `/Users/ianroybal/kingdomrush-game/shots/uiC/` — lane shots: `icon-sheet.png`, `ui-build-menu.png`, `ui-build-menu-poor.png`, `ui-upgrade-panel.png`, `ui-upgrade-barracks.png`, `ui-victory.png`, `ui-defeat.png`, `ui-hud.png`.

Four scenarios appended to `src/game/scenarios.js` (insert-only, in a marked `// ui` block): `ui-icon-sheet`, `ui-build-menu-poor`, `ui-upgrade-barracks`, `ui-defeat`.

## Cross-lane

**NEEDS-CORE:** add the four new UI scenarios to `tools/shots/default.json` (`ui-icon-sheet` especially — iconography is drawn constantly at small size and no manifest frame grades it on its own).

**NEEDS-CORE:** `tools/shot.mjs:297` still gates perf at `drawCalls <= 350`; CONTRACT §6 says 450. Duplicate of the render lane's report, still live.

**Observed, self-resolved:** for ~10 minutes `src/game/combat/CombatSystem.js:279` (`_launch`) threw `Cannot read properties of undefined (reading 'acquire')` and red-built every combat scenario. It cleared on retry — flagging only so combat knows a partial edit was live in the tree.

---

### agent `a44e4892d`

Lane complete. Harness green (12/12, 0 page errors).

**COMBAT LANE — WAVE C. Files: `/Users/ianroybal/kingdomrush-game/src/game/combat/CombatSystem.js` (rewritten), `/Users/ianroybal/kingdomrush-game/src/game/combat/projectileGeom.js` (new), `/Users/ianroybal/kingdomrush-game/src/game/combat/DamageNumbers.js` (new), plus an appended block in `/Users/ianroybal/kingdomrush-game/src/game/scenarios.js`. Frames: `/Users/ianroybal/kingdomrush-game/shots/combat/` (primary `battle-noui.png`; plates `combat-closeup.png`, `combat-ordnance.png`, `combat-numbers.png`).**

### 1. The empty sky — root-caused, not guessed

Ordnance in the air is `N = shots/sec × seconds of visible flight`. The `battle` loadout already fired **6.5 shots/s**; the entire deficit was the second term. Arrows left at 34 u/s across a ~6-unit gap = **175 ms** of flight, and the body was a 0.62×0.07 cylinder = **12×1 px**. N = 1.6, and it looked like 1.

Three fixes, all inside my lane:

- **Flight-time floor per kind.** `minFlight`/`maxFlight` clamp so even point-blank shots stay airborne: arrow 0.40–0.85 s @ 15.5 u/s, bullet 0.26–0.60 @ 27, bolt 0.50–1.00 @ 11.5, shell 0.72–1.30 @ 10.
- **Volleys.** §8.1's archer tower is a *garrison*. Each arrow shot now launches a fan of three — one carries the damage, two are zero-damage tracers with muzzle fan and target scatter. Balance untouched; air density triples for the family that fires most. Skipped automatically when the sky is already full.
- **Bodies sized in measured pixels** (CONTRACT 5a), not world units: arrow ~20×5 px, shell ~16 px, bolt ~11 px core in a ~22 px glow, bullet ~10 px.

| | before | now |
|---|---|---|
| `battle` projectiles in flight | 1 | **8** |
| `battle-noui` | 1 | **7** |
| `battle-heavy` | 3 | **8** |
| `ui-hud` / `vfx-spell` | 0–1 | **7 / 5** |

### 2. Multi-tone bodies for one draw call each

A three-tone arrow normally costs three materials. Instead every part is merged into one geometry and its tone is carried in the **uv**, pinned to one texel of an 8×1 nearest-filtered palette strip (`projectileGeom.js`). One material, one draw call, three tones: **gold shaft, pewter head, `allyBlue` fletching** — §5.5's "white heads, gold shafts" plus §4.2's mandatory team colour on friendly ordnance. Shell is `rockDark` iron with a brass band and a fuse stub; it tumbles from `t`, never from accumulated render state.

Gotcha for anyone reusing this: `mergeGeometries` silently returns `null` when inputs disagree about indexing, and three's own primitives disagree (Icosahedron is non-indexed, everything else isn't). `paint()` de-indexes everything first and `merge()` now throws instead of returning null.

**Instancing was evaluated and rejected**: `MaterialLibrary.js`'s stylized injection computes `vKrWorldPos`/`vKrNormalW` as `modelMatrix * transformed` / `mat3(modelMatrix) * objectNormal`, and three does **not** fold `instanceMatrix` into `transformed`. Instanced projectiles would get correct positions with wrong painted lighting. Filed below.

### 3. Impact timing — arrival and damage are now the same event

Damage already landed at `t >= 1`, but ballistic kinds committed to a lead point at launch, so a target that changed speed took damage while the arrow visibly sailed past. Every kind has a **terminal-homing weight** that ramps in over the last 70% of flight and pulls the aim point onto the target's live position: arrows 0.92, bullets 0.95, bolts 1.0, **mortar shells 0.30** (they are supposed to be able to miss a runner, and splash forgives it). Orientation comes from the **analytic velocity** including the arc derivative, so arrows nose over on descent (§6) and the launch frame no longer points at world +Z.

Shells also get a real ground shadow: a depth-tested disc on the ground plane whose radius grows with altitude, on layer 1 so the ink pass can't touch it.

### 4. Damage numbers rebuilt

Round 2's numbers were `bold 62px Georgia, serif` rasterised per value into a `CanvasTexture` + `toDataURL()` round-trip, one draw call and one texture per distinct value, with no magnitude signal. Replaced with `DamageNumbers.js`: one 512² channel-mask atlas, one instanced quad batch, **one draw call for all of them**. Same 900-weight italic Arial Black, same round-join ink stroke, same overshoot-pop curve as the vfx banners — plus §5.7's down-right drop shadow. Size ramps 0.66 → 1.28 (≈16 → 30 px) by hit magnitude, staying subordinate to a KROOM! at 1.35. Colour-coded from Palette: cream physical / violet magic / gold true+splash. Anchored above the **victim's own height** (a 4.4-unit troll was getting a violet number planted inside its violet chest) with screen-space anti-stack. Throttled by a leaky bucket at 4.5/s, so a twelve-victim splash produces the one number that matters, not twelve.

**Deliberately NOT routed through `vfx.TextField`**, even though `pushNumber` exists: `VFXSystem.word()` refuses to fire once `text.n > 7` and that counter is **per glyph instance**. Two three-digit numbers would have silently killed every KROOM!/BLAST! in the frame — the one thing round 2's critics praised.

### 5. Budget & discipline

`battle-heavy` profiled: **p50 9.1 ms / p95 11.6 ms / p99 18.7 ms / 374 draws / 972k tris** — inside CONTRACT §6 on every axis. Lane cost is ~10 draws (one per body, +1 for a bolt glow or shell shadow, +1 for all numbers), hard-capped by `MAX_BODIES = 34` past which shots still resolve damage on schedule but stop allocating meshes. Projectile records and their Vector3s are pooled (§6's zero-allocation rule); a three-arrow volley would otherwise churn ~20 objects and 100 vectors a second. Own forked RNG (`game.rng.fork(0x0C0B)`, re-derived on `debug:reseed`) so combat tweaks cannot resequence enemy spawns. No `Math.random`, no wall clock, no state mutation in `render()` except pooled-mesh reconcile.

New scenarios (appended only): `combat-ordnance`, `combat-numbers`, `combat-closeup`.

---

## Cross-lane

**NEEDS-vfx (one real defect, one nit).**
1

---

### agent `a9017c636`

## ENEMY LANE — WAVE C, done. Harness clean on both manifests (12/12 default + 12/12 enemy, 0 page errors).

Frames: `/Users/ianroybal/kingdomrush-game/shots/enemies/` — primary: `enemies-faces.png`, `enemies-clot.png`, `enemies-lineup.png`, `enemies-boss.png`, plus the full default manifest (`battle-noui.png`, `closeup-enemies.png`, …).

### 1. FACES — the whole roster now has one (the brief's #1)

New **face kit** in `EnemyModels.js` (`face()` / `maw()` / `card()` / `disc()` / `sideCard()`), applied to all eight types + the boss. The grammar is taken straight off kr-01/kr-06 at 6x:

- **Flat cards, not spheres.** Every feature is a thin plane square to the face plane. A card's front face takes the key evenly and holds one clean colour at 3 px; a faceted sphere at the same size splits into four muddy values and vanishes. Layering in +z (socket → eye → pupil, brow proud of both) also gives the ink pass real depth steps, so features get outlined.
- **Eyes are rounded discs** (`sph(1)` squashed to card thickness). The first pass used rectangles and every enemy came back wearing spectacles.
- **Per-eye dark sockets, not a band.** A single bar across the face plus eye plus brow stacks into three parallel strips = sunglasses. Skin between the sockets restores the nose bridge.
- **The brow bar carries the expression**, not the eye — a raked dark stroke, thin and short, over each eye.
- **Mouths**: a dark gash with dropped corners, cream underbite teeth, upper fangs, a red throat on the big maws, and real cone **tusks** that break the head outline from three-quarters as well as head-on.
- **Heads grew 25–55 %** (goblin skull 0.66 → 0.98 across, orc `headScale` 1.14, troll 1.42, boss 1.30). A correctly-proportioned head is a mannequin's head.
- The wolf's face is built **sideways** (`sideCard`) because `profileYaw` clamps that type to a 64–103° profile — a +z face would be edge-on. It gets a lip line with fangs down the muzzle on both flanks plus a hot slit eye and a brow wedge.
- Two occlusion bugs found and fixed: every brow *shelf* (orc, troll, boss) was geometrically **in front of** its own eye cards, which is why the boss's eyes read as empty sockets.

### 2. Hue — nothing in the roster is green any more

| type | hue | note |
|---|---|---|
| goblin | H18 salmon hide, crimson rag | the kr-01 pig |
| wolf | H205 **steel blue** pelt, rust harness, hot orange eyes | |
| orc | H22 rust hide under **H280 violet plate** | kr-06's "purple-armoured orc" |
| shieldbearer | H22 rust, bone plate, crimson wall | |
| shaman | H300 magenta robe, bone skin, **acid-green** glow | green deliberately opposes the mage tower's violet |
| harpy | H6 crimson, gold beak | |
| troll | H285 violet, bone spines | |
| warlord | H22 + H280 + gold — the orc faction's chieftain | |

Three orcish types share one faction palette on purpose and are told apart by silhouette. Skins authored at the top of their ramps; **no enemy surface is authored below V30** — that budget belongs to the ink lines and face sockets. Measured on `enemies-lineup` against grass at V58/S58: orc V84 S67, troll V73 S65, shieldbearer V69 S64, wolf V60 S46. The wolf is the one type still under the COLOUR LAW's S≥55 (it is the deliberate cool low-saturation slot; it went from S23 to S46).

### 3. The boss is no longer a Gundam

`buildWarlord` rewritten. Organic — spheres and tapers only, no panels, no pedestal boots (splayed feet with three bone claws). Orcish — same rust/violet/gold/bone faction, bone-horned skullcap, two curving horns as the thumbnail read, a roaring maw with a red throat. Lighter — brightest skin in the roster, deepest note is the violet plate, nothing authored dark (wave B: median V25, p10 **V3**). Smaller — `height 11.5 → 8.4`, `radius 2.9 → 2.35`, axe haft 4.8 → 2.4 carried low at the hip so it no longer sweeps the tower it's fighting. The wave-C first pass also carried a bone fur mantle and a twelve-piece shoulder tusk ring; at 225 px that resolved as a pile of luggage, so accessory count is one spike per shoulder and the mass went into the head instead.

**Measured: boss 220 px, archer tower 140 px → 1.57×** (contract: ≤2×, 200–350 px). ✓

### 4. Crowds

- **Depth flatten** (`EnemySystem.render`, `DEPTH_FLATTEN = 0.55`). "A shaman renders on top of a troll's head" is geometry, not sorting: under a 53° ortho camera depth falls as height rises, and the presentation tilt throws a troll's head ~2.7 units further behind its own feet, so every shorter enemy within that distance legitimately wins the depth test in front of its face. Every rig node is now slid **along the camera's view axis** toward its own actor's ground depth. Motion along the view axis is invisible under an orthographic projection — screen position, silhouette and size are bit-identical — but the depth buffer now orders actors by where they *stand*. It is a pure translation, so normals and the render lane's new shading are untouched, and there is zero per-frame allocation (matrix elements mutated in place).
- **Three-stop contact shadows** (`shadowDisc`): a small much-darker core inside a lighter skirt. Skirts still merge (correct — that's what glues a group down) but the cores stay separate and countable. Total alpha reduced because five overlapping 0.50 skirts saturated to near-solid.
- Troll `tilt 0.52 → 0.40`, warlord `0.48 → 0.34` — a tall actor doesn't need the tilt and pays the most depth for it.
- New scenario **`enemies-clot`**: eight bodies of six types inside three world units at battle zoom, the wave-B worst case on purpose.

### 5. Scale re-measure

Wave B's goblin measured 43 px against a 140 px archer tower = **3.25:1** vs the binding 2.4–2.8:1. All heights up 14 %:

| | height (units) | measured px | band |
|---|---|---|---|
| goblin | 2.76 | **49** | 40–55 ✓ |
| orc | 3.05 | **54** | 40–55 ✓ |
| shieldbearer | 3.10 | ~55 | 40–55 ✓ |
| shaman | 3.40 | ~58 | 50–60 ✓ |
| troll | 6.05 | **105** | 90–140 ✓ |
| warlord | 8.40 | **220** | 200–350 ✓ |

###

---

### agent `a8585e1ae`

Done. Harness clean (12/12 + my 2 scenarios, 0 page errors).

## WORLD LANE — WAVE C

Final frames: `/Users/ianroybal/kingdomrush-game/shots/world/` (primary: `battle-noui.png`, `battle.png`; new: `world-framing.png`, `world-gateways.png`, plus `level-overview.png`).

### 1. Framing — the island is gone

The "level-select map" read had one root cause: you could see the edges of the place. `island` is now 62×46 half-extent, far outside the mesh `region`, which is itself outside the camera `frame`. `coastalRim: false` suppresses the shoreline berm. Land runs off all four sides; the only water left is the river and two pools.

Added `frame: {minX:-40.9, maxX:40.9, minZ:-29.8, maxZ:27.8}` — the exact ground rect the shipping camera sees, derived from CONTRACT §5a (`46·16/9/2 = 40.9`, `(46/2)/sin53 = 28.8`). Terrain paint, prop density, prop tint and scatter bounds are all keyed to it via `frameEdges()` in `Terrain.js`, so composition is authored against the crop instead of the mesh. Feathers are per-direction `[14, 6, 7]` — the far band is wider because the ridge is lifted 5 units and ground at z=−24 already projects to the top of frame.

Border furniture: a new `treeCanopy` species (6 units, 3-unit crown) plus `outcrop`, hand-placed via a `landmarks` list at 25 authored positions. Density is now `0.036 + forest·0.34 + border²·0.50` — the middle of the frame is deliberately open lawn, the outer band is crowded, and the near/side band is tinted down 50%/30% while the far band is desaturated and lifted toward the sky ambient (bible §3.5.4, applied *directionally* — it was symmetric before).

Lane: 16 waypoints → 113 units (was ~124), width 4.2 → 4.6, and it no longer traces the perimeter. Enters behind a cave at the left, exits through a gate at the right.

### 2. cameraHome viewHeight 46 ✓ (was 47). Target `[0, 0, -1.0]`.

### 3. Colour — every NEEDS-world item honoured

`grassKey → 0x83C624`, `grassMid → 0x66AE1F`, `grassLow → 0x49901A`, `grassDeep → 0x387021`, `terrainShadow → 0x3E522D`; AO bake 0.55 → 0.38, crease mix 0.5 → 0.35. `pathCore/pathMain/pathEdge` untouched.

Also found two of my own violations: `caveDark` was **V12** (law says nothing under V22 — the grade's floor turned the portal into a flat blue-grey blob, exactly as warned), now `0x3b3442`; and `rasterBase` keyed the grass ramp off an absolute `h − 0.4`, so raising `baseHeight` to 1.5 silently pushed the whole field one stop up the ramp to V68.

Measured on `battle-noui` @1920×1080:

| region | Vp10 | Vmed | Smed | band |
|---|---|---|---|---|
| open grass | 38 | **61** | **59** | terrain 48–62 / S 55–75, ceiling 82 ✓ |
| mid grass | 38 | 62 | 61 | ✓ |
| path | 95 | **96** | **57** | path 80–99 / S 35–60 ✓ |
| empty plot | 34 | 55 | 51 | — |
| near border | 29 | 45 | 47 | proscenium, intentional |
| **frame S≥95** | **0.0 %** | | | kr-11 is 0.4 % |
| **frame V<22** | **0.0 %** | | | |

### 4. Build plots: 16 → 12, contrast down

Sited in the lane's bends, ordered so the `battle` scenario's `{0,1,2,3,5,7,9,11}` spread across the frame and the four that stay empty don't cluster. Eight plot colours pulled down ~13 V; clearing painted as worn grass with dirt showing through (alpha 0.8) rather than an opaque sand pad; highlight gradient 0.85 → 0.42; idle glow pulse 0.16 → 0.085. Pad measures ~95 px wide (contract asks ~100).

### 5. The tilted-face fix — worth stealing

The spawn portal and exit gate had been **invisible for two waves** and nobody noticed. Root cause: under a 53° camera a vertical face is edge-on, so a cave mouth shows you its lintel and a gate shows you its roof. Fixed by applying bible §1.2's tilted-billboard trick to architecture — a face raked back 0.62 rad has its normal within 17° of the view axis. The portal mouth is now two coaxial discs at that rake (a disc, not a rectangle: a raked rectangle reads as a card lying on the ground); the gate arch has a raked dark plate with a lit stone surround. Both structures are also yawed ~35° toward the camera rather than square to the road, and the gate is 7.4 units tall with conical caps so its silhouette survives any yaw. **Any lane placing a flat-fronted object should assume it will not read unless it is raked.**

### 6. Perf

`battle-heavy`: **p50 9.3 ms / p95 11.8 ms / p99 15.5 ms / 386 draws / 961k tris** — inside CONTRACT §6 on all four. Filling the frame cost triangles, so I clawed them back: scatter bounds clamped to `frame + 6` (the mesh overhang was being populated with props nobody can see), open-ended trunk cylinders (`PRIM.trunk6` — 24 tris → 12, both caps are buried), and one occluded back lobe dropped from the two highest-count tree species.

### Files

`src/world/levels/greenfields.js` (rewritten), `src/world/Terrain.js` (`frameEdges()`, per-mesa `h` via `mesaLift`, `baseHeight`/`relief`/`coastalRim`), `src/world/TerrainPainter.js`, `src/world/Props.js`, `src/world/Structures.js`, `src/world/Plots.js`. Appended `world-framing` and `world-gateways` to `src/game/scenarios.js` (insert-only).

### Cross-lane

**NEEDS-CORE (re-filing, still open):** `tools/shot.mjs:297` gates `drawCalls <= 350`. CONTRACT §6 raised it to **450** this wave. Every profile run prints `✗ OVER BUDGET` and exits non-zero on a build that is comfortably inside the real budget (386/450 draws, p95 11.8 ms). One constant.

**NEEDS-CORE (minor):** `__GAME__.setCamera()` targets are clamped by `cam.bounds`, which are derived from the level's pan limits. That makes `--camera` useless for inspecting the frame edges — every off-centre pose I tried snapped back to the middle. Suggest `setCamera` bypass the clamp, since it is already documented as a debug path.

**Note for towers/enemies/units:** `battle` plot indices are unchanged in behaviour but the plots themselves moved. `plots[5]` (used by `closeup-tower`, `ui-build-menu`, `ui-upgrade-*`) is now at `(5, -13)`, on open ground north of the lane's right hook. Nothing indexes past 11 any more without wrapping.

**Note for render:** terrai

---

### agent `a11372fee`

## UNITS LANE — WAVE C, done. Harness clean (20/20 units manifest, 12/12 default manifest, 0 page errors).

Frames: `/Users/ianroybal/kingdomrush-game/shots/units/` (grade `units-faces`, `units-lineup`, `units-duel`, `units-hero`, `units-battle`, `spell-reinforcements-cast`) and `/Users/ianroybal/kingdomrush-game/shots/units-default/`.

### 1. Faces — every archetype, and the round-2 face was worse than "missing"

Round 2 *did* ship a `buildFace`; it failed for three specific reasons, all fixed:

- **Four of seven archetypes wore CLOSED helms.** A visor at 45 px is a dark rectangle where the face should be, which is worse than a bare dome. Every helm is now open-faced — knight, paladin and the hero included, which is what kr-01/kr-12 actually show. Helmets are constrained to the crown by a published `browY`; nothing may descend past it.
- **The head was 0.140 H** — a 12 px ball. Now **0.175 H**.
- **The eyes were 2.6 px set 2.5 px apart**, so they resolved as one 6 px smudge (the "dark slot" the critic described). Now 0.46 R wide at 1.06 R centres: at the battle camera that is 4 px eye / 4 px skin / 4 px eye.

Construction: features sit on a **flat proud box facet**, not on the cranium sphere — on a curve they wrap toward the silhouette and foreshorten to nothing at 53°. Plus a jaw block, a brow shadow the eyes hang from, a nose wedge, a mouth-or-beard, and a hair fringe. The hero additionally gets eye glints, a brass brow bar, cheek plates flanking (not covering) the face, and a beard. Eyes are set slightly *below* the mid-line — the first pass put them at eye level and the footman's and conscript's helmet brims shadowed them out.

### 2. Palette — we were wearing the towers' clothes

Barracks masonry is `buildPlot`→`uiParchment` cream with `allyBlue` roofs and `uiSteel` fittings. Round 2's soldiers were `allySteel` (≡ `uiSteel`) + `allyCream` (≡ the towers' `stoneHi`) + `allyBlue`: a footman at its own door was the same three colours as the door.

The army now has its own ramp (`UNIT_TONES` in `unitDefs.js`), every entry derived from two cited Palette samples via a documented `mixHex` — **cool blue steel + warm brass + bright warm skin**, and three values of blue inside one figure (skirt / tabard / shield) so a 45 px unit has internal form. Measured on `battle-noui`:

| region | V med | V p10 | V p95 | S med |
|---|---|---|---|---|
| friendly soldiers (L) | **68.6** | 31.4 | 97.3 | **58.1** |
| friendly soldiers (R) | **68.6** | 32.5 | 96.9 | **61.3** |
| their own barracks | 61.6 | 40.4 | 97.6 | 48.1 |
| open grass | 49.4 | 27.4 | 76.5 | 49.6 |

In band on all four counts (V 55–80, V p10 ≥ 24, S 45–75, lit faces ≥ V85), and actors out-value *and* out-saturate both the ground and the building they stand next to.

### 3. Scale — solved, not eyeballed

`height` is no longer authored. Every vertex is projected through the real transform (LEAN −0.50 about X, then the 53° ortho at viewHeight 46) and `height` is solved backwards from the measured bounding box; screen height is exactly linear in it. Table is in the `UNIT_ARCHETYPES` docblock.

```
militia 46.0×42.5   footman 47.8×43.6   knight 51.5×45.7
paladin 51.8×46.4   barbarian 53.4×45.1  conscript 49.1×31.0     band 45–55
hero    76.2×98.9  (w/h 1.30)                                    band 65–85, w ≤ 1.4h
```

Round 2 was outside the band on two actors and nobody noticed because the protrusions were never counted (hero 89 px, barbarian 67 px). Horns, the conical helm, the greataxe, the spear and the halo were all trimmed to get there. Consequence documented in the file: the militia is now the tallest man in world units (2.12) and the paladin the shortest (1.93). **Change a helmet or a weapon length and you must re-solve `height`.**

### 4. The stack — three fixes, not one

`RALLY_SPREAD` 1.35 → **2.05** (48 px, wider than the widest soldier), the depth stagger changed from a *symmetric* arc (slots 0 and 2 shared a Z, i.e. a shared screen baseline — the exact condition under which two silhouettes read as one) to an **alternating** 1.0-unit step, and `_separate`'s floor from 1.05× to **1.55×** the summed radii, because at 1.05 two neighbours could legally stand with a 2 px gap. Duel-station fan widened 0.98/0.42 → 1.42/0.78.

Also a composition fix that mattered as much as the spacing: `_lateralFrac()` aims every duel scenario at the most **screen-horizontal** stretch of lane near where it wanted to be — on a lane running up-down the screen a rally line is laid out along the path normal and stacks vertically no matter how wide you spread it. It rejects chokes (the most lateral stretch of greenfields is a 4-unit bridge, and a three-man line needs 4.1).

### 5. Hero silhouette

New cape shape whose widest point is *below the hip* and whose collar is narrower than the pauldrons — pauldrons punch out at the top, hem flares at the bottom, waist pinches between: an hourglass, not a bell. Deep V so both legs show daylight. Hem taken out to 1.04 units so it clears the pauldrons (round 2's cape was narrower than the shoulders and simply hid behind the torso). Yaw clamp tightened from 70°/free-60° to **53°/free-45°**, so a unit ordered to walk directly away still presents three-quarters of its chest — see `units-facing.png`, six soldiers all ordered to heading π.

**The greatsword had a real bug.** `part()` composes its Euler as `'YXZ'` (R = Ry·Rx·Rz), so the `ry: Math.PI/4` on every blade was a **world-space** rotation applied *after* the blade was laid along its axis — it swung the blade 45° away from the camera while the grip and crossguard stayed put. That is why it read as two unrelated planks crossing behind the shoulder. Removed on both blade paths; the flat face of the 4-sided section now points at the camera and it reads as polished steel with a near-white fuller.

### 6. Spells

- Reinforcements: summon circle now **encloses the arrival formation** (radius derived from `RALLY_SPREAD`, not a fixed 2.0 — the widened formation had left the 

---

### agent `a0411a06d`

Harness green. Final report:

## WAVE C ROUND 2 — ui lane, done

**Harness:** `tools/shots/default.json` → 12/12 clean on the live dev server (`shots/uiC2/`). Peak draws **416 / 450** (battle-heavy). My 7 extra lane scenarios (`ui-build-menu-poor`, `ui-upgrade-barracks`, `ui-defeat`, `ui-icon-sheet`, …) also captured clean into the same dir. Several intermediate runs failed with `__GAME__ undefined` / `clearErrors of undefined` — that is vite HMR reloading the page mid-capture because other lanes were editing; every one passed on retry and none originated in `src/ui`.

**Files changed (all mine):** `/Users/ianroybal/kingdomrush-game/src/ui/UISystem.js`, `/Users/ianroybal/kingdomrush-game/src/ui/chrome.js`, `/Users/ianroybal/kingdomrush-game/src/ui/icons.js`, `/Users/ianroybal/kingdomrush-game/index.html` (`<style>` block only).

### Findings addressed
1. **[blocker] bottom-left cluster** — rebuilt as a roster: a 104 px circular hero portrait in a pewter ring with a 12-o'clock notch, carrying **painted portrait art with an actual face** (helm, plume, eyes, beard — the HUD is now the one thing in the frame that looks at you), a level badge + segmented `#95FF4D→#4A8F0F` bar on a `#2A2A22` track, then **three** 104 px ability frames with painted illustration (crossed swords on a blue radial burst / burning bolts out of a dark cloud / hero ultimate) and the gold charge pill. Cluster measures ~468×130; total persistent chrome ≈5.2% of screen, ≈7.9% with the stat bar up. *Partial:* one portrait, not two — see NEEDS-units.
2. **[major] wave counter** — `_syncResources` clamps to `WAVE ${Math.max(1, s.wave)}/…`; every frame now reads `WAVE 1/5` instead of `0/5`.
3. **[major] typography** — Lilita One (SIL OFL) latin woff2 embedded as a **base64 data URI `@font-face`** in `index.html`'s `<style>` (10.6 kB; the harness fails on any outbound request, so it cannot be linked). `--kr-face: 'KRHand'`, `text-transform:uppercase; letter-spacing:.045em` on the whole `#ui-root`, synthetic oblique for the bible's "slightly italic". Registered via `game.trackAsset(document.fonts.ready)` so the harness never grades the fallback.
4. **[major] tooltip** — 318→**640 px**, padding 24/30, title 38 px acid, body 26 px, 34 px stat icons, plus a kicker line ("TIER 4 SPECIALISATION — PERMANENT") and a rule above the stat row. Measures ~640×250. Still short of kr-15's 435 px height because our blurbs are one line where KR's are three — that copy lives in `towerDefs`, not my lane.
5. **[major] result cards** — board rebuilt: deterministic grain strokes + two knots per plank, top-lit seam bevels (1 px dark + 1 px light), strap hinges at the **top corners only** with 3 rivets each; parchment given a torn-edge `clip-path`, four steel tacks and a `#6C5334` drop shadow; **CONTINUE** (green plaque + check glyph) primary on a win with RETRY demoted to a wooden secondary; stars animate in staggered with overshoot.
6. **[major] motion** — `--kr-spring: cubic-bezier(.34,1.56,.64,1)` on every transform transition. Radial plates spring outward **from the plot centre** (`--fx/--fy` = inverse of each plate's offset) with a 32 ms stagger; ring, tooltip, stat bar, result card and rail all have overshoot entrances; `:hover` raises 3 px + brightens, `:active` scales to .92 over 60 ms. Cooldowns are now a **clockwise conic-gradient wipe**, not a linear bar. All entrances use `animation-fill-mode: backwards` so Playwright's `animations:'disabled'` fast-forward leaves a deterministic frame and the hover/active rules still win.
7. **[minor] pause/speed pads** — new `padSVG()`: `#DAD8D9→#858175` light pewter face, `#2A2B2E` 3 px rim, light top bevel, dark `#26282C` glyphs. Value inversion fixed.
8. **[minor] icon line weight** — default glyph stroke 4→4.8 px.
9. **[minor] sell plate** — pinned to **due south** on every ring including barracks; rally moved to due east.
10. **[minor] call-wave badge** — anchored to `mainPath.pointAt(0)` (greenfields' portal, top-left), offset 86 px and kept ≥72 px inside the viewport, with the arrow tab flipping to keep pointing at the portal; the ring is a real **SVG arc countdown gauge** driven by `waves.countdown`; badge and bonus pill are **hidden whenever a result card is open**.
11. **[minor] coin / splash icons** — coin redrawn as three stacked slabs with hard ink separations and a bright top face (it was an amorphous ellipse at 32 px); `splash` redrawn from a sun-like ring into a bible-7 cauliflower burst.

### Cross-lane
- **NEEDS-render:** CONTRACT 5a saturation ordering is still inverted (every actor 2–11 S below grass). Untouched by this lane and still the biggest single defect in the frame.
- **NEEDS-towers:** tower aspect 0.78–0.83 vs 0.95–1.15 and tower:trash 3.14 vs 2.4–2.8 — widen ~20–25 px, shave ~12 px off the finials. Also set the archer family build cost to **60** (bible 8.1 ladder 60/70/100/125; we ship 70 and the build radial renders it).
- **NEEDS-waves / scenario:** the `battle` block in `src/game/scenarios.js` spawns via `game.enemies.spawn()` and never advances `game.state.wave`, so the counter is genuinely stale — the UI clamp only hides `0`. Set `state.wave` to ~3 in that block.
- **NEEDS-units:** (a) there is exactly one hero (`game.units.hero`), so the rail renders one portrait where KR5 shows two — the rail is written to render however many `heroState()` returns, so adding a second hero needs no UI change. (b) `heroState()` exposes no XP/level; the bar shows real hero HP and the level badge is derived from `state.kills`, both real but neither is a proper progression track. A `level`/`xp` field on `heroState()` would let me drop the derivation.

---

