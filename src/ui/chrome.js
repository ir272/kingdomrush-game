/**
 * HUD chrome — the carved-wood / hammered-pewter surface language.
 *
 * OWNER: ui agent.
 *
 * Everything here is a data-URI SVG used as a `background-image`. That buys the
 * three things a stack of CSS boxes cannot: real chamfered corners with metal
 * brackets laid over them, a hard near-black contour on every edge, and crisp
 * bevels at any DPR — with zero extra DOM nodes and zero GPU cost against the
 * draw budget (CONTRACT §6 counts WebGL draws; the HUD is composited).
 *
 * Measurements come from STYLE_BIBLE §5.5/§5.6, which were taken off kr-14 and
 * kr-15 at 1920x1080. Plate ≈ 92 px there; ours run 116 px because CONTRACT
 * WAVE-C calls out that our old 56 px discs vanished against grass.
 */

/* Single-quoted: these strings are also written into inline `style="…"`
 * attributes, and a double quote there truncates the attribute and silently
 * drops the background. encodeURIComponent already escapes every quote inside
 * the SVG itself, so nothing can close this one early. */
const uri = (svg) => `url('data:image/svg+xml;utf8,${encodeURIComponent(svg.replace(/\s+/g, ' ').trim())}')`;

const INK = '#16120F';

/* Pewter: kr-14's hammered steel. Lit top-left, mid body, dark under-edge. */
const PEWTER = `
  <linearGradient id="pw" x1="0" y1="0" x2="0.35" y2="1">
    <stop offset="0" stop-color="#DFE3E1"/><stop offset="0.42" stop-color="#A7AEB0"/>
    <stop offset="0.75" stop-color="#7A8184"/><stop offset="1" stop-color="#5A6063"/>
  </linearGradient>`;

/* Stained wood plate face: kr-14 #3B322B / #40362E, lifted a little so the
 * plate out-values the grass it sits on (colour law, rule 2). */
const WOOD = `
  <linearGradient id="wd" x1="0" y1="0" x2="0.18" y2="1">
    <stop offset="0" stop-color="#7A6350"/><stop offset="0.34" stop-color="#57452F"/>
    <stop offset="0.72" stop-color="#3D3020"/><stop offset="1" stop-color="#2A2016"/>
  </linearGradient>
  <radialGradient id="vg" cx="0.5" cy="0.4" r="0.74">
    <stop offset="0.4" stop-color="#000000" stop-opacity="0"/>
    <stop offset="1" stop-color="#000000" stop-opacity="0.46"/>
  </radialGradient>`;

const grain = (w, h, n = 7) => {
  let s = '';
  for (let i = 1; i < n; i++) {
    const x = (w / n) * i;
    s += `<path d="M${x.toFixed(1)} 6 V${h - 6}" stroke="#000" stroke-opacity="${i % 2 ? 0.16 : 0.09}" stroke-width="${i % 3 ? 2 : 3.5}" fill="none"/>`;
  }
  return s;
};

const rivet = (x, y, r = 3.2) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#4E5457" stroke="${INK}" stroke-width="1.6"/>
   <circle cx="${x - r * 0.3}" cy="${y - r * 0.35}" r="${r * 0.42}" fill="#E4E8E7"/>`;

/* ------------------------------------------------------- the corner plate */
/**
 * The signature kr-14 plate: chamfered stained-wood octagon with a hammered
 * pewter bracket laid across each corner and a clasp at mid-left/mid-right.
 */
export function plateSVG(w = 120, h = 116, c = 22) {
  const body = `M${c + 3} 4 H${w - c - 3} L${w - 4} ${c + 3} V${h - c - 3} L${w - c - 3} ${h - 4} H${c + 3} L4 ${h - c - 3} V${c + 3} Z`;
  const br = (pts) => `<path d="${pts}" fill="url(#pw)" stroke="${INK}" stroke-width="3.8" stroke-linejoin="round"/>`;
  const k = 21;              // how far a bracket laps onto each straight edge
  const j = c + 20;          // how far the bracket reaches along the chamfer
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>${PEWTER}${WOOD}<clipPath id="bd"><path d="${body}"/></clipPath></defs>
    <path d="${body}" fill="url(#wd)" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <g clip-path="url(#bd)">${grain(w, h)}
      <path d="M0 6 H${w}" stroke="#C9B79A" stroke-opacity="0.28" stroke-width="5" fill="none"/></g>
    <path d="${body}" fill="url(#vg)" stroke="none"/>
    <rect x="-1" y="${h / 2 - 15}" width="17" height="30" rx="5" fill="url(#pw)" stroke="${INK}" stroke-width="3.4"/>
    <rect x="${w - 16}" y="${h / 2 - 15}" width="17" height="30" rx="5" fill="url(#pw)" stroke="${INK}" stroke-width="3.4"/>
    ${br(`M${k} 3 H${j} L3 ${j} V${k} Z`)}
    ${br(`M${w - k} 3 H${w - j} L${w - 3} ${j} V${k} Z`)}
    ${br(`M${k} ${h - 3} H${j} L3 ${h - j} V${h - k} Z`)}
    ${br(`M${w - k} ${h - 3} H${w - j} L${w - 3} ${h - j} V${h - k} Z`)}
    ${rivet(16, 16, 3.6)}${rivet(w - 16, 16, 3.6)}${rivet(16, h - 16, 3.6)}${rivet(w - 16, h - 16, 3.6)}
  </svg>`);
}

/* ---------------------------------------------------------- the cost badge */
/** The darker wood tab that hangs off a plate's bottom edge with two rivets. */
export function costTabSVG(w = 90, h = 54) {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>${PEWTER}</defs>
    <rect x="${w * 0.2}" y="0" width="17" height="18" rx="4" fill="url(#pw)" stroke="${INK}" stroke-width="3.4"/>
    <rect x="${w * 0.6}" y="0" width="17" height="18" rx="4" fill="url(#pw)" stroke="${INK}" stroke-width="3.4"/>
    <rect x="3" y="10" width="${w - 6}" height="${h - 14}" rx="10" fill="#3A2E22" stroke="${INK}" stroke-width="4.4"/>
    <rect x="9" y="16" width="${w - 18}" height="${h - 26}" rx="7" fill="#16110C" fill-opacity="0.62"/>
  </svg>`);
}

/* -------------------------------------------------------------- the rings */
/**
 * The band that ties a radial together. `broken` gives kr-14's interrupted
 * chain (build menu); solid gives kr-15's complete riveted ring (upgrade).
 */
export function ringSVG(R, broken) {
  const s = R * 2 + 34;
  const c = s / 2;
  const circ = 2 * Math.PI * R;
  // An SVG circle's dash pattern starts at 3 o'clock and runs clockwise, so
  // half an "on" of offset centres the first arc due east and the remaining
  // three land on N/S/W. Without this the chain sits at 45° to the plates.
  const Q = circ / 4;
  const on = Q * 0.58;
  const dash = broken
    ? `stroke-dasharray="${on.toFixed(2)} ${(Q - on).toFixed(2)}" stroke-dashoffset="${(on / 2).toFixed(2)}"`
    : '';
  /** kr-14's chain keeper: a steel lozenge where each arc crosses a cardinal. */
  const keeper = (dx, dy, rot) =>
    `<g transform="translate(${c + dx} ${c + dy}) rotate(${rot})">
       <path d="M-15 0 L-7 -9 H7 L15 0 L7 9 H-7 Z" fill="url(#pw)" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>
       ${rivet(0, 0, 2.8)}</g>`;
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
    <defs>${PEWTER}</defs>
    <circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${INK}" stroke-width="21" ${dash} stroke-linecap="round"/>
    <circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="url(#pw)" stroke-width="14" ${dash} stroke-linecap="round"/>
    <circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="#26221E" stroke-width="4"
            stroke-dasharray="3 16" stroke-linecap="round" opacity="0.9"/>
    ${broken ? keeper(0, -R, 90) + keeper(0, R, 90) + keeper(-R, 0, 0) + keeper(R, 0, 0) : ''}
  </svg>`);
}

/* ----------------------------------------------------------- framed tiles */
/** Pewter-framed dark tile — spell buttons, hero-style badges (bible §5.3). */
export function tileSVG(w = 84, h = 84, r = 14) {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>${PEWTER}
      <linearGradient id="fld" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#39414A"/><stop offset="1" stop-color="#1B1F26"/>
      </linearGradient></defs>
    <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="${r}" fill="url(#pw)" stroke="${INK}" stroke-width="4"/>
    <rect x="11" y="11" width="${w - 22}" height="${h - 22}" rx="${r - 5}" fill="url(#fld)" stroke="${INK}" stroke-width="3.4"/>
    ${rivet(13, 13, 2.6)}${rivet(w - 13, 13, 2.6)}${rivet(13, h - 13, 2.6)}${rivet(w - 13, h - 13, 2.6)}
  </svg>`);
}

/* -------------------------------------------------------- the pewter pad */
/**
 * kr-01 / kr-14's pause and speed control: a LIGHT hammered pewter face with a
 * dark rim and dark glyphs. Round 1 shipped a near-black plate with light
 * glyphs — value-inverted, and the only chrome element in the frame darker than
 * its own frame, which made it read as a video-player control.
 */
export function padSVG(w = 54, h = 54, r = 13) {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><linearGradient id="pf" x1="0" y1="0" x2="0.12" y2="1">
      <stop offset="0" stop-color="#DAD8D9"/><stop offset="0.38" stop-color="#B9BDBD"/>
      <stop offset="0.78" stop-color="#9A968B"/><stop offset="1" stop-color="#858175"/>
    </linearGradient></defs>
    <rect x="2.5" y="2.5" width="${w - 5}" height="${h - 5}" rx="${r}" fill="url(#pf)"
          stroke="#2A2B2E" stroke-width="4"/>
    <path d="M${r} 7 H${w - r}" stroke="#F2F5F3" stroke-opacity="0.75" stroke-width="3.4" stroke-linecap="round" fill="none"/>
    <path d="M${r} ${h - 7} H${w - r}" stroke="#5F5C54" stroke-opacity="0.6" stroke-width="3" stroke-linecap="round" fill="none"/>
    ${rivet(11, 11, 2.6)}${rivet(w - 11, 11, 2.6)}${rivet(11, h - 11, 2.6)}${rivet(w - 11, h - 11, 2.6)}
  </svg>`);
}

/* ------------------------------------------------------ the hero portrait */
/**
 * Bible 5.3: an ~86 px circular pewter ring with a small notch at 12 o'clock
 * and a hairline dark outline. Drawn as a ring *over* the art so the painted
 * portrait can bleed to the frame's inner edge.
 */
export function portraitRingSVG(d = 104) {
  const c = d / 2, R = c - 7;
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${d}" height="${d}" viewBox="0 0 ${d} ${d}">
    <defs>${PEWTER}</defs>
    <circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${INK}" stroke-width="15"/>
    <circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="url(#pw)" stroke-width="10"/>
    <path d="M${c - 13} 5 h26 l-5 15 h-16 Z" fill="url(#pw)" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>
    ${rivet(c, 12, 2.8)}
    ${rivet(11, c + 4, 2.4)}${rivet(d - 11, c + 4, 2.4)}
    <circle cx="${c}" cy="${c}" r="${R - 5.5}" fill="none" stroke="${INK}" stroke-width="2.4" opacity="0.85"/>
  </svg>`);
}

/* ------------------------------------------------------ the ability frame */
/** kr-01's ~92 px rounded-square pewter ability frame. Field is left open so
 *  painted art can fill it edge to edge. */
export function frameSVG(w = 104, h = 104, r = 17) {
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>${PEWTER}</defs>
    <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="${r}" fill="url(#pw)" stroke="${INK}" stroke-width="4.4"/>
    <path d="M${r} 8 H${w - r}" stroke="#F2F5F3" stroke-opacity="0.6" stroke-width="3" stroke-linecap="round" fill="none"/>
    <rect x="11" y="11" width="${w - 22}" height="${h - 22}" rx="${r - 6}" fill="none" stroke="${INK}" stroke-width="3.6"/>
    ${rivet(13, 13, 2.8)}${rivet(w - 13, 13, 2.8)}${rivet(13, h - 13, 2.8)}${rivet(w - 13, h - 13, 2.8)}
  </svg>`);
}

/** Wooden board with steel strap hinges — menus and the result card (§5.7).
 *
 * Bible 5.7 asks for stained wood with *visible grain strokes and knots*,
 * strap hinges with rivets at the TOP corners only, and top-lit plank seams
 * (one dark line, one light line — §3.1). Round 1 shipped a two-stop gradient
 * with four identical straps and no grain, and the critic called it the weakest
 * artefact in the lane. Grain and knots are deterministic (integer hashes of
 * the plank index), not random — CONTRACT §2.
 */
export function boardSVG(w = 640, h = 540) {
  /* Strap hinge: a steel band down from the top edge with three rivets. */
  const strap = (x) =>
    `<path d="M${x} 12 h38 v104 l-19 14 l-19 -14 Z" fill="url(#pw)" stroke="${INK}" stroke-width="4.6" stroke-linejoin="round"/>
     <path d="M${x + 6} 20 h26" stroke="#F2F5F3" stroke-opacity="0.5" stroke-width="3" stroke-linecap="round" fill="none"/>
     ${rivet(x + 19, 30, 4)}${rivet(x + 19, 66, 4)}${rivet(x + 19, 100, 4)}`;

  const n = 5, pw = (w - 24) / n;
  let planks = '';
  for (let i = 0; i < n; i++) {
    const x0 = 12 + pw * i;
    if (i) {
      // Top-lit bevel on the seam: 1 px dark then 1 px light, bible 3.1.
      planks += `<path d="M${x0.toFixed(1)} 8 V${h - 8}" stroke="#241906" stroke-opacity="0.7" stroke-width="4"/>
                 <path d="M${(x0 + 3.5).toFixed(1)} 8 V${h - 8}" stroke="#B08B56" stroke-opacity="0.26" stroke-width="2.2"/>`;
    }
    // Six or seven grain strokes per plank, bowed slightly, plus two knots.
    for (let g = 0; g < 7; g++) {
      const t = (g * 37 + i * 61) % 100;               // deterministic jitter
      const gx = x0 + 10 + ((pw - 20) * t) / 100;
      const span = 60 + ((i * 43 + g * 67) % 150);
      const y0 = 16 + ((i * 53 + g * 29) % (h - span - 32));
      const y1 = y0 + span;
      const bow = ((t % 7) - 3) * 2.4;
      planks += `<path d="M${gx.toFixed(1)} ${y0} Q${(gx + bow).toFixed(1)} ${((y0 + y1) / 2).toFixed(0)} ${gx.toFixed(1)} ${y1}"
                  stroke="${g % 2 ? '#2C1E0A' : '#A5865A'}" stroke-opacity="${g % 2 ? 0.22 : 0.13}"
                  stroke-width="${g % 3 ? 1.8 : 2.8}" stroke-linecap="round" fill="none"/>`;
    }
    for (let k = 0; k < 2; k++) {
      const kx = x0 + pw * (k ? 0.62 : 0.34);
      const ky = 60 + ((i * 91 + k * 173) % (h - 150));
      planks += `<ellipse cx="${kx.toFixed(1)}" cy="${ky}" rx="9" ry="6" fill="#39270F" fill-opacity="0.55"/>
                 <ellipse cx="${kx.toFixed(1)}" cy="${ky}" rx="4.4" ry="2.8" fill="#201607" fill-opacity="0.6"/>
                 <ellipse cx="${(kx - 1.5).toFixed(1)}" cy="${ky - 2}" rx="7" ry="4" fill="none"
                          stroke="#B08B56" stroke-opacity="0.18" stroke-width="1.6"/>`;
    }
  }
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>${PEWTER}
      <linearGradient id="pl" x1="0" y1="0" x2="0.14" y2="1">
        <stop offset="0" stop-color="#8E6E41"/><stop offset="0.3" stop-color="#6B512F"/>
        <stop offset="0.7" stop-color="#4B361D"/><stop offset="1" stop-color="#2E210E"/></linearGradient>
      <radialGradient id="bvg" cx="0.5" cy="0.42" r="0.78">
        <stop offset="0.45" stop-color="#000" stop-opacity="0"/>
        <stop offset="1" stop-color="#000" stop-opacity="0.42"/></radialGradient>
      <clipPath id="bc"><rect x="8" y="8" width="${w - 16}" height="${h - 16}" rx="20"/></clipPath></defs>
    <rect x="8" y="8" width="${w - 16}" height="${h - 16}" rx="20" fill="url(#pl)" stroke="${INK}" stroke-width="7"/>
    <g clip-path="url(#bc)">${planks}
      <rect x="8" y="8" width="${w - 16}" height="${h - 16}" fill="url(#bvg)"/></g>
    <rect x="19" y="19" width="${w - 38}" height="${h - 38}" rx="13" fill="none" stroke="#C99B4D" stroke-width="5"/>
    <rect x="19" y="19" width="${w - 38}" height="${h - 38}" rx="13" fill="none" stroke="#FEDF84" stroke-width="2" opacity="0.5"/>
    ${strap(30)}${strap(w - 68)}
  </svg>`);
}

/**
 * The whole HUD skin. Injected once; the UISystem only writes structure.
 *
 * ## Typography
 *
 * Bible 5.7: "a single hand-lettered all-caps face throughout, slightly italic,
 * irregular baseline, generous letter-spacing… there is no thin type anywhere in
 * this game." Round 1 shipped a system font stack with mixed-case body copy and
 * lost a blind sheet on it. `KRHand` is Lilita One (SIL OFL 1.1) embedded as a
 * woff2 data URI in the index.html <style> block — the capture harness fails the
 * build on any outbound request, so it cannot be linked. Every #ui-root string
 * is upper-cased in CSS rather than in JS so the DOM keeps readable content.
 *
 * The outline is eight offset text shadows rather than -webkit-text-stroke,
 * which would eat into the glyph.
 *
 * ## Motion
 *
 * Bible 6 / checklist 12: "every UI interaction overshoots, nothing eases
 * linearly." `--kr-spring` is the one easing curve; every transform transition
 * and every entrance uses it. Entrances use `animation-fill-mode: backwards`
 * deliberately — `both` would keep the animated transform applied after the
 * animation finished and shadow the :hover / :active rules. `backwards` covers
 * the stagger delay and then hands the element back to its base rule.
 */
export function injectStyles() {
  if (document.getElementById('kr-ui-style')) return;
  const s = document.createElement('style');
  s.id = 'kr-ui-style';
  s.textContent = `
:root {
  --kr-face: 'KRHand','Arial Rounded MT Bold','Chalkboard SE','Trebuchet MS',system-ui,sans-serif;
  --kr-ink: #16120F;
  --kr-cream: #F4F0DF;
  --kr-gold: #FFE000;
  --kr-goldsoft: #FFD34D;
  --kr-acid: #CCF337;
  --kr-spring: cubic-bezier(.34,1.56,.64,1);
  --kr-plate: ${plateSVG()};
  --kr-cost: ${costTabSVG()};
  --kr-tile: ${tileSVG()};
  --kr-pad: ${padSVG()};
  --kr-frame: ${frameSVG()};
  --kr-portrait: ${portraitRingSVG()};
}
/* :where() keeps these resets at zero specificity so component rules win. */
:where(#ui-root, #ui-root *) { font-family: var(--kr-face); font-weight:400;
  text-transform:uppercase; letter-spacing:.045em; font-synthesis:style; }
:where(#ui-root button) { background:none; border:0; color:inherit; font:inherit; padding:0;
  -webkit-font-smoothing:antialiased; }

/* Outline + drop shadow. Every glyph over the playfield carries this. */
.kr-out {
  text-shadow:
    -2px -2px 0 var(--kr-ink), 2px -2px 0 var(--kr-ink), -2px 2px 0 var(--kr-ink), 2px 2px 0 var(--kr-ink),
    0 -2.6px 0 var(--kr-ink), 0 2.6px 0 var(--kr-ink), -2.6px 0 0 var(--kr-ink), 2.6px 0 0 var(--kr-ink),
    0 3px 3px rgba(0,0,0,.72);
}
.kr-out-s {
  text-shadow:
    -1.4px -1.4px 0 var(--kr-ink), 1.4px -1.4px 0 var(--kr-ink), -1.4px 1.4px 0 var(--kr-ink), 1.4px 1.4px 0 var(--kr-ink),
    0 -1.8px 0 var(--kr-ink), 0 1.8px 0 var(--kr-ink), -1.8px 0 0 var(--kr-ink), 1.8px 0 0 var(--kr-ink),
    0 2px 2px rgba(0,0,0,.7);
}
.kr-i { display:block; filter: drop-shadow(0 2px 2px rgba(0,0,0,.55)); }
.kr-art { display:block; width:100%; height:100%; }

/* ---------------------------------------------------- top-left resources */
/* Bible 5.1: two stacked fully-rounded pills, #1E1A10 @ ~80%, NO border. */
.kr-res { position:absolute; left:26px; top:16px; display:flex; flex-direction:column; gap:6px; align-items:flex-start; }
.kr-pill { display:flex; align-items:center; height:46px; padding:0 20px 0 10px; gap:9px;
  border-radius:23px; background:rgba(30,26,16,.84); box-shadow:0 3px 8px rgba(0,0,0,.42); }
.kr-pill.kr-row2 { height:42px; border-radius:21px; }
.kr-num { font-size:28px; font-style:italic; letter-spacing:.05em; color:var(--kr-cream);
  line-height:1; transform:translateY(-1px); }
.kr-pill.kr-row2 .kr-num { font-size:25px; letter-spacing:.09em; }
.kr-gap { width:12px; }
.kr-num.kr-low { color:#FF8474; }

/* --------------------------------------------------------- top-right pads */
/* Bible 5.2 / kr-14: LIGHT pewter face, DARK glyph. Not the inverse. */
.kr-sys { position:absolute; right:24px; top:16px; display:flex; gap:10px; }
.kr-pad { width:54px; height:54px; cursor:pointer; display:grid; place-items:center;
  background:var(--kr-pad); background-size:100% 100%;
  filter:drop-shadow(0 3px 5px rgba(0,0,0,.5));
  transition:filter .12s ease, transform .12s var(--kr-spring); }
.kr-pad .kr-i { filter:none; }
.kr-pad:hover { transform:translateY(-3px); filter:brightness(1.12) drop-shadow(0 5px 7px rgba(0,0,0,.5)); }
.kr-pad:active { transform:scale(.92); transition-duration:60ms; }
.kr-pad.kr-active { filter:brightness(1.1) drop-shadow(0 0 9px rgba(255,224,0,.75)); }

/* ------------------------------------------- bottom-left hero + abilities */
/* Bible 5.3: circular hero portraits with a level badge and a segmented XP
 * bar, then three painted ability frames with a gold charge pill. Round 1 had
 * two flat toolbar chips and no hero at all. */
.kr-rail { position:absolute; left:26px; bottom:24px; display:flex; align-items:flex-end; gap:20px; }

.kr-hero { position:relative; display:flex; flex-direction:column; align-items:center; gap:7px;
  animation:kr-rise 300ms var(--kr-spring) backwards; }
.kr-hero-port { position:relative; width:104px; height:104px; cursor:pointer;
  filter:drop-shadow(0 5px 9px rgba(0,0,0,.6));
  transition:transform .14s var(--kr-spring), filter .14s ease; }
.kr-hero-port:hover { transform:translateY(-3px); filter:brightness(1.1) drop-shadow(0 7px 10px rgba(0,0,0,.6)); }
.kr-hero-port:active { transform:scale(.94); transition-duration:60ms; }
.kr-hero-art { position:absolute; inset:9px; border-radius:50%; overflow:hidden;
  box-shadow:inset 0 0 0 2px var(--kr-ink); }
.kr-hero-ring { position:absolute; inset:0; background:var(--kr-portrait); background-size:100% 100%;
  pointer-events:none; }
.kr-hero.kr-dead .kr-hero-art { filter:grayscale(1) brightness(.45); }
.kr-hero-resp { position:absolute; inset:0; display:none; place-items:center;
  font:italic 30px/1 var(--kr-face); color:#FF8474; }
.kr-hero.kr-dead .kr-hero-resp { display:grid; }
/* level capsule + segmented XP bar, bible 5.3 */
.kr-hero-cap { display:flex; align-items:center; gap:6px; width:104px; height:24px; padding:0 6px 0 3px;
  border-radius:12px; background:rgba(24,21,14,.9); box-shadow:0 0 0 2px var(--kr-ink), 0 3px 6px rgba(0,0,0,.5); }
.kr-hero-lvl { display:grid; place-items:center; width:21px; height:18px; border-radius:4px;
  background:#0F0D09; color:var(--kr-goldsoft); font:italic 14px/1 var(--kr-face); letter-spacing:0; }
.kr-hero-xp { position:relative; flex:1; height:12px; border-radius:6px; background:#2A2A22;
  box-shadow:inset 0 0 0 1.5px var(--kr-ink); overflow:hidden; }
.kr-hero-xp i { display:block; height:100%; border-radius:6px;
  background:linear-gradient(180deg,#B6FF7A 0%,#95FF4D 42%,#4A8F0F 100%); }
.kr-hero-xp::after { content:''; position:absolute; inset:0; pointer-events:none;
  background:repeating-linear-gradient(90deg, rgba(0,0,0,.62) 0 1.6px, transparent 1.6px 12px); }

.kr-spellbar { display:flex; gap:16px; align-items:flex-end; }
.kr-spell { position:relative; width:104px; height:104px; cursor:pointer;
  background:var(--kr-frame); background-size:100% 100%;
  filter:drop-shadow(0 5px 9px rgba(0,0,0,.6));
  transition:transform .14s var(--kr-spring), filter .14s ease;
  animation:kr-rise 300ms var(--kr-spring) backwards; animation-delay:calc(var(--i,0) * 45ms); }
.kr-spell-art { position:absolute; inset:14px; border-radius:9px; overflow:hidden;
  box-shadow:inset 0 0 0 2px var(--kr-ink); }
/* Bible 5.3: on cooldown the icon desaturates and a dark wipe sweeps CLOCKWISE
 * over it — a conic gradient, not the linear bar round 1 shipped. */
.kr-spell-cd { position:absolute; inset:0; pointer-events:none; }
.kr-spell.kr-cooling .kr-art { filter:saturate(.3) brightness(.72); }
.kr-spell:hover { transform:translateY(-3px); filter:brightness(1.12) drop-shadow(0 7px 11px rgba(0,0,0,.6)); }
.kr-spell:active { transform:scale(.92); transition-duration:60ms; }
.kr-spell.kr-armed { filter:brightness(1.18) drop-shadow(0 0 14px rgba(255,224,0,.95)); }
/* gold charge pill hanging off the bottom edge (bible 5.3) */
.kr-spell-pip { position:absolute; left:50%; bottom:-9px; transform:translateX(-50%); width:58px; height:18px;
  border-radius:9px; background:#241D17; box-shadow:inset 0 0 0 3px var(--kr-ink), 0 2px 4px rgba(0,0,0,.5);
  overflow:hidden; }
.kr-spell-pip i { display:block; height:100%; border-radius:9px;
  background:linear-gradient(180deg,#FFEE9A 0%,#F5C21E 45%,#B57C10 100%); }
.kr-hot { position:absolute; right:-5px; top:-7px; width:24px; height:24px; border-radius:50%;
  background:#241D17; border:2.5px solid var(--kr-ink); color:var(--kr-goldsoft);
  font:14px/20px var(--kr-face); text-align:center; letter-spacing:0; }

@keyframes kr-rise { from { transform:translateY(26px) scale(.86); opacity:0; } }

/* -------------------------------------------------------- call-wave badge */
/* Bible 5.4: circular skull badge ringed hot orange with an arrow tab, sitting
 * NEXT TO THE SPAWN PORTAL it belongs to, its ring draining as a countdown. */
.kr-wavebtn { position:absolute; width:88px; height:88px; cursor:pointer; transform:translate(-50%,-50%);
  display:grid; place-items:center; border-radius:50%;
  background:radial-gradient(circle at 36% 28%, #4A4038, #201A15 70%);
  box-shadow:0 4px 10px rgba(0,0,0,.6), inset 0 0 0 3px var(--kr-ink);
  transition:filter .12s ease; }
.kr-wavebtn:hover { filter:brightness(1.2); }
/* The ring is the gauge: a conic sweep that drains with waves.countdown. */
/* An SVG arc rather than a conic-gradient: the gauge needs an ink contour on
 * both edges of the band, and masking a conic to a ring throws the contours
 * away with it. stroke-dashoffset is set per frame from waves.countdown. */
.kr-wavering { position:absolute; inset:-11px; pointer-events:none; overflow:visible;
  filter:drop-shadow(0 3px 6px rgba(0,0,0,.55)); }
.kr-wavebtn::after { content:''; position:absolute; left:-34px; top:50%; transform:translateY(-50%);
  border:16px solid transparent; border-right-color:#E8701C; filter:drop-shadow(-2px 0 0 var(--kr-ink)); }
.kr-wavebtn.kr-flip::after { left:auto; right:-34px; border-right-color:transparent; border-left-color:#E8701C;
  filter:drop-shadow(2px 0 0 var(--kr-ink)); }
.kr-wavebtn.kr-urgent { animation:kr-pulse .9s ease-in-out infinite; }
@keyframes kr-pulse { 0%,100%{ filter:none; } 50%{ filter:drop-shadow(0 0 16px rgba(232,112,28,.95)); } }
.kr-wavebonus { position:absolute; transform:translate(-50%,0); display:flex; align-items:center; gap:5px;
  height:28px; padding:0 11px 0 7px; border-radius:14px; background:rgba(30,26,16,.88); }
.kr-wavebonus span { font:italic 17px/1 var(--kr-face); color:var(--kr-gold); }

/* ------------------------------------------------------------- the radial */
.kr-radial { position:absolute; transform:translate(-50%,-50%); pointer-events:none !important; }
.kr-radial > * { pointer-events:auto; }
.kr-ring { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
  background-size:100% 100%; pointer-events:none; filter:drop-shadow(0 4px 6px rgba(0,0,0,.55));
  animation:kr-ringpop 200ms var(--kr-spring) backwards; }
@keyframes kr-ringpop { from { transform:translate(-50%,-50%) scale(.55) rotate(-16deg); opacity:0; } }

/* Bible 6: the radial springs open outward from the plot centre over ~180 ms
 * with overshoot, plates staggered ~30 ms apart. --fx/--fy are set per plate to
 * the inverse of its offset so each one starts at the plot and flies out. */
.kr-plate { position:absolute; transform:translate(-50%,-50%); width:120px; cursor:pointer;
  display:flex; flex-direction:column; align-items:center;
  transition:transform .13s var(--kr-spring), filter .13s ease;
  animation:kr-pop 190ms var(--kr-spring) backwards; animation-delay:calc(var(--i,0) * 32ms); }
@keyframes kr-pop {
  from { transform:translate(-50%,-50%) translate(var(--fx,0px), var(--fy,0px)) scale(.34); opacity:0; }
  70%  { transform:translate(-50%,-50%) scale(1.07); opacity:1; }
}
.kr-plate-face { width:120px; height:116px; display:grid; place-items:center;
  background:var(--kr-plate); background-size:100% 100%;
  filter:drop-shadow(0 5px 8px rgba(0,0,0,.62)); }
.kr-plate-cost { width:90px; height:54px; margin-top:-15px; display:grid; place-items:center;
  background:var(--kr-cost); background-size:100% 100%; filter:drop-shadow(0 4px 6px rgba(0,0,0,.58)); }
.kr-plate-cost b { font:italic 29px/1 var(--kr-face); color:var(--kr-gold); transform:translateY(4px); }
.kr-plate:hover { transform:translate(-50%,-50%) translateY(-3px) scale(1.09);
  filter:brightness(1.13) drop-shadow(0 0 12px rgba(255,208,110,.5)); z-index:3; }
.kr-plate:active { transform:translate(-50%,-50%) scale(.92); transition-duration:60ms; }
.kr-plate.kr-cant { filter:saturate(.28) brightness(.62); }
.kr-plate.kr-cant .kr-plate-cost b { color:#C97466; }
.kr-plate-tick { position:absolute; right:-6px; top:-6px; width:34px; height:34px; display:none;
  place-items:center; border-radius:50%; background:#241D17; border:3px solid var(--kr-ink); }
.kr-plate:hover .kr-plate-tick, .kr-plate.kr-focus .kr-plate-tick { display:grid; }
.kr-plate.kr-cant .kr-plate-tick { display:none; }

/* ------------------------------------------------------------- tooltip card */
/* Bible 5.6 measures kr-15's card at ~680x435 with ~34 px titles and ~26 px
 * body. Round 1 shipped 379x231 and lost a blind sheet on exactly that. */
.kr-tip { position:absolute; width:640px; padding:24px 30px 26px; border-radius:16px;
  background:rgba(40,37,31,.94); box-shadow:0 12px 30px rgba(0,0,0,.66); pointer-events:none;
  animation:kr-tippop 180ms var(--kr-spring) backwards; }
@keyframes kr-tippop { from { transform:scale(.9); opacity:0; } }
.kr-tipkick { display:block; font:italic 19px/1 var(--kr-face); letter-spacing:.14em; color:#B7AD82; margin-bottom:9px; }
.kr-tip h3 { font:italic 38px/1.08 var(--kr-face); color:var(--kr-acid); letter-spacing:.05em; margin-bottom:14px; }
.kr-tip p { font:italic 26px/1.4 var(--kr-face); color:#E8E4C8; letter-spacing:.045em; margin-bottom:18px; }
.kr-tip .kr-tiprow { display:flex; gap:32px; align-items:center; flex-wrap:wrap;
  padding-top:18px; border-top:2px solid rgba(232,228,200,.16); }
.kr-statchip { display:flex; align-items:center; gap:8px; font:italic 24px/1 var(--kr-face); color:#F4F0DF; }

/* ------------------------------------------------------- bottom stat bar */
/* Bible 5.6: "the tooltip shows what you'd get, this shows what you have." */
.kr-statbar { position:absolute; left:50%; bottom:22px; transform:translateX(-50%);
  display:flex; align-items:center; gap:22px; height:70px; padding:0 30px 0 84px;
  border-radius:35px; background:rgba(30,26,16,.86); box-shadow:0 4px 12px rgba(0,0,0,.5);
  animation:kr-barpop 220ms var(--kr-spring) backwards; }
@keyframes kr-barpop { from { transform:translateX(-50%) translateY(34px); opacity:0; } }
.kr-statbar-badge { position:absolute; left:-6px; top:-5px; width:80px; height:80px; border-radius:50%;
  display:grid; place-items:center; background:radial-gradient(circle at 34% 28%,#332C22,#100D0A 74%);
  border:5px solid #B9BDBD; box-shadow:0 0 0 3px var(--kr-ink), 0 3px 8px rgba(0,0,0,.58); }
.kr-statbar-name { font:italic 26px/1 var(--kr-face); color:var(--kr-cream); letter-spacing:.06em;
  white-space:nowrap; }
.kr-statbar .kr-statchip { font-size:22px; }
.kr-statbar .kr-i { filter:drop-shadow(0 2px 2px rgba(0,0,0,.8)); }

/* ------------------------------------------------------------ icon sheet */
.kr-sheet { position:absolute; inset:0; padding:30px 40px; display:grid; align-content:start;
  grid-template-columns:repeat(8, 1fr); gap:14px 8px; background:rgba(14,12,9,.94); }
.kr-sheet-cell { display:flex; flex-direction:column; align-items:center; gap:4px; }
.kr-sheet .kr-plate { position:static; transform:none; animation:none; }
.kr-sheet .kr-plate:hover { transform:none; }
.kr-sheet-cell i { font:italic 14px/1.15 var(--kr-face); color:#E8E4C8; text-align:center;
  letter-spacing:.05em; max-width:150px; }

/* ------------------------------------------------------------ result card */
.kr-result { position:absolute; inset:0; display:grid; place-items:center; background:rgba(8,6,14,.7); }
/* Fixed 640x540 so the board SVG is drawn at its authored aspect — stretching
 * it turns the rounded corners into ellipses and the straps into ribbons. */
.kr-result-card { position:relative; width:640px; height:540px; padding:86px 62px 40px;
  display:flex; flex-direction:column; align-items:center; justify-content:flex-start;
  text-align:center; background-size:100% 100%;
  animation:kr-cardpop 300ms var(--kr-spring) backwards; }
@keyframes kr-cardpop { from { transform:scale(.8) translateY(30px); opacity:0; } }
.kr-result-card h1 { font:italic 62px/1 var(--kr-face); letter-spacing:.09em; color:#FFE55C; margin-bottom:14px; }
.kr-result-card.lose h1 { color:#FF8474; }
.kr-stars { display:flex; justify-content:center; gap:12px; margin-bottom:20px; }
.kr-stars span { display:block; animation:kr-star 420ms var(--kr-spring) backwards;
  animation-delay:calc(160ms + var(--i,0) * 110ms); }
@keyframes kr-star { from { transform:scale(.15) rotate(-140deg); opacity:0; } 70% { transform:scale(1.22) rotate(8deg); opacity:1; } }
.kr-stars .kr-i { filter:grayscale(1) brightness(.34) drop-shadow(0 2px 2px rgba(0,0,0,.6)); }
.kr-stars .on .kr-i { filter:drop-shadow(0 0 14px rgba(255,224,0,.9)); }
/* Bible 5.7: parchment with irregular torn/burnt edges, four steel thumb-tacks
 * and a #6C5334 drop shadow. */
.kr-parch { position:relative; align-self:stretch; padding:22px 52px 24px; margin-bottom:22px;
  filter:drop-shadow(3px 5px 0 #6C5334) drop-shadow(0 8px 12px rgba(0,0,0,.55)); }
.kr-parch-bg { position:absolute; inset:0;
  background:linear-gradient(168deg,#FFF6CE 0%,#FFEFB4 46%,#E3C983 100%);
  clip-path:polygon(1.5% 6%, 9% 1%, 19% 5%, 31% 0%, 43% 4%, 56% 0%, 68% 5%, 80% 1%, 91% 6%, 99% 2%,
    98% 16%, 100% 34%, 97.5% 52%, 100% 70%, 98% 88%, 99% 97%, 88% 93%, 76% 99%, 63% 94%,
    50% 100%, 37% 95%, 25% 99%, 13% 94%, 3% 98%, 1% 84%, 3.5% 66%, 0% 48%, 2.5% 30%, 1% 16%); }
.kr-parch-in { position:relative; }
.kr-parch .kr-tack { position:absolute; width:15px; height:15px; border-radius:50%;
  background:radial-gradient(circle at 34% 30%,#F4F7F6,#8E9599 58%,#4C5154);
  box-shadow:0 0 0 2.5px #16120F, 2px 3px 3px rgba(0,0,0,.5); }
.kr-parch .kr-tack.a { left:18px; top:14px; } .kr-parch .kr-tack.b { right:18px; top:14px; }
.kr-parch .kr-tack.c { left:18px; bottom:16px; } .kr-parch .kr-tack.d { right:18px; bottom:16px; }
.kr-parch-in > div { display:flex; justify-content:space-between; gap:40px;
  font:italic 22px/1.62 var(--kr-face); letter-spacing:.05em; color:#4A3418; }
.kr-parch em { font-style:italic; color:#6C5334; }
.kr-parch b { color:#2C1E0C; font-weight:400; }
.kr-btnrow { display:flex; gap:16px; align-items:center; }
.kr-big-btn { position:relative; display:flex; align-items:center; gap:10px;
  padding:14px 32px; border-radius:28px; cursor:pointer; font:italic 24px/1 var(--kr-face);
  letter-spacing:.08em; color:#FFF6DC;
  background:linear-gradient(180deg,#8FBE44 0%,#5C8A24 52%,#33501A 100%);
  box-shadow:inset 0 0 0 3px var(--kr-ink), 0 5px 0 rgba(0,0,0,.5);
  transition:transform .12s var(--kr-spring), filter .12s ease; }
/* Bible 5.7: buttons are wooden plaques; the secondary action is the muted one. */
.kr-big-btn.alt { font-size:20px; padding:12px 26px;
  background:linear-gradient(180deg,#8A6A3E 0%,#63482A 52%,#33240F 100%); color:#F0DDB4; }
.kr-big-btn:hover { transform:translateY(-3px); filter:brightness(1.14); }
.kr-big-btn:active { transform:translateY(3px); box-shadow:inset 0 0 0 3px var(--kr-ink), 0 2px 0 rgba(0,0,0,.5); }
.kr-big-btn .kr-i { filter:drop-shadow(0 2px 2px rgba(0,0,0,.6)); }
`;
  document.head.appendChild(s);
}
