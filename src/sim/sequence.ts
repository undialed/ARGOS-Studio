// Programs: Python that lists moves (mujoco/argos.py), played by Sim here and by mujoco/argos_mujoco.py in
// desktop MuJoCo. The two must play the same list the same way; mujoco/parity.test.ts holds them together.
import { checkPath } from "../gait/check";
import { clonePath, GaitPath, timing } from "../gait/path";
import { reach, STAND } from "../robot/kinematics";
import { LEGS, STEP } from "./model";
import type { Sim } from "./sim";

type XYZ = [number, number, number]; // app frame, m
type Shape = { step?: number; stance?: number; length?: number; lift?: number };
/** A move as argos.py lists it. */
export type Raw = { line: number; name: string; time: number; shape?: Shape; turn?: number; order?: number[]; body?: XYZ; feet?: XYZ[]; by?: XYZ; track?: XYZ[][] };
type Base = { line: number; name: string; time: number };
export type Move = Base & (
  | { kind: "gait"; path: GaitPath; order: number[]; turn: number }
  | { kind: "stand" }
  | { kind: "body"; body: XYZ } // where the feet go, relative to the hips
  | { kind: "feet"; feet: XYZ[] }
  | { kind: "thrust"; by: XYZ }
  | { kind: "follow"; track: XYZ[][] } // every 10 ms: the body, then each foot
);
/** `file`: when it is not in the program itself. */
export type Problem = { line: number; text: string; file?: string };

const TICK = 0.01; // s between points of a track
const EASE = 0.2; // s, to get from where the feet are onto a track
const RISE = 0.5; // s, to get back to the stand pose
const DOWN = 0.4; // s, to put lifted feet down before a gait

/** The same foot path with another step time, share on the ground, length or height. */
export function shape(from: GaitPath, o: Shape): GaitPath {
  const path = clonePath(from), a = path.anchors, lo = a[0], td = a[a.length - 1];
  if (o.step !== undefined) path.stepTime = o.step;
  if (o.stance !== undefined) path.stance = o.stance;
  const base = lo.y, middle = (lo.x + td.x) / 2, long = lo.x - td.x;
  let kx = 1, ky = 1;
  if (o.length !== undefined && long) kx = o.length / long;
  if (o.lift !== undefined) {
    const t = timing(from);
    let top = 0;
    for (let i = 0; i < 200; i++) top = Math.max(top, t.at((i / 200) * from.stepTime).p.y - base);
    if (top) ky = o.lift / top;
  }
  for (const p of a) {
    p.x = middle + (p.x - middle) * kx; p.y = base + (p.y - base) * ky;
    for (const h of [p.hin, p.hout]) { h.x *= kx; h.y *= ky; }
  }
  return path;
}

/** Fit the moves to a foot path from Motion, and find the first one the legs can't make. */
export function build(raw: Raw[], gait: GaitPath): { moves: Move[]; problem: Problem | null } {
  const paths = new Map<string, GaitPath>();
  const moves = raw.map(({ line, name, time, shape: o, turn, order, body, feet, by, track }): Move => {
    const at = { line, name, time };
    if (o) {
      const key = JSON.stringify(o);
      if (!paths.has(key)) paths.set(key, shape(gait, o));
      return { ...at, kind: "gait", path: paths.get(key)!, order: order!, turn: turn! };
    }
    if (body) return { ...at, kind: "body", body };
    if (feet) return { ...at, kind: "feet", feet };
    if (by) return { ...at, kind: "thrust", by };
    if (track) return { ...at, kind: "follow", track };
    return { ...at, kind: "stand" };
  });
  return { moves, problem: reachable(moves) };
}

/** Moves the legs can't make, following the body from move to move. */
function reachable(moves: Move[]): Problem | null {
  let body: XYZ = [0, 0, 0], feet: XYZ[] = LEGS.map(() => [0, 0, 0]);
  const seen = new Map<string, string | null>();
  for (const m of moves) {
    if (m.kind === "gait") {
      feet = LEGS.map(() => [0, 0, 0]);
      const key = `${m.line} ${JSON.stringify(m.path.anchors)} ${m.path.stepTime} ${m.path.stance} ${body}`;
      if (!seen.has(key)) {
        const p = clonePath(m.path);
        for (const a of p.anchors) { a.x += body[0] * 1000; a.y += body[1] * 1000; }
        seen.set(key, checkPath(p).reason);
      }
      if (seen.get(key)) return { line: m.line, text: `The legs can't do this ${m.name}: ${seen.get(key)}` };
      continue;
    }
    if (m.kind === "stand") { body = [0, 0, 0]; feet = LEGS.map(() => [0, 0, 0]); }
    if (m.kind === "body") body = m.body;
    if (m.kind === "feet") feet = m.feet;
    if (m.kind === "thrust") body = body.map((x, k) => x + m.by[k]) as XYZ;
    for (const [b, ...f] of m.kind === "follow" ? m.track : [[body, ...feet]]) {
      for (let i = 0; i < 4; i++) {
        const y = STAND.y + b[1] + f[i][1], z = b[2] + f[i][2], r = reach({ x: STAND.x + b[0] + f[i][0], y: -Math.hypot(y, z) }).status;
        if (r !== "ok") return { line: m.line, text: `${LEGS[i]} ${r === "straight" ? "would be too straight to hold weight" : "can't reach that"}. Go less far` };
      }
      body = b;
      feet = f;
    }
  }
  return null;
}

const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const still = (): XYZ[] => LEGS.map(() => [0, 0, 0]);

/** Plays moves on a Sim. Call step() before each Sim step. A move's seconds start once the last gait has come to a stand. */
export class Player {
  private at = -1;
  private t = 0;
  private body: XYZ = [0, 0, 0];
  private feet = still();
  private from = { body: [0, 0, 0] as XYZ, feet: still() };
  private down = 0; // s left of putting lifted feet down before a gait
  private moves: Move[];
  done = false;
  constructor(moves: Move[]) {
    this.moves = [...moves, { kind: "stand", line: moves[moves.length - 1]?.line ?? 1, name: "stand", time: RISE }];
  }
  get move(): Move | null { return this.done ? null : this.moves[Math.max(0, this.at)]; }
  /** Where in the list it is. */
  get index() { return Math.max(0, this.at); }
  /** The same program with other step times. The one it is on changes without missing a step. */
  swap(sim: Sim, moves: Move[]) {
    if (moves.length !== this.moves.length - 1) return;
    this.moves = [...moves, { ...this.moves[moves.length], line: moves[moves.length - 1].line }];
    const m = this.moves[this.at];
    if (!this.done && m?.kind === "gait" && !this.down) sim.gait(m.path, "walk", m.order);
  }
  private enter(sim: Sim) {
    this.at++;
    this.t = 0;
    sim.boost = 0;
    if (this.at >= this.moves.length) { this.done = true; return; }
    this.from = { body: [...this.body], feet: this.feet.map((f) => [...f] as XYZ) };
    const m = this.moves[this.at];
    sim.turning = m.kind === "gait" ? m.turn : 0;
    this.down = m.kind === "gait" && this.feet.some((f) => f.some(Boolean)) ? DOWN : 0;
    if (m.kind === "gait" && !this.down) sim.gait(m.path, "walk", m.order);
    if (m.kind !== "gait") sim.gait(null, "stand");
  }
  step(sim: Sim) {
    if (this.done) return;
    if (this.at < 0 || this.t >= this.moves[this.at].time - STEP / 2) this.enter(sim);
    if (this.done) return;
    const m = this.moves[this.at], { from } = this;
    if (this.down > 0) {
      this.down = Math.max(0, this.down - STEP);
      const k = 1 - smooth(1 - this.down / DOWN);
      this.feet = from.feet.map((f) => f.map((x) => x * k) as XYZ);
      if (this.down < STEP / 2) { this.down = 0; this.feet = still(); if (m.kind === "gait") sim.gait(m.path, "walk", m.order); }
    } else if (sim.doing === (m.kind === "gait" ? "walk" : "stand")) {
      this.t += STEP;
      const u = this.t / m.time, go = (a: XYZ, b: XYZ, k: number) => a.map((x, i) => x + (b[i] - x) * k) as XYZ;
      if (m.kind === "body") this.body = go(from.body, m.body, smooth(u));
      if (m.kind === "feet") this.feet = from.feet.map((f, i) => go(f, m.feet[i], smooth(u)));
      if (m.kind === "follow") {
        const at = Math.min(this.t / TICK, m.track.length - 1), i = Math.min(Math.floor(at), m.track.length - 2), k = smooth(this.t / Math.min(EASE, m.time));
        const now = m.track[i].map((p, j) => go(p, m.track[i + 1][j], at - i));
        this.body = go(from.body, now[0], k);
        this.feet = from.feet.map((f, j) => go(f, now[j + 1], k));
      }
      if (m.kind === "stand") {
        const k = smooth(this.t / Math.min(RISE, m.time));
        this.body = go(from.body, [0, 0, 0], k);
        this.feet = from.feet.map((f) => go(f, [0, 0, 0], k));
      }
      if (m.kind === "thrust") {
        // Steady push: the speed builds up to the end, so the body leaves the ground there.
        const k = Math.min(1, u) ** 2;
        this.body = from.body.map((x, i) => x + m.by[i] * k) as XYZ;
        sim.boost = (-2 * m.by[1]) / m.time ** 2;
      }
    }
    sim.moved = this.feet.map((f) => f.map((x, k) => x + this.body[k]) as XYZ);
    sim.raised = this.feet.map((f) => Math.max(0, Math.min(1, f[1] / 0.01)));
  }
}
