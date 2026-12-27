// The change of look: the window is made of small discs, with the old look on one side of each and the new one on the other.
// A ripple runs out from the button. Every disc it reaches turns over, away from the button, swings too far and rocks until it
// lies still. The looks themselves stay where they are: a sheet is painted over them with a hole for each disc, so nothing is
// copied or scaled, and a disc that stands on its edge hides the seam between the two.
import type { Effect } from "./change";

const G = 16; // px from disc to disc
const RUN = 700; // ms the ripple takes to the farthest corner
const EARLY = 70, LATE = 540; // ms before the ripple when a disc comes loose, and after it when it lies still again
const ALL = EARLY + RUN + LATE;
const DAMP = 135, SWING = (2 * Math.PI) / 310; // a disc is a weight on a spring: more DAMP makes more rings, a smaller SWING slower ones
const INK = [0.067, 0.067, 0.067], ORANGE = [1, 0.353, 0.122];

/** How far a disc has turned `ms` after the ripple came by: 0 is the old look, 1 the new one. */
const turned = (ms: number) => 1 - Math.exp(-ms / DAMP) * (Math.cos(SWING * ms) + Math.sin(SWING * ms) / (DAMP * SWING));
/** When it stands on its edge. */
const EDGE = (() => { let ms = 0; while (turned(ms) < 0.5) ms += 0.1; return ms; })();

const SHADER = `#version 300 es
precision highp float;
#define G ${G.toFixed(1)}
#define EARLY ${EARLY.toFixed(1)}
#define LATE ${LATE.toFixed(1)}
#define DAMP ${DAMP.toFixed(1)}
#define SWING ${SWING.toFixed(6)}
uniform vec2 from; uniform vec3 wave, rim; uniform float tall, ratio, speed, now;
out vec4 o;
float turned(float t) { float s = max(t, 0.0); return 1.0 - exp(-s / DAMP) * (cos(SWING * s) + sin(SWING * s) / (DAMP * SWING)); }
float loose(float t) { return smoothstep(-EARLY, 0.0, t) * (1.0 - smoothstep(LATE - 150.0, LATE, t)); }
// about how much of a pixel at q an ellipse covers
float cover(vec2 q, vec2 a) { vec2 u = q / a; float l = length(u); return l < 1e-4 ? 1.0 : clamp(0.5 - (l - 1.0) * l / length(u / a) * ratio, 0.0, 1.0); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, tall * ratio - gl_FragCoord.y) / ratio;
  o = vec4(0.0);
  vec2 cell = floor((p - from) / G + 0.5), q = p - from - cell * G;
  float d = length(cell), t = now - d * G / speed;
  if (t < -EARLY || t > LATE) return;
  float angle = 3.141593 * turned(t), free = loose(t), level = mix(1.0, abs(cos(angle)), free), tilt = sin(angle) * (cos(angle) < 0.0 ? -1.0 : 1.0) * free; // of the side that shows
  vec2 way = d > 0.0 ? cell / d : vec2(0.0, -1.0), l = vec2(dot(q, vec2(-way.y, way.x)), dot(q, way)); // across and along the ripple's way
  vec2 a = vec2(1.0, max(level, 0.01)) * mix(0.73, 0.45, free) * G; // it fills its place until it comes loose
  float side = 1.5 * tilt; // half of what shows of its edge, px
  float disc = cover(l - vec2(0.0, clamp(l.y, -abs(side), abs(side))), a), face = cover(l - vec2(0.0, side), a) * smoothstep(0.0, 0.06, level);
  float light = level + tilt * dot(way, vec2(-0.45, -0.75)) - 1.0, dark = clamp(-0.75 * light, 0.0, 0.8), glint = clamp(0.8 * light, 0.0, 0.8); // it comes from the top left
  float here = now - length(p - from) / speed;
  vec3 sheet = mix(vec3(0.83, 0.83, 0.82), wave, smoothstep(0.15, 0.95, abs(sin(3.141593 * turned(here)))) * loose(here));
  o = vec4(sheet * (1.0 - disc) + rim * max(disc - face, 0.0) + face * glint, 1.0 - face + face * max(dark, glint));
}`;

export const flip: Effect = {
  ms: ALL,
  start({ w, h, x, y, retro, old, lay }) {
    const sheet = document.createElement("canvas"), gl = sheet.getContext("webgl2", { antialias: false })!, ratio = Math.min(2, devicePixelRatio), program = gl.createProgram()!;
    const speed = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) / RUN;
    Object.assign(sheet, { width: w * ratio, height: h * ratio, className: "look-pen" });
    for (const [type, text] of [[gl.VERTEX_SHADER, "#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, SHADER]] as const) {
      const part = gl.createShader(type)!;
      gl.shaderSource(part, text);
      gl.compileShader(part);
      gl.attachShader(program, part);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "no discs");
    gl.useProgram(program);
    gl.viewport(0, 0, sheet.width, sheet.height);
    const at = (name: string) => gl.getUniformLocation(program, name), now = at("now");
    gl.uniform2f(at("from"), x, y);
    gl.uniform3fv(at("wave"), retro ? INK : ORANGE);
    gl.uniform3fv(at("rim"), retro ? ORANGE : INK);
    gl.uniform1f(at("tall"), h);
    gl.uniform1f(at("ratio"), ratio);
    gl.uniform1f(at("speed"), speed);
    lay(sheet, 42);
    return {
      frame(t) {
        const ms = t * ALL - EARLY, far = (ms - EDGE) * speed; // discs nearer than this show the new look
        let d = "";
        for (let j = Math.floor(-y / G); (j - 0.5) * G < h - y; j++) {
          const top = Math.max(0, y + (j - 0.5) * G), low = Math.min(h, y + (j + 0.5) * G), n = far > Math.abs(j * G) ? Math.ceil(Math.sqrt(far * far - j * j * G * G) / G) : 0; // columns 0 to n - 1 are over
          if (low <= top) continue;
          if (!n) { d += `M0 ${top}H${w}V${low}H0Z`; continue; }
          const left = x - (n - 0.5) * G, right = x + (n - 0.5) * G;
          if (left > 0) d += `M0 ${top}H${left}V${low}H0Z`;
          if (right < w) d += `M${right} ${top}H${w}V${low}H${right}Z`;
        }
        old.style.clipPath = d ? `path("${d}")` : "inset(100%)";
        gl.uniform1f(now, ms);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      end() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    };
  },
};
