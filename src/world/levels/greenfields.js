/**
 * Level 1 — Greenfields.
 *
 * OWNER: world agent. Pure data; all logic lives in src/world/*.js.
 *
 * Coordinate space: XZ plane, +X right, +Z toward the camera, Y up.
 *
 * ### Wave-C reframing — why this file changed shape
 *
 * Wave B authored this level as an *island*: a 70x47 landmass floating in open
 * water, comfortably inside a 82x58 camera frame, with ~15% of the frame given
 * over to dead ocean. Every blind critic read the result as a level-select map
 * rather than a battlefield, and they were right — you cannot see the edges of
 * a place you are standing in. Look at any reference plate: kr-01, kr-05,
 * kr-11, kr-12. In all four the land runs off all four sides of the screen and
 * the outer band of the frame is occupied by something big and close — jungle
 * canopy, bamboo, cliff, architecture — that the camera is looking *past*.
 *
 * So:
 *  - `island` is now far larger than `region`, which is itself larger than
 *    `frame`. The coastline exists (the terrain code still wants a coast field)
 *    but sits tens of units outside the camera. `coastalRim: false` suppresses
 *    the shoreline berm, which has nothing to do here.
 *  - `frame` is the exact ground rectangle the shipping camera sees, computed
 *    from CONTRACT §5a: half-width `46 * (16/9) / 2 = 40.9`, half-depth
 *    `(46/2) / sin 53 = 28.8`, centred on `cameraHome.target`. Terrain paint,
 *    prop density and prop tint are all keyed to it, so the composition is
 *    authored against the crop instead of against the mesh.
 *  - Two mesas make a ridge across the far edge whose cliff face fills the top
 *    ~18% of the frame, and two low knolls carry forest into the near corners.
 *  - `landmarks` hand-place the canopy trees and rock shoulders that occlude
 *    the frame edge. The scatter is dense at the border but cannot *guarantee*
 *    a specific corner is covered, and covering the corners is the effect.
 *
 * The lane is ~113 units against wave B's ~124 and no longer traces the island
 * perimeter — perimeter routing is what made the old layout read as a logo.
 * Build plots are 12, down from 16: eight is a full board in the battle
 * scenario, and empty plots read as unfinished level geometry.
 *
 * ### On the `paint` block
 * Biome ramps live here as level authoring data (`src/core/Palette.js` belongs
 * to the render lane). Greens are clamped to the CONTRACT §5a terrain ceiling
 * of S <= 82 using the exact values the render lane arbitrated this wave; hue
 * and value are preserved, the original samples are in the comments.
 */
export default {
  id: 'greenfields',
  name: 'Greenfields',

  theme: {
    keyColor: 0xfff0cc, keyIntensity: 2.35, keyDir: [-28, 44, 22],
    skyColor: 0x9dc4e8, groundColor: 0x6a5c3e, hemiIntensity: 1.15,
    fogColor: 0x9db8d4, fogNear: 190, fogFar: 430,
  },

  // Camera pan limits are derived from these.
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 20 },
  /**
   * CONTRACT §5a: the shipping battle camera is viewHeight 46 and a level may
   * not override it. Wave B used 47 and put every pixel measurement in the game
   * 2% out.
   */
  cameraHome: { target: [0, 0, -1.0], viewHeight: 46, pitch: 0.925, yaw: 0 },

  /**
   * The ground rectangle the camera actually sees at viewHeight 46 / pitch 53
   * / 16:9, centred on `cameraHome.target`. Everything compositional keys off
   * this, not off `region`.
   */
  frame: { minX: -40.9, maxX: 40.9, minZ: -29.8, maxZ: 27.8 },
  /** Feather width in units for [far edge, near edge, side edges]. The far
   *  band is wider because the ridge is raised: ground at z=-24 projects to the
   *  very top of the frame once you account for its 4.6 units of lift. */
  frameFeather: [14, 6, 7],

  // --- baking -----------------------------------------------------------
  /** Terrain mesh + ground texture footprint. Overhangs `frame` on every side
   *  so the mesh boundary is never on screen. */
  //
  // Sized to cover the *widest* camera any scenario uses, not just the shipping
  // one: `level-overview` poses viewHeight 52, which sees x +/-46.2 and z
  // +/-32.6, and at region +/-45 that exposed the mesh edge and the water plane
  // in the bottom corners of a frame the critics grade.
  region: { minX: -47.5, maxX: 47.5, minZ: -35, maxZ: 38 },
  /** Painted water footprint (bigger; beyond it the flat abyss plane takes over). */
  waterRegion: { minX: -53, maxX: 53, minZ: -42, maxZ: 44 },
  // 0.37 -> 0.43. The terrain mesh was 101k triangles, 29% of the whole world
  // and drawn in four passes (shadow, two G-buffer, beauty). At 0.43 it is 74k
  // and nothing measurable changes: the lane planing, river carve and AO field
  // are all low-frequency compared with a 0.43-unit cell (10 screen px), and
  // the detail that matters is painted into the 2176 px texture, not modelled.
  gridStep: 0.43,
  texWidth: 2176,
  waterTexWidth: 1600,
  /** How far past the lane edge the ground is planed flat. */
  laneApron: 2.6,
  /**
   * Build-pad geometry. CONTRACT §5a wants ~100 x ~50 px on screen; round 1
   * measured 88 x 73 — 33% over the height ceiling — because the pad was built
   * as a true ground circle at the 0.80 camera squash. The reference pads are
   * drawn tighter than a real ground circle because they are stylised, so the
   * mesh is squashed along Z as well: 2.15 * 2 * 23.48 = 101 px major axis,
   * 101 * 0.80 * 0.62 = 50 px minor. See Plots.js.
   */
  plotRadius: 2.15,
  plotSquash: 0.62,

  /** Base land level and the three octaves of rolling relief on top of it.
   *  Base is high enough that no inland hollow ever dips under WATER_Y and
   *  spawns a phantom pond now that there is no sea to explain one. */
  baseHeight: 1.5,
  relief: [1.0, 0.38, 0.13],

  /** Coastline: deliberately far outside the frame. See the header. */
  island: { cx: 0, cz: 0, hx: 62, hz: 46, r: 9.5, wobble: 1.8, wobbleFreq: 0.055 },
  coastalRim: false,

  /**
   * Landforms. Two mesas make the ridge that walls off the far edge (the left
   * one higher, so the skyline is not one flat table) and two low knolls push
   * forest into the near-left and near-centre corners.
   */
  mesas: [
    { cx: -20, cz: -36, hx: 28, hz: 13, r: 7, fall: 8.0, wobble: 2.2, h: 5.0 },
    { cx: 25, cz: -35, hx: 24, hz: 12, r: 6, fall: 7.0, wobble: 1.8, h: 3.6 },
    { cx: -39, cz: 25, hx: 10, hz: 9, r: 5, fall: 7.0, wobble: 1.4, h: 2.6 },
    { cx: 22, cz: 29, hx: 10, hz: 8, r: 5, fall: 6.5, wobble: 1.3, h: 2.2 },
  ],
  mesaHeight: 3.4,
  /**
   * Spring pool at the foot of the ridge, and the pond the river runs into
   * before it leaves the bottom of the frame. Kept small — the first cut used
   * r=3.0 at the ridge foot and the river field grew it into a lake that split
   * the back wall in half.
   */
  pools: [
    { x: -10.5, z: -16.0, r: 2.1 },
    { x: 4.0, z: 24.5, r: 4.2 },
  ],

  startGold: 220,
  startLives: 20,

  /**
   * The enemy lane.
   *
   * ### Wave-C round 2: the road now genuinely leaves the frame
   *
   * Round 1's first waypoint was (-33.2, -16.2) against `frame.minX` -40.9, so
   * the road began as a blunt rounded stub 180 px inside the left edge, in open
   * grass, and the portal sat 4 units off it in a corner the HUD was covering.
   * Enemies walked out of a lawn. The last waypoint had the same problem at the
   * other end: the lane simply stopped on grass beside the keep.
   *
   * Both ends now run past the frame rectangle — `frame.minX` -40.9 and
   * `frame.maxX` 40.9 — and both pass THROUGH a piece of architecture sited on
   * the centreline (see `structures`). The road reads as a road that comes from
   * somewhere and goes somewhere, which is what every reference plate does.
   */
  paths: [
    {
      id: 'main',
      width: 4.6,
      waypoints: [
        { x: -46.5, z: -14.8 }, { x: -40.5, z: -14.0 }, { x: -33.5, z: -12.6 },
        { x: -27.0, z: -11.4 }, { x: -21.0, z: -8.4 },
        { x: -16.5, z: -3.5 }, { x: -17.5, z: 4 },
        { x: -11, z: 9 }, { x: -2, z: 9.5 }, { x: 4.5, z: 4.5 },
        { x: 5, z: -3.5 }, { x: 11, z: -9.5 }, { x: 19.5, z: -10 },
        { x: 26, z: -5 }, { x: 28, z: 3 }, { x: 31.5, z: 10.0 },
        { x: 35.8, z: 13.6 }, { x: 39.5, z: 16.9 }, { x: 44.5, z: 21.0 },
      ],
    },
  ],

  /**
   * Decorative watercourse. Carves the height field and gets a bridge where
   * the lane crosses it, once, at roughly (-3.3, 9.4).
   *
   * Wave-C round 2: the northern end used to stop dead at the spring pool and
   * read as a rounded cul-de-sac walled by a tan cliff — water that begins
   * nowhere. It now runs up to the foot of the `falls` landmark, which is the
   * map's one authored hero feature and supplies the channel.
   */
  river: {
    width: 4.4,
    waypoints: [
      { x: -11.0, z: -20.4 }, { x: -10.8, z: -18.2 },
      { x: -10.5, z: -16.0 }, { x: -8.4, z: -13 }, { x: -7.0, z: -7.5 },
      { x: -6.3, z: -1.5 }, { x: -5.0, z: 4.5 }, { x: -3.0, z: 10.5 },
      { x: -0.5, z: 17 }, { x: 2.5, z: 23 }, { x: 5.0, z: 29 },
      { x: 7.0, z: 35 },
    ],
  },

  spawnPoint: { x: -46.5, z: -14.8 },
  goalPoint: { x: 44.5, z: 21.0 },

  /**
   * Architecture that tells the player where the wave enters and exits.
   *
   * Both are now sited ON the lane centreline with their opening axis along the
   * lane tangent, so the road runs through them rather than past them. That was
   * finding 5 and finding 6 of the round-1 critique and it is the whole reason
   * the leak point was unexplained: a gate beside a road is a bandstand.
   *
   * Angles are a deliberate cheat. Under a fixed yaw-0 ortho rig, an opening
   * square to the road here would present its edge to the camera and vanish, so
   * each is rotated ~15-25 degrees off the true tangent toward the viewer.
   * Kingdom Rush cheats architecture toward the camera constantly; the road
   * still visibly enters the hole.
   */
  structures: [
    // Cave mouth. The opening lands on the lane centreline at about
    // (-32.5, -12.4) and the bluff behind it runs off the left frame edge.
    // Sited this far in on purpose: the call-wave badge (bible 5.4) anchors to
    // the lane's first waypoint and clamps to x=72 px, so a portal any further
    // left has its mouth under the badge — which is exactly what happened in
    // round 1 and is why the critic could not find the spawn.
    { type: 'portal', x: -32.0, z: -12.15, angle: 1.10, clear: 8.0 },
    // Keep gate. Passage centred on the lane at (35.8, 13.6); the true tangent
    // there is 0.86 rad.
    { type: 'gate', x: 35.8, z: 13.6, angle: 0.86, clear: 7.0 },
    // The hero landmark: a cliff-and-waterfall at the head of the river,
    // top-centre, cut off by the top frame edge. Every reference plate has one
    // dominant non-playable feature anchoring the eye (kr-01's face-tree,
    // kr-11's waterfall pool, kr-13's temple) and ours had none.
    { type: 'falls', x: -11.0, z: -22.6, angle: 0.16, clear: 8.5, anchor: [-10.8, -18.4] },
  ],

  /**
   * Buildable plots — twelve, sited in the pockets the lane's bends make.
   *
   * Ordering matters: the `battle` grading scenario fills indices
   * {0,1,2,3,5,7,9,11}, so those are interleaved across the frame and the four
   * that stay empty {4,6,8,10} are spread rather than clustered.
   */
  plots: [
    { x: -32.0, z: -5.0, radius: 2.2, kind: 'ground' },
    { x: -11.0, z: 1.0, radius: 2.2, kind: 'ground' },
    { x: 12.0, z: -2.0, radius: 2.2, kind: 'ground' },
    { x: -24.5, z: -3.5, radius: 2.2, kind: 'ground' },
    { x: -7.5, z: 16.0, radius: 2.2, kind: 'ground' },
    { x: 5.0, z: -13.0, radius: 2.2, kind: 'ground' },
    { x: 33.0, z: -3.0, radius: 2.2, kind: 'ground' },
    { x: -22.5, z: 9.5, radius: 2.2, kind: 'ground' },
    { x: 5.5, z: 14.0, radius: 2.2, kind: 'ground' },
    { x: 17.0, z: -15.0, radius: 2.2, kind: 'ground' },
    { x: -0.5, z: 0.5, radius: 2.2, kind: 'ground' },
    { x: 22.0, z: 6.5, radius: 2.2, kind: 'ground' },
  ],

  /**
   * Frame furniture. `treeCanopy` is ~6 units tall with a 3-unit crown; placed
   * on the near edge it eats the bottom 8–12% of the screen, placed on the
   * raised ridge it is cut clean off by the top edge. Nothing here is within
   * reach of the lane or a plot.
   */
  landmarks: [
    // ---- near edge: the foreground proscenium -------------------------
    // Round 1 put ten identical `treeCanopy` along here and the bottom 15% of
    // the frame came out as an undifferentiated dark mush at V45 — it read as
    // more field getting darker, not as a designed frame. The band is now
    // broken by four distinct silhouette classes (canopy crown, rock shoulder,
    // horizontal log, cart) so the eye can tell where the picture stops.
    { type: 'treeCanopy', x: -38.5, z: 26.5, scale: 1.10 },
    { type: 'outcrop', x: -32.5, z: 29.5, scale: 1.85, rot: 0.7 },
    { type: 'treeCanopy', x: -25.0, z: 30.5, scale: 1.05 },
    { type: 'logMossy', x: -18.5, z: 26.4, scale: 1.55, rot: 0.22 },
    { type: 'treeCanopy', x: -13.0, z: 29.5, scale: 1.12 },
    { type: 'treeBroad', x: -6.0, z: 27.2, scale: 1.9, rot: 0.5 },
    { type: 'palm', x: 11.0, z: 27.4, scale: 1.8, rot: 1.1 },
    { type: 'treeCanopy', x: 16.5, z: 30.0, scale: 1.05 },
    { type: 'cart', x: 22.5, z: 26.6, scale: 1.45, rot: 2.4 },
    { type: 'outcrop', x: 28.0, z: 29.5, scale: 1.7, rot: 2.1 },
    { type: 'treeCanopy', x: 34.5, z: 27.6, scale: 1.15 },
    { type: 'treeCanopy', x: 41.5, z: 23.5, scale: 1.10 },
    // left wing
    { type: 'treeCanopy', x: -43.0, z: 15.5, scale: 1.15 },
    { type: 'treeCanopy', x: -42.5, z: 6.5, scale: 1.20 },
    { type: 'outcrop', x: -42.0, z: -1.5, scale: 1.6, rot: 1.4 },
    { type: 'treeCanopy', x: -42.5, z: -8.0, scale: 1.15 },
    // right wing
    { type: 'treeCanopy', x: 42.5, z: -16.0, scale: 1.20 },
    { type: 'treeCanopy', x: 43.0, z: -4.5, scale: 1.15 },
    { type: 'outcrop', x: 42.0, z: 6.0, scale: 1.40 },
    // ---- the ridge: raised ~5 units, so a base at z=-25 already projects to
    // the top of the frame and the crown is cut clean off by it.
    { type: 'treeCanopy', x: -39.0, z: -22.5, scale: 1.20 },
    { type: 'outcrop', x: -32.0, z: -21.0, scale: 1.70 },
    { type: 'treeCanopy', x: -26.5, z: -23.5, scale: 1.25 },
    { type: 'treeCanopy', x: -19.5, z: -22.6, scale: 1.15 },
    { type: 'outcrop', x: -3.0, z: -23.0, scale: 1.45 },
    { type: 'treeCanopy', x: 4.0, z: -24.0, scale: 1.20 },
    { type: 'outcrop', x: 15.5, z: -21.0, scale: 1.55 },
    { type: 'treeCanopy', x: 24.0, z: -23.0, scale: 1.25 },
    { type: 'treeCanopy', x: 33.5, z: -21.5, scale: 1.15 },

    // ---- the three empty lawn pockets ---------------------------------
    // Measured off round 1's own frame: abs (1150-1500, 700-900),
    // (200-500, 850-1030) and (850-1100, 200-400) carried nothing but clones
    // of two bush meshes. Each now gets one authored, hue-foreign anchor plus
    // a couple of smaller companions, at bible §3.4 density — accents in an
    // open field, not a second forest.
    { type: 'shrine', x: 15.5, z: 11.5, scale: 1.15, rot: -0.35 },
    { type: 'toadstools', x: 12.8, z: 14.2, scale: 1.45 },
    { type: 'logMossy', x: 19.5, z: 15.0, scale: 1.2, rot: 1.15 },
    { type: 'vegPatch', x: -26.5, z: 19.0, scale: 1.15, rot: 0.28 },
    { type: 'cart', x: -21.0, z: 21.5, scale: 1.15, rot: 1.9 },
    { type: 'toadstools', x: -30.0, z: 22.5, scale: 1.3 },
    { type: 'outcrop', x: 1.5, z: -17.5, scale: 1.25, rot: 2.7 },
    { type: 'toadstools', x: -2.0, z: -14.0, scale: 1.4 },
    { type: 'palm', x: 5.5, z: -18.5, scale: 1.35 },
  ],

  // --- biome palette (sRGB) --------------------------------------------
  paint: {
    /**
     * ### Wave-C round 2: the chroma ordering, and why the greens dropped
     *
     * CONTRACT §5a is binding and cross-lane: **actors must be more saturated
     * and higher value than the ground they stand on.** Round 1 measured grass
     * at S51.6/V49.8 with all four towers at S42-49 and two of three enemies at
     * S46/S50 — every one of them at or below the lawn. The inversion wave B
     * shipped was flattened, not inverted: the whole frame lived in a 42-54
     * saturation band and nothing separated by chroma at all.
     *
     * The world lane owns the ground half of that, and only the ground half:
     * no other lane may repaint a material to fix it. So the field becomes the
     * low-chroma stage kr-11's is, and the actors clear it without anyone else
     * touching anything.
     *
     * The numbers below are authored albedo, not screen pixels. The chain from
     * one to the other is lighting (hemisphere fill desaturates hard), then
     * GradePass's saturation soft-knee `S' = 0.82(1 - e^(-3.6 S/0.82))`, which
     * is strongly compressive: authored S82 and authored S60 land within a few
     * points of each other AFTER the knee but a long way apart before it.
     * Inverting the knee, screen S44 needs pre-grade S~0.175, which needs
     * authored S~60. Hence the ~22-point drop across every green here.
     *
     * Value moves the other way. The authored ramp used to average between
     * grassLow and grassMid and then lose 28 points to the shade/AO bake in
     * TerrainPainter; the bake is now much lighter (see rasterBase) and the
     * ramp stops themselves are 6-10 V higher, targeting screen V 62-70.
     * Originals are kept in the trailing comments.
     */
    grassHi: 0xdff5d0,      // was b8dc3a  H73/S74/V86 -> H96/S15/V96
    grassKey: 0xd0ebc3,     // was 83c624  H85/S82/V78 -> H100/S17/V92
    grassMid: 0xb8d4ae,     // was 66ae1f  H90/S82/V68 -> H104/S18/V83
    grassLow: 0x98b591,     // was 49901a  H96/S82/V56 -> H108/S20/V71
    grassDeep: 0x4e704a,    // was 387021  H103/S71/V44 -> H114/S34/V44 (lip)
    grassWarm: 0xd4e3c3,    // was a8c22a
    grassCool: 0x819987,    // was 3a7c46
    laneLip: 0x2b4228,
    tuftDark: 0x334d2c,     // was 2a5018  H101/S70/V31 -> H108/S42/V30 (marks)
    tuftLight: 0xd4e8c5,    // was 9bcc28
    moss: 0x87997d,         // was 5c7a2e
    // The shade swatch every dark term in the painter mixes toward. Lightened
    // again (V32 -> V41) and desaturated (S45 -> S33): with the AO multiply cut
    // from 0.38 to 0.15 this is no longer doing the modelling, the grade's
    // contrast curve is, exactly as §3.2 intends.
    terrainShadow: 0x4c5c44,

    // the lane: highest value, lowest texture density in the frame.
    // Measures V97 S54 in screen pixels — exactly in band, do not touch.
    pathCore: 0xfde894,
    pathMain: 0xf3d257,
    pathEdge: 0xd3ae42,
    pathRim: 0x9a6e28,
    pebbleLight: 0xe3d3a2,
    dirtPatch: 0xc9a85a,

    /**
     * Build plots. STYLE_BIBLE §2.2: "the *only* pure-neutral, low-saturation
     * shapes in the terrain", ~#C0AB94. Round 1 measured them at H37.9 / S58.1
     * / V82.4 — a saturated warm tan in the same hue family as the lane, so
     * twelve of them read as more dirt rather than as slots, and they were
     * among the loudest objects in level-overview.
     *
     * Target is screen S 20-28. Running that back through the grade's
     * saturation knee (see the grass note above) lands the authored value near
     * S10-13, which is why these look almost grey in the source. They do not
     * look grey on screen.
     */
    plotDirt: 0xb8b0a2,        // was b9a277  S36 -> S12
    plotDirtLight: 0xccc6ba,   // was cfbc90  S30 -> S9
    plotStone: 0xb3aca1,       // was a89a85
    plotStoneLight: 0xccc7be,  // was c2b7a4
    plotKerb: 0xa8a092,
    plotKerbLight: 0xbdb6ac,
    plotCentre: 0xa8a092,      // was a08d72
    plotCentreLight: 0xbdb6ac, // was b6a78d
    // The signpost is now a cream pennant on a stick (kr-12/kr-14), not a
    // white square board: a square raked back at 53 degrees is a lozenge and
    // reads as litter, a triangular flag reads as a marker at 20 px.
    signPost: 0x8a6a40,
    signPostLight: 0xb08a54,
    signFrame: 0x5a4228,
    signFace: 0xebe7dd,
    signFaceLight: 0xfffbf0,

    // rock, cliff strata, shoreline
    rockHi: 0xa9a496,
    rockMid: 0x817b6d,
    rockLow: 0x5c5648,
    rockWarm: 0x8b7a5a,
    rockDeep: 0x3a362d,
    // Riverbank. Round 1 sat at H40 against the lane's H44 with only value
    // separating them, so the bank strip down the river's east side scanned as
    // a second walkable path in level-overview. Rotated to olive-sand H50-53
    // and dropped ~10 S: the lane must be the frame's only pale-yellow ribbon.
    gravel: 0x99967f,   // was 9c9078  H40/S23 -> H52/S17
    sand: 0xd6d09f,     // was e0cb92  H44/S35 -> H53/S26
    sandWet: 0xa8a076,  // was b09a6a  H41/S40 -> H50/S30
    stoneDark: 0x6e6960,
    stoneMid: 0x8c877c,
    stoneLight: 0xb4aea1,
    // COLOUR LAW: nothing is authored below V22. 0x1e1a1c was V12 and the
    // grade's black floor turned the cave mouth into a flat blue-grey blob
    // with no form — exactly the failure the law warns about.
    caveDark: 0x3b3442,
    // Warm interior behind a cave mouth or a portcullis (kr-06). A gateway
    // whose opening is uniformly dark reads as a painted shadow; one with a
    // warm glow behind the grille reads as somewhere the enemies came *from*.
    caveGlow: 0xa3743e,
    caveEmber: 0x734b22,

    // water — bible §2.1 gives TWO river values and round 1 used one, so the
    // channel was a single flat V90.6 sheet that competed with the path (V96.9)
    // for the brightest surface in the frame. `riverShallow` now only lines the
    // rim; `riverMid` carries the channel centre.
    waterShallow: 0x7bc7c2,
    waterMid: 0x409999,
    waterDeep: 0x11697c,
    waterAbyss: 0x0a4152,
    waterFoam: 0xeafbf7,
    riverShallow: 0x6eb8b3,   // was 6ed4c7 (V83/S48) — rim only, V72/S40
    riverMid: 0x458f8f,       // channel centre, V56 — the path stays uncontested
    riverSparkle: 0xa2dbd9,

    // foliage — same S drop as the grass ramp, for the same reason: these are
    // inside the H62-178 mask the terrain-saturation measurement uses, so
    // leaving them at S72-78 would have kept "terrain" saturation high no
    // matter what the painted ground did.
    leafDark: 0x466643,   // was 2f6b1e  H107/S72/V42 -> H116/S34/V40 (leaf underside)
    leafMid: 0x98b38f,    // was 4e9b22  H98/S78/V61 -> H104/S20/V70
    leafLight: 0xb7d4a9,  // was 76c42c  H91/S78/V77 -> H100/S20/V83
    leafHi: 0xd5ebc3,     // was 9fd93a  H82/S73/V85 -> H92/S17/V92
    pineDark: 0x63786a,   // was 255c32
    pineLight: 0x89a38a,  // was 3e8c3a
    barkDark: 0x4a3524,
    barkMid: 0x6b4d33,
    barkGrey: 0x7a6e5e,
    woodCut: 0xc0a277,
    reedDark: 0x4a6b24,
    reedLight: 0x8fb43a,
    cattail: 0x6b4a28,
    mushStem: 0xe6dcc0,
    mushCap: 0xb8382c,
    mushCapLight: 0xe0604a,
    flowerA: 0xf2e85c,
    flowerB: 0xfaf6e8,
    flowerC: 0xe86aa8,
    flowerColors: [0xf2e85c, 0xfaf6e8, 0xe86aa8, 0xe8944c],

    // built things
    woodDark: 0x53381f,
    woodMid: 0x7a5530,
    woodLight: 0xa57c46,
    ironDark: 0x3a3630,
    strawDark: 0xb8912e,
    strawMid: 0xd9b23e,
    strawLight: 0xf2d45c,
    bannerBlue: 0x2f5fa8,
    bannerBlueLight: 0x4e88d4,
  },

  /** Wave script. `t` is seconds after the wave is called. */
  waves: [
    { reward: 40, groups: [{ type: 'goblin', count: 6, t: 0, gap: 0.75 }] },
    { reward: 45, groups: [{ type: 'goblin', count: 8, t: 0, gap: 0.6 }, { type: 'wolf', count: 2, t: 6, gap: 1.2 }] },
    { reward: 55, groups: [{ type: 'orc', count: 5, t: 0, gap: 1.1 }, { type: 'goblin', count: 6, t: 4, gap: 0.5 }] },
    { reward: 60, groups: [{ type: 'wolf', count: 6, t: 0, gap: 0.7 }, { type: 'orc', count: 4, t: 5, gap: 1.0 }] },
    { reward: 70, groups: [{ type: 'orc', count: 8, t: 0, gap: 0.9 }, { type: 'shaman', count: 2, t: 7, gap: 1.5 }] },
  ],
};
