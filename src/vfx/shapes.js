/**
 * The blob vocabulary, as signed-distance functions.
 *
 * Style bible §7: "Everything is blobby, cartoon and shape-driven. Zero
 * realistic smoke sims, zero soft-particle haze. Every effect is a small number
 * of LARGE, READABLE, HARD-EDGED blobs."
 *
 * That sentence rules out the industry-default gaussian-puff particle. A KR
 * particle is a *drawing*: it has a silhouette, a dark ink line on its shaded
 * side, and a lit crescent on its upper-left (§3.1 key light is top-left). So
 * every shape below is an SDF, antialiased with fwidth to exactly one pixel of
 * edge, and then inked and shaded in the same pass.
 *
 * Shapes are authored inside a unit square in UV [-0.5, 0.5]; the visible blob
 * is ~0.8 of the sprite so neighbouring sprites in a cluster can overlap
 * without their square footprints clipping each other.
 *
 * ROUND-2 NOTE ON INK. The first pass computed the ink band in UV, which meant
 * a 130 px explosion lobe got an 11 px rim and a 20 px debris chip got a
 * sub-pixel one — i.e. the small stuff read as uninked mush. The stroke is now
 * measured in SCREEN PIXELS (`uInkPx / gl_PointSize`), so every blob in the
 * frame carries the same ~2.6 px line that §3.3 specifies, and the ink colour
 * is `localColour * 0.12`, which lands on #3A2A1E for smoke and #5A2008 for
 * fire — dark, saturated, never black.
 */

export const SHAPE = {
  SOFT: 0,    // soft glow — the ONLY gaussian in the library; additive cores only
  BLOB: 1,    // fireball lobe: near-circle with 2 octaves of wobble
  PUFF: 2,    // smoke: rounder, lumpier, more lobes — "rolls rather than diffuses"
  SPARK: 3,   // short radiating streak (§7 "4-8 short radiating lines")
  STAR: 4,    // 4-point star flash (§7 "plus a white star flash")
  RING: 5,    // screen-space annulus
  CHIP: 6,    // angular debris chunk
  MOTE: 7,    // hard dot + faint halo
  FLAME: 8,   // teardrop tongue, rounded tip, pointing +Y (§7 "rounded, not wispy")
  DROP: 9,    // teardrop pointing -Y (poison drip)
  SHARD: 10,  // frost crystal diamond
  WISP: 11,   // soft vertical ellipse (souls)
  COIN: 12,   // disc with an inset ring — gold pickup
  BAR: 13,    // rounded capsule along local X, thick (magic bolt core, beams)
  CORE: 14,   // HARD disc with a ~1 px falloff — the disciplined additive core
  CRESC: 15,  // crescent: the #FFD23F fire lick on the shadow side of a puff
  ROUND: 16,  // plain circle, no wobble (status body tint, bubbles)
};

/** GLSL shared by the particle fragment shader. */
export const SHAPE_GLSL = /* glsl */`
float krSeg( vec2 p, vec2 a, vec2 b, float r ) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 );
  return length( pa - ba * h ) - r;
}

// Two-octave radial wobble. Deterministic in the sprite's own frame, so a
// rotating sprite carries its lumps with it — that reads as a solid object
// tumbling, which is exactly the KR smoke-roll behaviour.
float krLobe( float ang, float base, float a1, float f1, float a2, float f2, float ph ) {
  return base + a1 * sin( ang * f1 + ph ) + a2 * sin( ang * f2 - ph * 1.7 );
}

// Teardrop half-width profile. t = 0 at the fat end, 1 at the point.
float krTeardrop( float t ) {
  return sin( pow( 1.0 - t, 0.80 ) * 1.5707963 ) * mix( 0.34, 1.0, smoothstep( 0.0, 0.24, t ) );
}
`;
