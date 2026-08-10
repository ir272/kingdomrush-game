/**
 * HUD iconography — flat, heavy-outlined, one-accent-colour glyphs.
 *
 * OWNER: ui agent.
 *
 * Style contract (STYLE_BIBLE 5.5 / 5.7): every icon is drawn on a 64x64 grid,
 * built from a handful of large flat shapes, and carries a ~4px near-black
 * outline produced with `paint-order:stroke` so the stroke sits *behind* the
 * fill and never eats the shape. Silhouette does all the work — these are
 * drawn at 40-80 px over grass, dirt and stone and must survive all three.
 *
 * Two hard rules:
 *  - one dominant gesture per icon (arrow fan, shield, orb-on-stick, bomb);
 *  - at most one saturated accent per icon, everything else steel/bone/wood.
 */

const C = {
  ink:      '#16120F',
  steelHi:  '#E6EAE9',
  steel:    '#AEB5B7',
  steelLo:  '#70777B',
  bone:     '#F0E8D0',
  boneLo:   '#B8AC91',
  gold:     '#F5C21E',
  goldHi:   '#FFE55C',
  goldLo:   '#A9761A',
  wood:     '#9A6431',
  woodLo:   '#5E3C1D',
  red:      '#E23A2E',
  redHi:    '#FF8474',
  blue:     '#3FA6F0',
  blueHi:   '#B7E8FF',
  green:    '#6FD03A',
  greenHi:  '#C2F581',
  purple:   '#A45BD6',
  purpleHi: '#E0B0FF',
  orange:   '#F2872B',
  orangeHi: '#FFC957',
  slate:    '#4A5158',
  slateHi:  '#7C858C',
};

/* Shared outline group. `paint-order` keeps the stroke behind the fill, which
 * is what gives Kingdom Rush glyphs their fat contour without thinning them. */
/* 4.8 rather than 4: bible 3.3 puts UI-plate glyphs at a *heavier, more
 * uniform* 4-5 px line than actors get, because they are read at 40 px. */
const G = (body, sw = 4.8) =>
  `<g fill="none" stroke="${C.ink}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke">${body}</g>`;

/* ---------------------------------------------------------------- archer */

/** Three fanned arrows, white heads on gold shafts — the Archer family mark. */
const arrowSet = (() => {
  const one = (dx, dy) => `
    <path d="M${42 + dx} ${48 + dy} L${20 + dx} ${26 + dy}" stroke="${C.ink}" stroke-width="10.5"/>
    <path d="M${42 + dx} ${48 + dy} L${20 + dx} ${26 + dy}" stroke="${C.gold}" stroke-width="6"/>
    <path d="M${8 + dx} ${14 + dy} L${28 + dx} ${21 + dy} L${17 + dx} ${32 + dy} Z" fill="${C.steelHi}"/>`;
  return G(one(11, -9) + one(3, 1) + one(-5, 11));
})();

/** Recurve bow with a nocked arrow — reads as "bow" at 40 px, unlike a bare arc. */
const bow = G(`
  <path d="M42 4 C20 16 20 48 42 60" stroke="${C.wood}" stroke-width="9"/>
  <path d="M42 5 L42 59" stroke="${C.bone}" stroke-width="3.4"/>
  <path d="M12 32 H50" stroke="${C.gold}" stroke-width="6"/>
  <path d="M62 32 L44 24 L44 40 Z" fill="${C.steelHi}"/>
  <path d="M12 32 L20 24 L22 32 L20 40 Z" fill="${C.greenHi}"/>`);

/** Crossbow: limbs across the top, stock down the middle, bolt loaded. */
const crossbow = G(`
  <path d="M3 32 C18 20 46 20 61 32" stroke="${C.steel}" stroke-width="10"/>
  <path d="M5 33 L32 47 L59 33" stroke="${C.bone}" stroke-width="3.4"/>
  <path d="M23 26 h18 v26 l-9 12 l-9 -12 Z" fill="${C.woodLo}"/>
  <path d="M32 47 V14" stroke="${C.gold}" stroke-width="7"/>
  <path d="M32 2 L41 18 H23 Z" fill="${C.steelHi}"/>`);

/** Musket: butt-stock lower-left, long steel barrel to the upper-right. */
const musket = G(`
  <path d="M2 58 L16 42 L26 50 L12 64 Z" fill="${C.woodLo}"/>
  <path d="M12 46 L38 18 L48 27 L22 55 Z" fill="${C.wood}"/>
  <path d="M36 20 L58 2 L64 9 L44 29 Z" fill="${C.steel}"/>
  <path d="M36 20 L58 2 L61 5.5 L39 23 Z" fill="${C.steelHi}" stroke="none"/>
  <path d="M22 40 l8 8" stroke="${C.gold}" stroke-width="6"/>
  <circle cx="26" cy="52" r="5" fill="${C.goldHi}"/>`);

/** Poison arrow: one big green-fletched shaft with venom beading off the head. */
const rangerArrow = G(`
  <path d="M54 54 L22 22" stroke="${C.wood}" stroke-width="7"/>
  <path d="M6 6 L28 14 L14 28 Z" fill="${C.greenHi}"/>
  <path d="M58 58 L42 54 L46 38 Z" fill="${C.green}"/>
  <path d="M46 46 L34 42 L38 30 Z" fill="${C.green}"/>
  <circle cx="12" cy="38" r="6" fill="${C.green}"/>
  <circle cx="24" cy="48" r="4" fill="${C.green}"/>`);

/* -------------------------------------------------------------- barracks */

const shieldBase = (fill, hi) => `
  <path d="M32 5 L55 13 V32 C55 46 44 55 32 60 C20 55 9 46 9 32 V13 Z" fill="${fill}"/>
  <path d="M32 5 L9 13 V32 C9 46 20 55 32 60 Z" fill="${hi}" stroke="none"/>`;

const shield = G(shieldBase(C.slate, C.slateHi) + `
  <path d="M32 5 V60" stroke="${C.ink}" stroke-width="2.6" opacity="0.5"/>
  <circle cx="32" cy="28" r="5" fill="${C.steelHi}" stroke="${C.ink}" stroke-width="3"/>
  <circle cx="16" cy="18" r="2.6" fill="${C.steelHi}" stroke="none"/>
  <circle cx="48" cy="18" r="2.6" fill="${C.steelHi}" stroke="none"/>
  <circle cx="32" cy="49" r="2.6" fill="${C.steelHi}" stroke="none"/>`);

/** Shield with two blades crossed behind it — the "trained soldier" step up. */
const shieldSword = G(`
  <path d="M-1 2 L9 -1 L44 42 L34 49 Z" fill="${C.steelHi}"/>
  <path d="M65 2 L55 -1 L20 42 L30 49 Z" fill="${C.steel}"/>
  <path d="M32 19 L54 26 V39 C54 49 44 57 32 62 C20 57 10 49 10 39 V26 Z" fill="${C.slate}"/>
  <path d="M32 19 L10 26 V39 C10 49 20 57 32 62 Z" fill="${C.slateHi}" stroke="none"/>`);

/** Great helm with a crest — knights, and unmistakably not a plain shield. */
const helm = G(`
  <path d="M14 26 L19 2 L26 22 L32 -1 L38 22 L45 4 L50 26 Z" fill="${C.red}"/>
  <path d="M11 34 C11 17 53 17 53 34 V45 C53 57 44 63 32 63 C20 63 11 57 11 45 Z" fill="${C.steel}"/>
  <path d="M11 34 C11 17 32 17 32 17 V63 C20 63 11 57 11 45 Z" fill="${C.steelHi}" stroke="none"/>
  <rect x="14" y="34" width="36" height="9" rx="4" fill="${C.ink}" stroke="none"/>
  <circle cx="24" cy="52" r="2.8" fill="${C.ink}" stroke="none"/>
  <circle cx="32" cy="54" r="2.8" fill="${C.ink}" stroke="none"/>
  <circle cx="40" cy="52" r="2.8" fill="${C.ink}" stroke="none"/>`);

const crossShield = G(shieldBase(C.bone, '#FFFFFF') + `
  <path d="M28 15 h8 v11 h11 v8 h-11 v14 h-8 v-14 h-11 v-8 h11 Z" fill="${C.gold}"/>`);

/** Single-bit war axe on the diagonal — a crescent silhouette reads as an
 *  umbrella at small size, so the head is a wedge and the haft is long. */
const axe = G(`
  <path d="M8 60 L44 8" stroke="${C.woodLo}" stroke-width="9"/>
  <path d="M36 2 L58 10 C63 26 55 40 40 44 L28 22 Z" fill="${C.steel}"/>
  <path d="M36 2 L58 10 C60 17 60 23 58 28 L34 12 Z" fill="${C.steelHi}" stroke="none"/>
  <path d="M28 18 l10 -6 l6 9 l-10 6 Z" fill="${C.gold}"/>
  <path d="M6 56 l8 8" stroke="${C.red}" stroke-width="7"/>`);

/* ------------------------------------------------------------------ mage */

const orbStaff = G(`
  <path d="M50 54 L26 26" stroke="${C.gold}" stroke-width="7"/>
  <circle cx="20" cy="20" r="14" fill="${C.blue}"/>
  <path d="M20 6 A14 14 0 0 0 8 26 A16 16 0 0 1 20 6 Z" fill="${C.blueHi}" stroke="none"/>
  <ellipse cx="15" cy="14" rx="5" ry="3.4" fill="${C.blueHi}" stroke="none" transform="rotate(-30 15 14)"/>
  <rect x="24" y="26" width="12" height="7" rx="3" fill="${C.goldHi}" transform="rotate(45 30 30)"/>`);

const wizardHat = G(`
  <path d="M32 4 C26 20 20 34 12 44 C22 50 42 50 52 44 C44 34 38 20 32 4 Z" fill="${C.purple}"/>
  <path d="M32 4 C26 20 20 34 12 44 C18 47 24 48 30 48 Z" fill="${C.purpleHi}" stroke="none"/>
  <path d="M8 44 C20 54 44 54 56 44 L56 52 C44 61 20 61 8 52 Z" fill="${C.slate}"/>
  <path d="M40 22 l3 7 l7 3 l-7 3 l-3 7 l-3 -7 l-7 -3 l7 -3 Z" fill="${C.goldHi}"/>`);

const crystal = G(`
  <path d="M12 4 L20 14 L14 22 L6 12 Z" fill="${C.blueHi}"/>
  <path d="M52 40 L60 48 L54 58 L46 48 Z" fill="${C.blueHi}"/>
  <path d="M32 2 L52 22 L40 60 L24 60 L12 22 Z" fill="${C.blue}"/>
  <path d="M32 2 L12 22 L24 60 L30 60 Z" fill="${C.blueHi}" stroke="none"/>
  <path d="M32 2 L52 22 L33 28 Z" fill="#1B72B4" stroke="none"/>`);

const arcaneStar = G(`
  <path d="M32 2 L39 24 L62 32 L39 40 L32 62 L25 40 L2 32 L25 24 Z" fill="${C.purple}"/>
  <path d="M32 14 L36 28 L50 32 L36 36 L32 50 L28 36 L14 32 L28 28 Z" fill="${C.purpleHi}" stroke="none"/>`);

const soulSkull = G(`
  <path d="M32 8 C46 8 54 18 54 30 C54 38 50 43 46 46 L46 54 H18 V46 C14 43 10 38 10 30 C10 18 18 8 32 8 Z" fill="${C.bone}"/>
  <ellipse cx="23" cy="30" rx="6.5" ry="7.5" fill="${C.ink}" stroke="none"/>
  <ellipse cx="41" cy="30" rx="6.5" ry="7.5" fill="${C.ink}" stroke="none"/>
  <path d="M32 38 l4 8 h-8 Z" fill="${C.ink}" stroke="none"/>
  <path d="M23 30 a6.5 7.5 0 0 1 6 -7.4 a5 6 0 0 0 -4 7.4 Z" fill="${C.green}" stroke="none"/>
  <path d="M41 30 a6.5 7.5 0 0 1 6 -7.4 a5 6 0 0 0 -4 7.4 Z" fill="${C.green}" stroke="none"/>`);

/* ------------------------------------------------------------- artillery */

const bomb = G(`
  <path d="M40 12 C48 4 58 6 58 6 C58 6 56 16 48 20" stroke="${C.goldLo}" stroke-width="5"/>
  <path d="M56 4 l4 -3 l1 5 l4 2 l-5 2 l-1 5 l-3 -4 l-5 1 Z" fill="${C.orangeHi}"/>
  <circle cx="29" cy="38" r="21" fill="${C.slate}"/>
  <path d="M29 17 A21 21 0 0 0 11 48 A24 24 0 0 1 29 17 Z" fill="${C.slateHi}" stroke="none"/>
  <ellipse cx="21" cy="29" rx="6" ry="4" fill="${C.steelHi}" stroke="none" transform="rotate(-35 21 29)"/>
  <rect x="34" y="12" width="12" height="9" rx="3" fill="${C.steelLo}" transform="rotate(35 40 16)"/>`);

const mortar = G(`
  <path d="M14 46 L32 12 L54 24 L36 58 Z" fill="${C.slate}"/>
  <path d="M14 46 L32 12 L40 16 L22 51 Z" fill="${C.slateHi}" stroke="none"/>
  <ellipse cx="43" cy="18" rx="12" ry="6.5" fill="${C.ink}" stroke="none" transform="rotate(28 43 18)"/>
  <circle cx="54" cy="7" r="7" fill="${C.orangeHi}"/>
  <path d="M8 52 h34 l-6 12 H14 Z" fill="${C.woodLo}"/>`);

const cannon = G(`
  <path d="M10 26 h38 a6 6 0 0 1 6 6 v6 a6 6 0 0 1 -6 6 H10 Z" fill="${C.slate}"/>
  <path d="M10 26 h38 a6 6 0 0 1 6 6 H10 Z" fill="${C.slateHi}" stroke="none"/>
  <ellipse cx="10" cy="35" rx="6" ry="10" fill="${C.ink}" stroke="none"/>
  <circle cx="34" cy="48" r="11" fill="${C.woodLo}"/>
  <circle cx="34" cy="48" r="4" fill="${C.gold}" stroke="none"/>
  <path d="M2 30 l-1 -8 l7 4 Z" fill="${C.orangeHi}"/>`);

const flameVent = G(`
  <path d="M32 2 C36 16 48 20 48 34 C48 47 41 56 32 56 C23 56 16 47 16 34 C16 22 28 18 32 2 Z" fill="${C.orange}"/>
  <path d="M32 20 C35 28 40 31 40 39 C40 47 36 52 32 52 C28 52 24 47 24 39 C24 32 29 28 32 20 Z" fill="${C.goldHi}" stroke="none"/>
  <path d="M8 58 h48" stroke="${C.slate}" stroke-width="7"/>`);

const teslaBolt = G(`
  <path d="M36 2 L14 34 H28 L24 62 L50 26 H34 Z" fill="${C.goldHi}"/>
  <path d="M36 2 L14 34 H21 L34 12 Z" fill="#FFFFFF" stroke="none"/>`);

/* ------------------------------------------------------------ HUD & misc */

const heart = G(`
  <path d="M32 60 C8 43 2 30 2 20 C2 10 10 3 19 3 C25 3 30 7 32 12 C34 7 39 3 45 3 C54 3 62 10 62 20 C62 30 56 43 32 60 Z" fill="${C.red}"/>
  <path d="M13 13 C17 8 25 9 27 15 C21 15 16 19 14 25 C11 21 10 16 13 13 Z" fill="${C.redHi}" stroke="none"/>`, 5.5);

/**
 * Bible 5.1: a stack of three coins at a 3/4 angle, `#F5C21E` body / `#FFE55C`
 * rim. Round 1 drew six overlapping discs and they fused into one amorphous
 * yellow ellipse at the 32 px it renders at in the pill. Three big discs with a
 * hard ink separation between each and a bright top face is the whole trick:
 * the separations are what make it read as a *stack* rather than a blob.
 */
const coins = (() => {
  /* Each disc is a rounded slab — top ellipse plus a rim wall — so the ink
   * contour traces a cylinder, not a flat oval. */
  const disc = (cy, body) => `
    <path d="M9 ${cy} a23 9.5 0 0 0 46 0 v6 a23 9.5 0 0 1 -46 0 Z" fill="${C.goldLo}"/>
    <ellipse cx="32" cy="${cy}" rx="23" ry="9.5" fill="${body}"/>`;
  return G(`
    ${disc(46, C.gold)}
    ${disc(35, C.gold)}
    ${disc(23, C.goldHi)}
    <ellipse cx="32" cy="23" rx="13" ry="5" fill="${C.gold}" stroke="none"/>
    <ellipse cx="25" cy="20" rx="7" ry="2.6" fill="#FFF6C8" stroke="none" transform="rotate(-12 25 20)"/>`, 5);
})();

const skull = G(`
  <path d="M32 3 C49 3 60 15 60 30 C60 39 55 46 49 50 V59 H15 V50 C9 46 4 39 4 30 C4 15 15 3 32 3 Z" fill="${C.bone}"/>
  <ellipse cx="21" cy="30" rx="9" ry="10" fill="${C.ink}" stroke="none"/>
  <ellipse cx="43" cy="30" rx="9" ry="10" fill="${C.ink}" stroke="none"/>
  <path d="M32 41 l5 10 h-10 Z" fill="${C.ink}" stroke="none"/>
  <path d="M22 51 v8 M32 51 v8 M42 51 v8" stroke="${C.ink}" stroke-width="3.4"/>`, 5.5);

const dollar = G(`
  <path d="M32 3 v58" stroke="${C.ink}" stroke-width="10"/>
  <path d="M32 5 v54" stroke="${C.goldHi}" stroke-width="5"/>
  <path d="M48 18 C48 10 40 8 32 8 C23 8 16 12 16 20 C16 36 48 28 48 44 C48 53 40 56 32 56 C22 56 15 52 15 44"
        stroke="${C.gold}" stroke-width="9" fill="none"/>`, 5);

const check = G(`<path d="M8 34 L24 50 L56 12" stroke="${C.green}" stroke-width="14" fill="none"/>`, 6);

const swordStat = G(`
  <path d="M32 4 L38 16 L36 42 H28 L26 16 Z" fill="${C.steelHi}"/>
  <path d="M18 42 h28 v6 H18 Z" fill="${C.gold}"/>
  <path d="M28 48 h8 v10 h-8 Z" fill="${C.woodLo}"/>`);

const hourglass = G(`
  <path d="M14 6 h36 v6 L36 32 L50 52 v6 H14 v-6 L28 32 L14 12 Z" fill="${C.bone}"/>
  <path d="M20 48 h24 L32 34 Z" fill="${C.gold}" stroke="none"/>
  <path d="M10 2 h44 v6 H10 Z M10 56 h44 v6 H10 Z" fill="${C.steel}"/>`);

const target = G(`
  <circle cx="32" cy="32" r="26" fill="${C.bone}"/>
  <circle cx="32" cy="32" r="18" fill="${C.red}" stroke="none"/>
  <circle cx="32" cy="32" r="10" fill="${C.bone}" stroke="none"/>
  <circle cx="32" cy="32" r="4" fill="${C.red}" stroke="none"/>`);

const star = G(`
  <path d="M32 3 L41 23 L63 26 L47 41 L51 62 L32 52 L13 62 L17 41 L1 26 L23 23 Z" fill="${C.goldHi}"/>`, 4.5);

/* Rain of Fire — a burning rock with a taper of flame, plus two lesser ones
 * behind it. Reads as "something is falling on you" at 40 px. */
const meteor = G(`
  <path d="M-2 -2 C22 4 40 16 50 32 L28 50 C22 30 10 10 -2 -2 Z" fill="${C.orange}"/>
  <path d="M8 6 C26 14 38 26 44 36 L30 44 C24 30 16 16 8 6 Z" fill="${C.goldHi}" stroke="none"/>
  <circle cx="40" cy="43" r="20" fill="${C.slate}"/>
  <path d="M40 23 A20 20 0 0 0 22 53 A23 23 0 0 1 40 23 Z" fill="${C.slateHi}" stroke="none"/>
  <circle cx="35" cy="37" r="5" fill="${C.orangeHi}" stroke="none"/>
  <circle cx="47" cy="49" r="3.4" fill="${C.orangeHi}" stroke="none"/>
  <circle cx="44" cy="33" r="2.6" fill="${C.orangeHi}" stroke="none"/>`);

const crossedSwords = G(`
  <path d="M2 4 L14 1 L46 40 L37 47 Z" fill="${C.steelHi}"/>
  <path d="M62 4 L50 1 L18 40 L27 47 Z" fill="${C.steel}"/>
  <path d="M17 44 L27 52 L20 62 L10 54 Z" fill="${C.woodLo}"/>
  <path d="M47 44 L37 52 L44 62 L54 54 Z" fill="${C.woodLo}"/>
  <path d="M13 41 h38 v8 H13 Z" fill="${C.gold}"/>`);

const flag = G(`
  <path d="M18 6 v52" stroke="${C.woodLo}" stroke-width="7"/>
  <path d="M20 8 L52 16 L20 30 Z" fill="${C.blue}"/>`);

const rangeRing = G(`
  <ellipse cx="32" cy="34" rx="27" ry="17" fill="none" stroke="${C.green}" stroke-width="7"/>
  <circle cx="32" cy="34" r="5" fill="${C.greenHi}"/>`);

/* Bible 7: explosions are a cauliflower of overlapping circles ramping
 * white-hot core -> yellow -> orange, with debris chips flung out. A ringed
 * disc with spokes read as a sun on the round-1 sheet. */
const splash = G(`
  <path d="M14 40 l-11 4 l9 5 Z" fill="${C.orangeHi}"/>
  <path d="M50 40 l11 4 l-9 5 Z" fill="${C.orangeHi}"/>
  <path d="M28 8 l-5 -7 l9 1 Z" fill="${C.orangeHi}"/>
  <circle cx="18" cy="34" r="13" fill="${C.orange}"/>
  <circle cx="46" cy="34" r="13" fill="${C.orange}"/>
  <circle cx="32" cy="20" r="14" fill="${C.orange}"/>
  <circle cx="32" cy="42" r="16" fill="${C.orange}"/>
  <circle cx="30" cy="32" r="13" fill="${C.gold}" stroke="none"/>
  <circle cx="34" cy="26" r="9" fill="${C.goldHi}" stroke="none"/>
  <circle cx="31" cy="27" r="4.5" fill="#FFF6C0" stroke="none"/>
  <ellipse cx="32" cy="57" rx="24" ry="5" fill="${C.goldLo}"/>`);

const armorStat = G(shieldBase(C.slate, C.slateHi));

/* kr-01/kr-14's pads are a LIGHT pewter face with DARK bars — the inverse of
 * what round 1 shipped. The glyph therefore has to be dark, and it carries a
 * light bevel rather than an ink outline so it reads as pressed metal. */
const padBar = '#26282C';
const pause = `<g fill="${padBar}" stroke="#EDF1F0" stroke-width="2" stroke-opacity=".5" stroke-linejoin="round">
  <rect x="16" y="9" width="13" height="46" rx="4"/><rect x="35" y="9" width="13" height="46" rx="4"/></g>`;
const ffwd = `<g fill="${padBar}" stroke="#EDF1F0" stroke-width="2" stroke-opacity=".5" stroke-linejoin="round">
  <path d="M9 9 L33 32 L9 55 Z"/><path d="M31 9 L55 32 L31 55 Z"/></g>`;

/* --------------------------------------------------- painted ability art */
/**
 * Bible 5.3 is explicit that the bottom-left frames carry *painted illustration*,
 * not the flat vector glyph vocabulary the plates use — that difference is what
 * makes KR's hero rail read as a character roster instead of a toolbar. These
 * three are drawn full-bleed on the 64 grid (see `art()`) so they fill the
 * frame's inner field the way a painted tile would.
 */

/** Sir Aldric. The HUD's one face — wave B's critics called the total absence
 *  of faces the dominant "not Kingdom Rush" tell at every zoom level, and the
 *  bottom-left rail is the one place a HUD can look you in the eye. Drawn big
 *  in the frame: at the 86 px this renders at, a head occupying less than half
 *  the circle reads as a helmet on a shelf rather than a character. */
const heroBust = (id) => `
  <defs><radialGradient id="hbg${id}" cx="0.4" cy="0.28" r="0.86">
    <stop offset="0" stop-color="#7C93B4"/><stop offset="0.52" stop-color="#415372"/>
    <stop offset="1" stop-color="#1A2130"/></radialGradient></defs>
  <rect width="64" height="64" fill="url(#hbg${id})"/>
  <g transform="translate(0 5)" stroke="${C.ink}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke">
    <path d="M-3 64 L3 48 Q32 39 61 48 L67 64 Z" fill="#2F55A0"/>
    <ellipse cx="7" cy="61" rx="14" ry="11" fill="#AEB8BE"/>
    <ellipse cx="57" cy="61" rx="14" ry="11" fill="#88929A"/>
    <path d="M13 64 Q15 53 32 50 Q49 53 51 64 Z" fill="#98A2A9"/>
    <path d="M25 40 h14 v11 h-14 Z" fill="#C4855A"/>
    <path d="M15 20 v15 c0 11 8 19 17 19 s17 -8 17 -19 V20 Z" fill="#EBB587"/>
    <path d="M15 20 v15 c0 11 8 19 17 19 V20 Z" fill="#F7CDA4" stroke="none"/>
    <path d="M17 34 c0 13 7 20 15 20 s15 -7 15 -20 c-6 6 -24 6 -30 0 Z" fill="#A9752C"/>
    <path d="M17 34 c0 13 7 20 15 20 V37 Z" fill="#C4903C" stroke="none"/>
    <path d="M21 33 q11 6 22 0 l-3 5 h-16 Z" fill="#8C5D1E" stroke="none"/>
    <path d="M26 40 q6 3 12 0" stroke="#6E4415" stroke-width="2.4" fill="none"/>
    <path d="M30 26 l2 6 h-4 Z" fill="#D79C6E" stroke="none"/>
    <ellipse cx="24" cy="30" rx="3.6" ry="4.3" fill="#161210" stroke="none"/>
    <ellipse cx="40" cy="30" rx="3.6" ry="4.3" fill="#161210" stroke="none"/>
    <circle cx="25.5" cy="28.4" r="1.5" fill="#FFFFFF" stroke="none"/>
    <circle cx="41.5" cy="28.4" r="1.5" fill="#FFFFFF" stroke="none"/>
    <path d="M18 24 L28 26.5" stroke="#8A5A22" stroke-width="3.4"/>
    <path d="M46 24 L36 26.5" stroke="#8A5A22" stroke-width="3.4"/>
    <path d="M10 23 C10 6 20 -1 32 -1 C44 -1 54 6 54 23 Z" fill="#9EA9B0"/>
    <path d="M10 23 C10 6 20 -1 32 -1 L32 23 Z" fill="#D6DFE3" stroke="none"/>
    <path d="M24 2 Q32 -12 40 2 L37 12 h-10 Z" fill="#B8332A"/>
    <path d="M24 2 Q32 -12 32 -12 L32 12 h-5 Z" fill="#E0574A" stroke="none"/>
    <rect x="8" y="17" width="48" height="8" rx="4" fill="#7B858D"/>
    <rect x="10" y="18.5" width="44" height="2.6" rx="1.3" fill="#CBD4D9" stroke="none"/>
  </g>`;

/** Reinforcements: crossed swords on a blue radial burst (bible 5.3 #1). */
const artReinforcements = `
  <defs><radialGradient id="rbg" cx="0.5" cy="0.44" r="0.74">
    <stop offset="0" stop-color="#BDEBFF"/><stop offset="0.34" stop-color="#4E93DE"/>
    <stop offset="1" stop-color="#10203E"/></radialGradient></defs>
  <rect width="64" height="64" fill="url(#rbg)"/>
  <g fill="#EAF8FF" opacity="0.42"><path d="M32 32 L77.7 27.2 L77.7 36.8 Z"/><path d="M32 32 L74.0 50.7 L69.2 59.0 Z"/><path d="M32 32 L59.0 69.2 L50.7 74.0 Z"/><path d="M32 32 L36.8 77.7 L27.2 77.7 Z"/><path d="M32 32 L13.3 74.0 L5.0 69.2 Z"/><path d="M32 32 L-5.2 59.0 L-10.0 50.7 Z"/><path d="M32 32 L-13.7 36.8 L-13.7 27.2 Z"/><path d="M32 32 L-10.0 13.3 L-5.2 5.0 Z"/><path d="M32 32 L5.0 -5.2 L13.3 -10.0 Z"/><path d="M32 32 L27.2 -13.7 L36.8 -13.7 Z"/><path d="M32 32 L50.7 -10.0 L59.0 -5.2 Z"/><path d="M32 32 L69.2 5.0 L74.0 13.3 Z"/></g>
  <circle cx="32" cy="32" r="17" fill="#FFFFFF" opacity="0.18"/>
  <g stroke="${C.ink}" stroke-width="3.4" stroke-linejoin="round" paint-order="stroke">
    <path d="M6 9 L13 4 L47 43 L41 48 Z" fill="${C.steelHi}"/>
    <path d="M58 9 L51 4 L17 43 L23 48 Z" fill="${C.steel}"/>
    <path d="M17 45 L26 52 L20 61 L11 54 Z" fill="${C.woodLo}"/>
    <path d="M47 45 L38 52 L44 61 L53 54 Z" fill="${C.woodLo}"/>
    <path d="M14 40 h36 v8 H14 Z" fill="${C.gold}"/>
    <path d="M14 40 h36 v3 H14 Z" fill="${C.goldHi}" stroke="none"/>
  </g>`;

/** Rain of Fire: burning bolts raining out of a dark cloud (bible 5.3 #2). */
const artRainOfFire = `
  <defs><linearGradient id="fbg" x1="0" y1="0" x2="0.2" y2="1">
    <stop offset="0" stop-color="#B85A1E"/><stop offset="0.44" stop-color="#61240A"/>
    <stop offset="1" stop-color="#230B05"/></linearGradient></defs>
  <rect width="64" height="64" fill="url(#fbg)"/>
  <g stroke="${C.ink}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke">
    <path d="M12 62 L5 33" stroke="${C.ink}" stroke-width="13"/>
    <path d="M32 66 L27 34" stroke="${C.ink}" stroke-width="13"/>
    <path d="M52 62 L59 33" stroke="${C.ink}" stroke-width="13"/>
    <path d="M12 62 L5 33" stroke="${C.orange}" stroke-width="8"/>
    <path d="M32 66 L27 34" stroke="${C.orange}" stroke-width="8"/>
    <path d="M52 62 L59 33" stroke="${C.orange}" stroke-width="8"/>
    <path d="M12 58 L7 38" stroke="${C.goldHi}" stroke-width="3.4"/>
    <path d="M32 60 L28 38" stroke="${C.goldHi}" stroke-width="3.4"/>
    <path d="M52 58 L57 38" stroke="${C.goldHi}" stroke-width="3.4"/>
    <path d="M12 66 L3 48 L22 51 Z" fill="${C.goldHi}"/>
    <path d="M32 68 L23 50 L42 53 Z" fill="${C.goldHi}"/>
    <path d="M52 66 L42 48 L61 51 Z" fill="${C.goldHi}"/>
    <path d="M3 20 a10 10 0 0 1 11 -10 a15 11 0 0 1 26 2 a9 9 0 0 1 11 8 a8.5 8.5 0 0 1 -8.5 8.5 H11.5 A8.5 8.5 0 0 1 3 20 Z" fill="#3B3138"/>
    <path d="M14 10 a15 11 0 0 1 22 0 a17 14 0 0 0 -22 0 Z" fill="#6E5F73" stroke="none"/>
    <ellipse cx="17" cy="18" rx="6" ry="3.4" fill="#544759" stroke="none"/>
  </g>`;

/** Hero ultimate: the hero's own art behind a whirling blade sweep (bible 5.3 #3). */
const artHeroUlt = `
  ${heroBust('u')}
  <g stroke-linejoin="round" stroke-linecap="round">
    <path d="M1 40 A34 30 0 0 0 63 33" fill="none" stroke="${C.ink}" stroke-width="13"/>
    <path d="M1 40 A34 30 0 0 0 63 33" fill="none" stroke="${C.goldHi}" stroke-width="7"/>
    <path d="M1 40 A34 30 0 0 0 63 33" fill="none" stroke="#FFFBE0" stroke-width="2.6"/>
    <path d="M63 33 L46 22 L58 47 Z" fill="${C.steelHi}" stroke="${C.ink}" stroke-width="3.4"/>
  </g>`;

export const ICONS = {
  // tower families (tier 1 art doubles as the family mark)
  archer: arrowSet, barracks: shield, mage: orbStaff, artillery: bomb,
  // tiers
  'archer:0': arrowSet, 'archer:1': bow, 'archer:2': crossbow,
  'barracks:0': shield, 'barracks:1': shieldSword, 'barracks:2': helm,
  'mage:0': orbStaff, 'mage:1': wizardHat, 'mage:2': crystal,
  'artillery:0': bomb, 'artillery:1': mortar, 'artillery:2': cannon,
  // specialisations
  musketeer: musket, ranger: rangerArrow,
  holyOrder: crossShield, barbarian: axe,
  arcaneWizard: arcaneStar, sorcerer: soulSkull,
  dwaarpTower: flameVent, necromancer: teslaBolt,
  // spells
  rainOfFire: meteor, reinforcements: crossedSwords,
  // hud + stat glyphs
  heart, coins, skull, dollar, check, star, flag, pause, ffwd,
  xp: star,
  dmg: swordStat, rate: hourglass, acc: target, range: rangeRing,
  splash, armor: armorStat, hp: heart,
};

/**
 * Inline SVG markup for `name` at `size` px.
 * Returns an empty string for unknown names so a missing icon degrades to a
 * blank plate rather than throwing inside a render path.
 */
export function icon(name, size = 48, cls = '') {
  const body = ICONS[name];
  if (!body) return '';
  return `<svg class="kr-i ${cls}" width="${size}" height="${size}" viewBox="-2 -2 68 68" aria-hidden="true">${body}</svg>`;
}

/**
 * Painted, full-bleed illustration for the bottom-left rail (bible 5.3).
 * Separate from `icon()` because these fill their frame edge to edge instead of
 * floating a glyph in the middle of a padded box.
 */
export const ART = {
  hero: heroBust('p'),
  reinforcements: artReinforcements,
  rainOfFire: artRainOfFire,
  whirlwind: artHeroUlt,
  warcry: artHeroUlt,
};

export function art(name, size = 92, cls = '') {
  const body = ART[name];
  if (!body) return '';
  return `<svg class="kr-art ${cls}" width="${size}" height="${size}" viewBox="0 0 64 64"
     preserveAspectRatio="xMidYMid slice" aria-hidden="true">${body}</svg>`;
}

/** The icon key for a tower at (family, tier, spec). */
export function towerIconKey(family, tier, spec) {
  if (tier >= 3 && spec) return spec;
  return `${family}:${Math.min(tier, 2)}`;
}
