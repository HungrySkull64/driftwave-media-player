'use strict';
/*
 * The worlds of the Trip visual (tripVis in visualizers.js), in GLSL: these run
 * on the graphics card, once for every point of the picture.
 *
 * TRIP_HEAD (shared tools) + one world + TRIP_MAIN (the mirrors) make a program.
 * A world is a function world(q, px) that gives the colour at q, the folded point
 * measured from the middle of the mirrors (about -1 to 1); px is one pixel, in
 * screen heights. To add one, add it to TRIP_WORLDS: it joins the rotation.
 *
 * Ground rules: colours go through even(), so they can race along with flow
 * without the brightness jumping. Inside a world, the sound only sets sizes,
 * widths and speeds, always eased. The beat is shared by all worlds: each kick
 * and snare sends a wave of new colour through the pattern (flow, worked out in
 * TRIP_MAIN), with a glowing front that is never white and never comes more than
 * about twice a second.
 */
const TRIP_VERT = `#version 300 es
in vec2 at;
void main() { gl_Position = vec4(at, 0., 1.); }`;

const TRIP_HEAD = `#version 300 es
precision highp float;
uniform vec2 uRes, uDrift, uFold;     // uFold: the two extra mirrors around a sun, 0 (away) to 1
uniform float uMix;                   // how far this world has seeped in over the last one, 0 to 1
uniform float uBand[8];               // how much is going on in each part of the sound, bass to treble
uniform float uTurn, uSize, uAngle, uCell, uTilt, uEdge, uLean, uSun, uGlass, uScroll, uTime, uFlow, uNeon, uDots, uVivid, uShimmer, uWild;
uniform vec4 uWave[6];                // colour waves: how far it got, how much it moves the colours, its glow, and 1 if it comes from the far corner
uniform vec3 uWarm[8], uCool[8], uHaze[8], uAcid[8];
uniform sampler2D uRandom;             // each dot holds itself and its right, upper and upper right neighbours
out vec4 color;
float flow;                            // how far along the colours are, here
vec2 point, middle, corner;           // the folded point, the middle of the mirrors, and from there to their far corner

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec2 hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  vec4 r = texelFetch(uRandom, ivec2(i) & 255, 0);
  return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
}
vec3 along(vec3 list[8], float f) {
  f = fract(f) * 8.;
  int i = int(f);
  return mix(list[i & 7], list[(i + 1) & 7], fract(f));
}
float cloud(vec2 p) {
  float v = 0., k = .5;
  for (int i = 0; i < 4; i++) { v += k * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; k *= .5; }
  return v / .94;
}
// the same colour at a set brightness, so racing colours never flicker
vec3 even(vec3 c, float light) {
  c *= light / max(.04, dot(c, vec3(.3, .59, .11)));
  return min(c, vec3(1));
}
// turn the colour round the colour wheel, at the same brightness
vec3 turned(vec3 c, float a) {
  float y = dot(c, vec3(.299, .587, .114)), i = dot(c, vec3(.596, -.274, -.322)), q = dot(c, vec3(.211, -.523, .312));
  vec2 k = rot(a) * vec2(i, q);
  return max(vec3(0), y + mat2x3(.956, -.272, -1.106, .621, -.647, 1.703) * k);
}
// mirror whatever lies beyond the line n.p = d back to this side of it
vec2 mirror(vec2 p, vec2 n, float d) { return p - 2. * max(0., dot(p, n) - d) * n; }

// stained glass: the cell this point is in, and how far it is from the lead
vec3 glass(vec2 p, float px) {
  vec2 i = floor(p), f = fract(p), best = vec2(0), cell = vec2(0);
  float d = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), r = o + .15 + .7 * hash(i + o) - f;
    if (dot(r, r) < d) { d = dot(r, r); best = r; cell = i + o; }
  }
  float lead = 9.;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 o = vec2(x, y), r = o + .15 + .7 * hash(i + o) - f, e = r - best;
    if (dot(e, e) > 1e-4) lead = min(lead, dot(.5 * (r + best), normalize(e)));
  }
  vec3 c = along(uWarm, hash(cell + 7.).y + flow * .6);
  c *= .72 + .28 * smoothstep(.0, .4, lead);
  c *= .66 + .34 * smoothstep(.12, .5, noise(p * .17 + 40.)); // darker stretches slide by
  return mix(vec3(.07, .03, .02), c, smoothstep(.045, .045 + max(px, .05), lead));
}`;

const TRIP_MAIN = `
void main() {
  float px = 1. / uRes.y;
  vec2 p = rot(uTurn) * (gl_FragCoord.xy - .5 * uRes) * px;

  // The mirrors: a right-angled triangle with a sun at its sharp corner (0, 0).
  // The screen's middle is the middle of the triangle.
  float up = uSize * tan(uAngle), in_ = .5 * (uSize + up - uSize / cos(uAngle));
  vec2 mid = vec2(uSize - in_, in_), slope = vec2(-sin(uAngle), cos(uAngle));
  p += mid;
  for (int i = 0; i < 16; i++) {
    vec2 was = p;
    p.y = abs(p.y);
    p = mirror(p, slope, 0.);
    p = mirror(p, vec2(1, 0), uSize);
    if (p == was) break;
  }
  float h = uAngle * .5;
  p = mirror(p, vec2(-sin(h), cos(h)), uSize * (1. - uFold.x));
  h *= .5;
  p = mirror(p, vec2(-sin(h), cos(h)), uSize * (1. - uFold.y));

  point = p; middle = mid; corner = vec2(uSize, up) - mid;
  vec2 q = (p - mid) / uSize;
  // a new world seeps in through the old one in patches that follow the mirrors
  float seep = uMix >= 1. ? 1. : smoothstep(0., 1., uMix * 2. - smoothstep(.2, .8, cloud(q * 2.2 + 11.)));
  if (seep <= 0.) discard;

  // the beat: colour waves running out from the suns (kicks) and in from the corners (snares)
  float near = length(p) / uSize, far = length(p - vec2(uSize, up)) / uSize, glow = 0.;
  flow = uFlow + uShimmer * .07 * sin(near * 38. - uTime * 5.);
  for (int i = 0; i < 6; i++) {
    float behind = uWave[i].x - (uWave[i].w > .5 ? far : near);
    flow += uWave[i].y * smoothstep(0., .5, behind);
    glow += uWave[i].z * smoothstep(0., .35, behind) * smoothstep(1.2, .35, behind);
  }
  // the fuller the music, the more colours at once; and the front of a wave shines in another one
  vec3 c = turned(world(q, px), uWild * .75 * sin(near * 4.5 + far * 2. - uTime * .35) + 1.2 * glow);
  float light = dot(c, vec3(.3, .59, .11)), top = max(c.r, max(c.g, c.b)), low = min(c.r, min(c.g, c.b));
  float rich = (top - low) / max(top, .02);         // only what has a colour lights up, so nothing goes white
  c = max(vec3(0), mix(vec3(light), c, uVivid + .35 * glow)) * (1. + glow * rich);
  top = max(c.r, max(c.g, c.b));
  c *= min(1., (.8 + .2 * (1. - exp(-max(0., top - .8) * 5.))) / max(top, .8));  // too bright: dim it, keep the colour
  color = vec4(c, seep);
}`;

const TRIP_WORLDS = {
  // thin lines with neon drifting through them, and glass suns
  grid: `
vec3 world(vec2 q, float px) {
  vec2 p = point, mid = middle, far = corner;
  q *= uSize;
  vec2 u = rot(uTilt) * q / uCell + uDrift;
  vec2 d = abs(fract(u) - .5) * uCell * uRes.y;     // pixels from the lines
  float w = max(.55, uCell * uRes.y * .035);
  vec2 on = 1. - smoothstep(vec2(w - .5), vec2(w + .9), d);
  float line = max(on.x, on.y);
  float patch_ = noise(u * .19 + vec2(uTime * .11, -uTime * .07));
  float lit = smoothstep(.62 - uNeon * .5, .86 - uNeon * .45, patch_);
  vec3 neon = along(uCool, noise(u * .13 - uTime * .05) * 2.4 - flow);
  vec3 c = line * mix(vec3(.27, .27, .28), neon, lit * .92);
  // dots where lines cross
  float dot_ = 1. - smoothstep(w, w + 1.6, length(d) - uDots * uCell * uRes.y * .16);
  c = mix(c, mix(neon, vec3(.85), .25), dot_ * uDots * smoothstep(.35, .7, patch_) * .85);

  // the glass: beyond a straight edge on the sun's side, and in the far corner
  vec2 to = rot(uLean) * -normalize(mid);
  float in1 = dot(q, to) - uEdge;
  float in2 = dot(q, rot(uLean) * normalize(far)) - length(far) * cos(uLean) + uSun;
  float in_g = max(in1, in2);
  c += uWarm[1] * .16 * exp(min(in_g, 0.) * 16.);
  float m = smoothstep(-.5, .8, in_g * uRes.y);
  if (m > 0.) c = mix(c, glass(p / uGlass + vec2(0, uScroll), 1.5 * px / uGlass), m);
  return c;
}`,

  // billowing smoke in many colours
  clouds: `
vec3 world(vec2 q, float px) {
  vec2 v = q * 2.6 + uDrift * .05 + 20.;
  vec2 w = vec2(cloud(v + uTime * .03), cloud(v + vec2(5.2, 1.3) - uTime * .024));
  float n = cloud(v * 1.5 + 2.4 * w);
  vec3 c = along(uHaze, w.x * 1.5 + w.y * .8 + flow * .4);
  c = mix(c, along(uHaze, n * 1.4 + .35 - flow * .4), smoothstep(.45, .7, w.y));
  float light = .12 + .5 * smoothstep(.22, .66, n);
  light += .16 * smoothstep(.02, .0, abs(n - .56)) + .12 * smoothstep(.6, .8, cloud(v * 4. + 6. * w));
  c = even(c, light);
  return mix(vec3(light), c, .85);
}`,

  // a dark room: walls of stained glass, lamps, and a ceiling of fine lines
  room: `
vec3 world(vec2 q, float px) {
  vec2 v = q * 2.2 + uDrift * .035 + 60.;
  float b = noise(v * 1.5) * .7 + noise(v * 3.1 + 9.) * .3;
  float wall = smoothstep(.47, .5, b) * (1. - smoothstep(.66, .69, b));
  float glow = 0., core = 0.;
  vec2 i = floor(v * 1.7), f = fract(v * 1.7);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), h = hash(i + o + 3.);
    float d = length(o + .2 + .6 * h - f);
    float on = step(.35, fract(h.x * 7.3));
    glow += on * exp(-d * d * 14.);
    core += on * smoothstep(.1, .03, d);
  }
  vec3 lamp = mix(vec3(1., .72, .36), along(uWarm, flow * .6), .3);
  vec3 dim = even(along(uWarm, b * 1.5 - flow * .6), .05 + .05 * noise(v * 6.));
  float n = b * 34., l = abs(fract(n) - .5), wide = max(fwidth(n), .001);
  dim += .2 * (1. - smoothstep(wide * .4, wide * 1.3, l)) * smoothstep(.45, .36, b) * smoothstep(.8, .3, wide);
  vec3 c = dim;
  if (wall > 0.) {
    float size = .15;
    c = mix(c, glass(v / size + vec2(0, uScroll * .4), 3.3 * px / uSize / size) * (.5 + .7 * min(glow, 1.)), wall);
  }
  c += lamp * (glow * .2 + min(core, 1.) * .55);
  return min(c, vec3(1));
}`,

  // carved stone tiles, some there and some not, over a dark haze
  stone: `
vec3 world(vec2 q, float px) {
  vec2 v = q + 30.;
  float n = cloud(v * 3.4 + 7.), deep = cloud(v * 5. + 2. * n - uTime * .03);
  vec3 tint = along(uHaze, n * 1.2 - flow * .5);
  vec3 c = even(mix(tint, vec3(.25, .5, .5), .35), .025 + .17 * smoothstep(.35, .75, deep));
  vec2 u = rot(.35 + uTilt) * q / .17 + uDrift * .08 + 30., i = floor(u);
  float here = smoothstep(.42, .56, noise(i * .43 + uTime * .035));
  vec2 f = abs(fract(u) - .5);
  float e = .43 * here - max(f.x, f.y), p1 = 1.5 * px / uSize / .17;   // in from the tile's edge
  c += even(mix(tint, vec3(.9, .85, .7), .4), .22) * exp(-max(0., -e) * 16.) * here;
  float grain = .82 + .3 * cloud(u * 5.);
  vec3 rock = mix(vec3(.47, .44, .37), even(tint, .43), .3) * grain;
  rock *= 1. - .55 * smoothstep(.05 + p1, .05, abs(e - .1) + .025);    // carved line
  rock = mix(rock, vec3(.86, .82, .7), smoothstep(.03 + p1, .015, e) * .75); // lit rim
  rock *= .75 + .25 * smoothstep(.0, .3, e);
  return mix(c, rock, smoothstep(0., p1, e) * step(.02, here));
}`,

  // oil and ink folding into each other, in bands
  ink: `
vec3 world(vec2 q, float px) {
  vec2 v = q * 1.7 + uDrift * .02 + 20.;
  vec2 w = vec2(cloud(v + uTime * .035), cloud(v + vec2(7.7, 2.9) - uTime * .03));
  vec2 z = vec2(cloud(v + 3. * w + uTime * .02), cloud(v + 3. * w + 4.4));
  float n = cloud(v + 3.2 * z) * 9. + z.x * 4., f = fract(n), wide = max(fwidth(n), .001);
  vec3 c = along(uAcid, floor(n) * .13 + w.x * .9 - flow);
  c = even(c, .2 + .26 * f + .1 * uBand[2]);
  c += .22 * smoothstep(.12, .0, abs(f - .8)) * smoothstep(.5, .1, wide);          // wet shine
  return c * mix(1., smoothstep(0., .1 + wide, min(f, 1. - f)), .8);
}`,

  // a wall of eyes that look around; the pupils open with the bass
  eyes: `
vec3 world(vec2 q, float px) {
  vec2 v = rot(.25 + uTilt) * q / .34 + uDrift * .06 + 30.;
  v.x += .5 * mod(floor(v.y), 2.);
  vec2 i = floor(v), f = fract(v) - .5, h = hash(i + 2.);
  float e = px / uSize / .34 * 1.5;
  float open = .43 * (1. - .93 * smoothstep(.96, 1., sin(uTime * (.3 + .2 * h.x) + h.y * 40.)));  // a slow blink
  float lid = abs(f.y) - open * (1. - f.x * f.x / .23);
  // rings of colour around each eye
  float n = lid * 9. - uTime * .25, fr = abs(fract(n) - .5);
  vec3 c = even(along(uAcid, floor(n) * .11 + flow + h.x * .3), .24) * smoothstep(.5, .4, fr);
  vec2 look = .1 * vec2(sin(uTime * .37 + h.x * 9.), .6 * cos(uTime * .29 + h.y * 9.));
  vec2 g = f - look;
  float r = length(g), a = atan(g.y, g.x), wide = .235;
  vec3 ball = even(along(uHaze, h.y + flow * .3), .6) * .5 + .28;
  ball *= .55 + .45 * smoothstep(0., -.2, lid);
  float fibre = noise(vec2(a * 7. / 3.14159 * 2. + 40., r * 9. - uTime * .2));
  vec3 iris = even(along(uAcid, h.x + r * 2.2 - flow + .5), .22 + .3 * fibre) * smoothstep(wide, wide - .05, r);
  ball = mix(ball, iris, smoothstep(wide + e, wide - e, r));
  float pupil = .06 + .08 * uBand[0];
  ball *= smoothstep(pupil - e, pupil + e + .012, r);
  ball += .8 * smoothstep(.034 + e, .03 - e, length(g - vec2(-.07, .08)));
  return mix(c, ball, smoothstep(e, -e, lid)) * smoothstep(0., .03, abs(lid));
}`,

  // overlapping peacock scales
  scales: `
vec3 world(vec2 q, float px) {
  vec2 v = rot(uTilt * .6) * q / .36 + uDrift * vec2(.012, .07) + 40.;
  float row = floor(v.y * 2.) - 1.;
  vec3 c = vec3(0);
  for (int k = 0; k < 4; k++, row++) {      // the lowest scale that covers this point is in front
    float o = .5 * mod(row, 2.);
    vec2 m = vec2(floor(v.x - o + .5) + o, row * .5), g = v - m;
    float d = length(g);
    if (d > .57) continue;
    float h = hash(vec2(m.x * 2., row)).x, a = atan(g.x, g.y);
    float swell = 1. + .5 * uBand[int(h * 7.9)], x = d / swell;
    vec3 rim = even(along(uCool, d * 1.1 + a * .06 - flow + h * .12), .42) * (.7 + .3 * sin(a * 40.) * smoothstep(.15, .4, d));
    c = rim * smoothstep(.58, .5, d) * (.6 + .8 * smoothstep(.57, .1, d));
    vec2 eye = g - vec2(0, .1);
    x = length(eye * vec2(1.15, 1.)) / swell;
    c = mix(c, even(along(uAcid, .1 + flow), .42), smoothstep(.25, .235, x));
    c = mix(c, even(along(uAcid, .45 + flow), .3), smoothstep(.19, .175, x));
    c = mix(c, vec3(.02, .02, .09), smoothstep(.11, .095, length((eye + vec2(0, .02)) * vec2(1., 1.3)) / swell));
    break;
  }
  return c;
}`,

  // a maze of glowing tubes, two deep
  tubes: `
vec3 pipe(vec2 v, float fat, float shift, float light) {
  vec2 i = floor(v), f = fract(v) - .5;
  if (hash(i).x > .5) f.x = -f.x;
  float d = min(abs(length(f - .5) - .5), abs(length(f + .5) - .5)) / fat;
  float round_ = sqrt(max(0., 1. - d * d));
  float n = noise(v * .45 + 9.) * 2.2 + noise(v * .17) * 2.;
  vec3 c = even(along(uAcid, n - flow * 1.2 + shift), light * (.25 + .75 * round_));
  c += .4 * light * smoothstep(.8, 1., round_);
  vec3 glow = even(along(uAcid, n - flow * 1.2 + shift), light) * .3 * exp(-max(0., d - 1.) * 2.2);
  return mix(glow, c, smoothstep(1.03, .93, d));
}
vec3 world(vec2 q, float px) {
  vec2 v = rot(.4 + uTilt) * q;
  vec3 back = pipe(v / .11 + uDrift * .03 + 70., .15, .5, .16);
  vec3 front = pipe(v / .24 - uDrift * .018 + 30., .14 + .03 * uBand[1], 0., .3);
  float over = smoothstep(.1, .3, dot(front, vec3(.4)));
  return mix(back, front, over) + front * (1. - over);
}`,

  // cut gems, turning in the light
  gems: `
vec3 world(vec2 q, float px) {
  vec2 v = q / .24 + uDrift * .035 + 50., i = floor(v), f = fract(v), best = vec2(0), cell = vec2(0);
  float d = 9., d2 = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), r = o + .15 + .7 * hash(i + o) - f;
    float l = dot(r, r);
    if (l < d) { d2 = d; d = l; best = r; cell = i + o; } else if (l < d2) d2 = l;
  }
  float edge = sqrt(d2) - sqrt(d), h = hash(cell + 5.).x, e = px / uSize / .24;
  float sides = 5. + floor(h * 4.), a = (atan(best.y, best.x) / 6.28318 + h + uTime * .012) * sides;
  float k = floor(a), side = abs(fract(a) - .5);
  float table = smoothstep(.2 - e, .2 + e, length(best) * cos(side * 6.28318 / sides));     // the flat top
  float facet = mix(.5, .5 + .5 * sin(k * 2.4 + h * 20. + uTime * .5), table);
  float ring = step(.42, length(best)) * table;
  vec3 c = along(uAcid, h + facet * .35 + ring * .15 + best.x * .3 - flow * .7);
  c = even(c, .1 + .4 * facet * (.7 + .3 * ring) + .08 * uBand[4]);
  c += .25 * smoothstep(.035, .0, .5 - side) * table + .3 * smoothstep(.02, .0, abs(length(best) * cos(side * 6.28318 / sides) - .2));
  return c * smoothstep(.0, .06, edge);
}`,

  // lightning that hangs in the dark and creeps
  veins: `
vec3 world(vec2 q, float px) {
  vec2 v = q * 2.1 + uDrift * .012 + 80.;
  vec2 w = vec2(cloud(v * 1.3 + uTime * .025), cloud(v * 1.3 + 9.1 - uTime * .02)) - .5;
  float a = abs(noise(v * 1.4 + 2.6 * w) - .5), b = abs(noise(v * 2.9 + 3.4 * w + 5.) - .5), c3 = abs(noise(v * 6. + 4. * w + 15.) - .5);
  float fat = .014 + .008 * uNeon;
  vec3 one = even(along(uCool, w.x * 2. - flow), .3), two = even(along(uAcid, w.y * 2. + flow + .3), .26);
  vec3 c = even(along(uHaze, w.x + w.y - flow * .4), .05 + .16 * smoothstep(-.1, .35, w.x + w.y));
  c += one * (.9 * smoothstep(fat + .012, fat, a) + .4 * exp(-a * 16.));
  c += two * (.8 * smoothstep(fat * .8 + .014, fat * .8, b) + .35 * exp(-b * 18.));
  c += two * .5 * smoothstep(.035, .01, c3) * smoothstep(.2, .05, min(a, b));
  return min(c + .35 * one * smoothstep(fat, .0, a), vec3(1));
}`,

  // spinning candy swirls
  candy: `
vec3 world(vec2 q, float px) {
  vec2 v = rot(uTilt) * q / .4 + uDrift * .04 + 30.;
  v.x += .5 * mod(floor(v.y), 2.);
  vec2 i = floor(v), f = fract(v) - .5, h = hash(i + 8.);
  float r = length(f), way = h.x > .5 ? 1. : -1., R = .4 + .07 * uBand[int(h.y * 7.9)], e = px / uSize / .4;
  float n = way * atan(f.y, f.x) / 6.28318 * 6. + log(max(r, .01)) * 2.2 - uTime * .4, k = mod(floor(n), 6.);
  float s = abs(fract(n) - .5), soft = min(.5, e / max(r, .01) * 1.6);
  vec3 c = even(along(uAcid, k / 6. + h.y * .5 + flow), mod(k, 2.) < .5 ? .5 : .3);
  c *= mix(1., smoothstep(.5, .42 - soft, s), .75);
  c *= .55 + .6 * sqrt(max(0., 1. - r * r / R / R));
  c += .3 * smoothstep(.09, .0, length(f - vec2(-.14, .17)));
  // little sweets in the gaps, on a dotted ground
  vec2 g = fract(v * 5.) - .5;
  float dd = length(g);
  vec3 ground = even(along(uHaze, noise(v * .6) * 2. - flow), .1 + .2 * smoothstep(.3 + e * 5., .3 - e * 5., dd));
  return mix(ground * smoothstep(R, R + .06, r), c, smoothstep(R + e, R - e, r));
}`,

  // soap bubbles, near and far
  bubbles: `
vec3 world(vec2 q, float px) {
  vec3 c = even(along(uHaze, cloud(q * 2. + 5. + uTime * .02) * 1.6 - flow * .5), .17);
  float size = .2;
  for (int k = 0; k < 3; k++, size *= 1.55) {
    vec2 v = q / size + uDrift * vec2(.03, .11) / float(k + 1) + 31. * float(k + 1), i = floor(v), f = fract(v);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y), h = hash(i + o), g = f - o - .5 - .26 * sin(uTime * .3 + h * 6.28);
      float R = (.2 + .22 * h.x) * (1. + .35 * uBand[int(h.y * 7.9)]), d = length(g) / R, e = px / uSize / size / R;
      if (d > 1.05) continue;
      float film = noise(g / R * 1.6 + h * 40. + uTime * .15);
      vec3 skin = even(along(uAcid, d * d * .9 + film * .9 + h.x - flow), .4);
      float in_ = smoothstep(1. + e, 1. - e, d);
      c = mix(c, skin, in_ * (.24 + .7 * pow(min(d, 1.), 4.)));
      c += in_ * skin * (1.1 * smoothstep(.16, .06, length(g / R - vec2(-.38, .42))) + .5 * smoothstep(.09, .03, length(g / R - vec2(.42, -.45))));
    }
  }
  return min(c, vec3(1));
}`,

  // flowers opening and closing with the sound
  flowers: `
vec4 bloom(vec2 g, vec2 h, float R, float e) {
  float r = length(g), n = 5. + floor(h.x * 4.), a = atan(g.y, g.x) + h.y * 6.28 + uTime * .12 * (h.x > .5 ? 1. : -1.);
  float leaf = abs(sin(a * n * .5)), edge = R * (.5 + .5 * sqrt(leaf)), d = r / edge;
  vec3 c = even(along(uAcid, d * .55 + h.x - flow), .2 + .3 * d) * (.55 + .45 * smoothstep(0., .5, leaf));
  c *= .8 + .2 * sin(d * 26. - uTime);
  c = mix(c, even(along(uWarm, h.y + flow * .6), .55) * (.7 + .3 * sin(a * n * 3.) * sin(r / R * 40.)), smoothstep(.24 * R + e, .24 * R - e, r));
  return vec4(c * smoothstep(1., .9, d), smoothstep(1. + e / R, 1. - e / R, d));
}
vec3 world(vec2 q, float px) {
  vec3 c = even(along(uHaze, cloud(q * 3. + 5.) * 1.5 - flow * .4), .06 + .1 * cloud(q * 7. + 3.));
  float size = .27;
  for (int k = 0; k < 2; k++, size *= 1.9) {
    vec2 v = rot(float(k) + uTilt) * q / size + uDrift * .05 / float(k + 1) + 23. * float(k + 1), i = floor(v), f = fract(v);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y), h = hash(i + o + 4.);
      if (k == 1 && h.x + h.y > 1.1) continue;
      vec4 b = bloom(f - o - .25 - .5 * h, h, .42 + .22 * uBand[int(h.y * 7.9)], 1.5 * px / uSize / size);
      c = mix(c, b.rgb, b.a);
    }
  }
  return c;
}`,

  // the sound itself: rows of hills, one for each part of the music
  waves: `
vec3 world(vec2 q, float px) {
  vec2 v = q / vec2(.2, .062) + uDrift * vec2(.0, .2) + 64.;
  float row = floor(v.y) - 5., e = px / uSize / .062;
  vec3 c = vec3(0);
  for (int k = 0; k < 7; k++, row++) {      // the lowest row that covers this point is in front
    float n = noise(vec2(v.x * 1.1 + uTime * .15, row * 7.3)), m = noise(vec2(v.x * 3.7 - uTime * .2, row * 3.1));
    float top = row + n * n * (.7 + .5 * m) * (1. + 9. * uBand[int(row) & 7]);
    if (v.y > top) continue;
    float d = top - v.y;
    vec3 hue = along(uAcid, row * .06 + v.x * .05 - flow);
    c = even(hue, .04 + .2 * exp(-d * .9));
    c = mix(c, even(hue, .62), smoothstep(.22 + e, .22 - e, d));
    break;
  }
  return c;
}`,
};
