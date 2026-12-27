// The 3D view as a 1-bit machine would draw it: every pixel is paper, ink or the orange spot ink, shaded by an
// ordered dither on the screen's own pixel grid, with outlines. Drawn at one pixel per point, so pixels are fat.
// Live parts have solid lines. Parts with no live pose have dotted lines. The target pose is a grey screen.
import * as T from "three";

export type Style = "live" | "faded" | "ghost";
const MODE = { live: 0, faded: 1, ghost: 2 } as const;

const BAYER = /* glsl */ `
float bayer(vec2 p) {
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  ivec2 q = ivec2(mod(p, 4.0));
  return (float(m[q.x + q.y * 4]) + 0.5) / 16.0;
}
const vec3 INK = vec3(0.067), PAPER = vec3(1.0), SPOT = vec3(1.0, 0.353, 0.122);
`;

const vertex = /* glsl */ `
varying vec3 vN; varying vec3 vV;
void main() {
  vN = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const fill = BAYER + /* glsl */ `
uniform int uMode; uniform float uTone, uSpot, uWake;
varying vec3 vN; varying vec3 vV;
void main() {
  float b = bayer(gl_FragCoord.xy);
  if (uMode == 2) { // where the leg is told to be
    if (b > 0.3) discard;
    gl_FragColor = vec4(INK, 1.0);
    return;
  }
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  // Only a curved side gets an inked rim. A flat face seen edge-on would turn solid black.
  float face = abs(dot(n, isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vV)));
  if (length(fwidth(n)) < 0.002) face = 1.0;
  float lit = max(dot(n, normalize(vec3(-0.35, 0.75, 0.55))), 0.0);
  bool dot4 = mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 3.0) < 1.0;
  // A part waking up dissolves from the faded drawing to the live one, a pixel at a time.
  bool faded = uMode == 1 || uWake < b;
  vec3 c;
  if (faded) c = (face < 0.3 && dot4) || (lit < 0.3 && b < 0.13) ? INK : PAPER;
  else if (face < 0.3) c = INK;
  else if (uSpot > 0.0) c = uSpot * (0.55 + 0.7 * lit) > b ? SPOT : INK;
  else c = uTone * (0.64 + 0.62 * lit) > b ? PAPER : INK;
  gl_FragColor = vec4(c, 1.0);
}`;

const stroke = BAYER + /* glsl */ `
uniform int uMode; uniform float uWake;
void main() {
  if (uMode == 2) discard;
  if ((uMode == 1 || uWake < bayer(gl_FragCoord.xy)) && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 3.0) >= 1.0) discard;
  gl_FragColor = vec4(INK, 1.0);
}`;

type Ink = T.ShaderMaterial & { uniforms: { uMode: { value: number }; uWake: { value: number }; uTone: { value: number }; uSpot: { value: number } } };

function material(color: number): Ink {
  // Plain sRGB numbers: this shader writes what it means, with no colour management in between.
  const r = (color >> 16) / 255, g = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
  const orange = r > 0.6 && g < 0.5 && b < 0.3;
  return new T.ShaderMaterial({
    vertexShader: vertex, fragmentShader: fill, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    uniforms: { uMode: { value: 0 }, uWake: { value: 1 }, uTone: { value: 0.21 * r + 0.72 * g + 0.07 * b }, uSpot: { value: orange ? (r > 0.9 ? 1 : 0.22) : 0 } },
  }) as Ink;
}

const inks = (o: T.Object3D) => ((o as T.Mesh).material as Ink | undefined)?.uniforms;
function each(root: T.Object3D, set: (u: Ink["uniforms"]) => void) {
  root.traverse((o) => { const u = inks(o); if (u?.uMode) set(u); });
}

/** Outline a part: its creases and rims. Curved sides get theirs from the fill shader. */
function outline(mesh: T.Mesh) {
  const lines = new T.LineSegments(new T.EdgesGeometry(mesh.geometry, 25),
    new T.ShaderMaterial({ vertexShader: vertex, fragmentShader: stroke, uniforms: { uMode: { value: 0 }, uWake: { value: 1 } } }));
  lines.raycast = () => {}; // only drawn: a line is "hit" from a metre away, so the hand would grab the wrong part
  mesh.add(lines);
}

/** The floor: a cross every 100 mm, a bigger one every 500. Past the robot a dither screen thickens up to the horizon, which is one
 *  inked line. The screen hangs on the window, not on the floor, so nothing crawls while the robot walks. */
function floor() {
  return new T.ShaderMaterial({
    side: T.DoubleSide, depthWrite: false, uniforms: { uOffset: { value: new T.Vector2() } },
    vertexShader: /* glsl */ `varying vec2 vP; varying vec3 vE;
void main() { vP = position.xy; vec4 e = modelViewMatrix * vec4(position, 1.0); vE = e.xyz; gl_Position = projectionMatrix * e; }`,
    fragmentShader: BAYER + /* glsl */ `
uniform vec2 uOffset;
varying vec2 vP; varying vec3 vE;
const float EDGE = 500.0; // m, as far as the floor goes
/** A cross on every line crossing of a grid: \`arm\` squares long, \`thick\` pixels to each side. */
bool cross_(vec2 g, float arm, float thick, float least) {
  vec2 w = fwidth(g), q = abs(fract(g + 0.5) - 0.5);
  return max(w.x, w.y) * least < 1.0 && min(q.x / w.x, q.y / w.y) < thick && max(q.x, q.y) < arm;
}
void main() {
  vec2 g = vP / 0.1 + uOffset, px = floor(gl_FragCoord.xy);
  float near = 2.7 / length(vE); // 1 at 2.7 m from the eye, 0 at the horizon, and the same step for every pixel down the window
  float b = (floor(bayer(px) * 16.0) * 4.0 + mod(floor(px.x / 4.0) * 2.0 + floor(px.y / 4.0) * 3.0, 4.0) + 0.5) / 64.0;
  bool on = cross_(g, 0.08, 0.5, 13.0) || cross_(g / 5.0, 0.06, 1.0, 26.0) || b < 0.24 * pow(max(0.0, 1.0 - near), 1.5) || near - 2.7 / EDGE < fwidth(near);
  gl_FragColor = vec4(on ? INK : PAPER, 1.0);
}`,
  });
}

/** A foot's shadow: a dot screen that thins as the foot lifts. Set `opacity` as on any material. */
function shadow(mesh: T.Mesh) {
  const m = new T.ShaderMaterial({
    depthWrite: false, uniforms: { uA: { value: 0 } },
    vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: BAYER + /* glsl */ `uniform float uA; void main() { if (bayer(gl_FragCoord.xy) > uA * 2.6) discard; gl_FragColor = vec4(INK, 1.0); }`,
  });
  mesh.onBeforeRender = () => { m.uniforms.uA.value = m.opacity; m.uniformsNeedUpdate = true; };
  mesh.material = m;
}

export const view3d = {
  /** Screen pixels per point. */
  ratio: 1,
  material,
  outline,
  floor,
  shadow,
  style(root: T.Object3D, style: Style) {
    each(root, (u) => { u.uMode.value = MODE[style]; u.uWake.value = 1; });
  },
  /** `k` 0 to 1, how much of a part that has just come alive is drawn as live. */
  wake(root: T.Object3D, k: number) {
    each(root, (u) => { u.uWake.value = k; });
  },
  /** Connected, but no pose yet: only the drum shows it. */
  powered(ring: T.Mesh) {
    const u = inks(ring)!;
    u.uMode.value = MODE.live;
    u.uSpot.value = 1;
  },
  /** Scroll the floor, in squares. */
  scroll(m: T.Material, x: number, y: number) {
    (m as T.ShaderMaterial).uniforms.uOffset.value.set(x % 5, y % 5);
  },
};
