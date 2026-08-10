/**
 * Shared GLSL snippets for the render lane.
 *
 * OWNER: rendering agent.
 *
 * Everything in here is deterministic (hash-based, never time-seeded) so the
 * screenshot harness gets byte-identical frames across runs.
 */

/** Cheap 3D value noise. ~8 hashes; fine for a per-fragment brush texture. */
export const NOISE3 = /* glsl */`
float krHash13( vec3 p ) {
  p = fract( p * 0.3183099 + vec3( 0.1, 0.2, 0.3 ) );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float krNoise3( vec3 x ) {
  vec3 i = floor( x ), f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = krHash13( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = krHash13( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = krHash13( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = krHash13( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = krHash13( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = krHash13( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = krHash13( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = krHash13( i + vec3( 1.0, 1.0, 1.0 ) );
  return mix(
    mix( mix( n000, n100, f.x ), mix( n010, n110, f.x ), f.y ),
    mix( mix( n001, n101, f.x ), mix( n011, n111, f.x ), f.y ), f.z );
}
`;

/** 2D value noise, used for the directional brush streaks. */
export const NOISE2 = /* glsl */`
float krHash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float krNoise2( vec2 x ) {
  vec2 i = floor( x ), f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( krHash12( i ), krHash12( i + vec2( 1.0, 0.0 ) ), f.x ),
              mix( krHash12( i + vec2( 0.0, 1.0 ) ), krHash12( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

export const LUMA = /* glsl */`const vec3 KR_LUMA = vec3( 0.2126, 0.7152, 0.0722 );`;

/**
 * §3.3 — the ink rule. An outline is a very dark, MORE saturated version of the
 * local surface colour. Never black; black lines are reserved for UI text.
 */
export const INK_OF = /* glsl */`
vec3 krInkOf( vec3 c, float value, float sat, float floorLift ) {
  float mx = max( max( c.r, c.g ), max( c.b, 1e-4 ) );
  vec3 hue = clamp( c / mx, 0.0, 1.0 );
  hue = pow( hue, vec3( sat ) );
  return hue * ( mx * value ) + floorLift;
}
`;
