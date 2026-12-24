// Gait path: a closed loop of cubic Bézier segments in the leg frame (mm, y up, +x = robot rear).
//
// anchors[0]           = LIFT-OFF  (rear end of the stance line, foot leaves the ground)
// anchors[1 .. n-2]    = swing anchors
// anchors[n-1]         = TOUCH-DOWN (front end of the stance line)
// Swing runs anchors[0] -> anchors[n-1]; stance runs touch-down -> lift-off (front -> rear).
// Handles are stored relative to their anchor.
import { PARAMS } from "../robot/params.gen";

export type P = { x: number; y: number };
export type HandleMode = "smooth" | "corner";
export type Anchor = { id: string; x: number; y: number; hin: P; hout: P; mode: HandleMode };
export type GaitPath = {
  version: 1;
  name: string;
  anchors: Anchor[];
  stanceFlat: boolean;   // stance is a straight, level line (no slipping on the ground)
  stepTime: number;      // s per step
  stance: number;        // stance fraction 0..1
};

let nextId = 1;
export const newId = () => `a${Date.now().toString(36)}${(nextId++).toString(36)}`;

export const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: P, k: number): P => ({ x: a.x * k, y: a.y * k });
export const len = (a: P) => Math.hypot(a.x, a.y);
export const lerp = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The sketch's 'C' default step (60 mm long, 40 mm high, 1.0 s, 60 % stance) centred on the stand pose. */
export function defaultPath(): GaitPath {
  const g = PARAMS.default_gait;
  const sx = PARAMS.stand.foot[0] * 1000, sy = PARAMS.stand.foot[1] * 1000;
  const half = (g.length * 1000) / 2, h = g.height * 1000;
  return {
    version: 1,
    name: "default step (C)",
    stanceFlat: true,
    stepTime: g.step_time,
    stance: g.stance,
    anchors: [
      // handle lengths fitted to the sketch's stepShape(): same shape within 0.2 mm for the default step
      { id: newId(), x: sx + half, y: sy, hin: { x: -6, y: 0 }, hout: { x: 6, y: 0 }, mode: "smooth" },
      { id: newId(), x: sx, y: sy + h, hin: { x: 19, y: 0 }, hout: { x: -19, y: 0 }, mode: "smooth" },
      { id: newId(), x: sx - half, y: sy, hin: { x: -6, y: 0 }, hout: { x: 6, y: 0 }, mode: "smooth" },
    ],
  };
}

export type Seg = { p0: P; p1: P; p2: P; p3: P; kind: "swing" | "stance"; index: number };

/** All segments in time order: stance (touch-down -> lift-off) first, then swing segments. */
export function segments(path: GaitPath): Seg[] {
  const a = path.anchors, n = a.length;
  const td = a[n - 1], lo = a[0];
  const segs: Seg[] = [];
  if (path.stanceFlat) {
    const p0 = { x: td.x, y: td.y }, p3 = { x: lo.x, y: lo.y };
    segs.push({ p0, p1: lerp(p0, p3, 1 / 3), p2: lerp(p0, p3, 2 / 3), p3, kind: "stance", index: -1 });
  } else {
    segs.push({ p0: td, p1: add(td, td.hout), p2: add(lo, lo.hin), p3: lo, kind: "stance", index: -1 });
  }
  for (let i = 0; i < n - 1; i++) {
    const s = a[i], e = a[i + 1];
    segs.push({ p0: s, p1: add(s, s.hout), p2: add(e, e.hin), p3: e, kind: "swing", index: i });
  }
  return segs;
}

export function bez(s: Seg, t: number): P {
  const u = 1 - t;
  const b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
  return {
    x: b0 * s.p0.x + b1 * s.p1.x + b2 * s.p2.x + b3 * s.p3.x,
    y: b0 * s.p0.y + b1 * s.p1.y + b2 * s.p2.y + b3 * s.p3.y,
  };
}

/** Split a segment at t (de Casteljau). Returns the new middle anchor's position and handles,
 *  plus the trimmed outer handles. */
export function splitSeg(s: Seg, t: number) {
  const a = lerp(s.p0, s.p1, t), b = lerp(s.p1, s.p2, t), c = lerp(s.p2, s.p3, t);
  const d = lerp(a, b, t), e = lerp(b, c, t), m = lerp(d, e, t);
  return { m, startOut: a, midIn: d, midOut: e, endIn: c };
}

/** Arc-length table for a segment. */
function arcTable(s: Seg, n = 256) {
  const ts = new Float64Array(n + 1), ls = new Float64Array(n + 1);
  let prev = bez(s, 0), acc = 0;
  for (let i = 1; i <= n; i++) {
    const t = i / n, p = bez(s, t);
    acc += len(sub(p, prev));
    ts[i] = t; ls[i] = acc; prev = p;
  }
  return { ts, ls, total: acc };
}

/** Polyline through a run of segments, parametrised by arc length. */
class ArcPath {
  tables: { seg: Seg; ts: Float64Array; ls: Float64Array; total: number }[];
  total: number;
  constructor(segs: Seg[]) {
    this.tables = segs.map((seg) => ({ seg, ...arcTable(seg) }));
    this.total = this.tables.reduce((a, t) => a + t.total, 0);
  }
  at(dist: number): { p: P; seg: Seg } {
    let d = Math.min(Math.max(dist, 0), this.total);
    for (const tb of this.tables) {
      if (d <= tb.total || tb === this.tables[this.tables.length - 1]) {
        const { ts, ls } = tb;
        let lo = 0, hi = ls.length - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ls[mid] < d) lo = mid; else hi = mid; }
        const f = ls[hi] === ls[lo] ? 0 : (d - ls[lo]) / (ls[hi] - ls[lo]);
        return { p: bez(tb.seg, ts[lo] + (ts[hi] - ts[lo]) * f), seg: tb.seg };
      }
      d -= tb.total;
    }
    const last = this.tables[this.tables.length - 1];
    return { p: last.seg.p3, seg: last.seg };
  }
}

export type Timing = {
  stanceLen: number;   // mm
  swingLen: number;    // mm
  stanceSpeed: number; // mm/s
  swingTangentClamped: boolean;
  /** Foot position (mm) at time t (s), t in [0, stepTime). t = 0 is touch-down. */
  at: (t: number) => { p: P; phase: "stance" | "swing"; seg: Seg };
};

/** Time the path. Stance: constant speed front -> rear. Swing: arc-length Hermite that leaves and
 *  lands at the stance speed (as stepShape() in leg_bench.ino), so speed has no jump at lift-off or
 *  touch-down. If the swing is too short to keep that speed without backing up, the end tangents are
 *  clamped to keep the motion monotonic and swingTangentClamped is set. */
export function timing(path: GaitPath): Timing {
  const segs = segments(path);
  const stance = new ArcPath([segs[0]]);
  const swing = new ArcPath(segs.slice(1));
  const T = path.stepTime, Tst = path.stance * T, Tsw = T - Tst;
  const vst = stance.total / Tst;
  let m = vst * Tsw;
  let clamped = false;
  if (m > 3 * swing.total) { m = 3 * swing.total; clamped = true; }
  const Lsw = swing.total;
  return {
    stanceLen: stance.total,
    swingLen: Lsw,
    stanceSpeed: vst,
    swingTangentClamped: clamped,
    at(t: number) {
      let tt = ((t % T) + T) % T;
      if (tt < Tst) {
        const r = stance.at(vst * tt);
        return { p: r.p, phase: "stance", seg: r.seg };
      }
      const s = (tt - Tst) / Tsw, s2 = s * s, s3 = s2 * s;
      const dist = (s3 - 2 * s2 + s) * m + (-2 * s3 + 3 * s2) * Lsw + (s3 - s2) * m;
      const r = swing.at(dist);
      return { p: r.p, phase: "swing", seg: r.seg };
    },
  };
}

/** Enforce path invariants after an edit (flat stance keeps lift-off and touch-down level). */
export function normalize(path: GaitPath, moved?: string): GaitPath {
  const a = path.anchors;
  if (path.stanceFlat && a.length >= 2) {
    const lo = a[0], td = a[a.length - 1];
    if (moved === td.id) lo.y = td.y; else td.y = lo.y;
    // smooth endpoints on a flat stance: swing tangent continues the stance line (horizontal)
    if (lo.mode === "smooth") lo.hout = { x: Math.abs(lo.hout.x) || 1, y: 0 };
    if (td.mode === "smooth") td.hin = { x: -(Math.abs(td.hin.x) || 1), y: 0 };
  }
  return path;
}

/** Set a handle's length, keeping its direction. It never quite reaches 0, which would lose the direction;
 *  one that is already 0 lines up with the other handle, or else runs along the path. */
export function setHandleLen(path: GaitPath, i: number, k: "hin" | "hout", L: number) {
  const n = path.anchors.length, a = path.anchors[i], other = a[k === "hin" ? "hout" : "hin"];
  let d = a[k];
  if (!len(d) && a.mode === "smooth") d = mul(other, -1);
  if (!len(d)) d = mul(sub(path.anchors[(i + 1) % n], path.anchors[(i + n - 1) % n]), k === "hin" ? -1 : 1);
  if (!len(d)) d = { x: k === "hin" ? -1 : 1, y: 0 };
  a[k] = mul(d, Math.max(0.01, L) / len(d));
}

export function clonePath(p: GaitPath): GaitPath {
  return JSON.parse(JSON.stringify(p));
}

/** Check a loaded file looks like a gait path; throws with a readable message if not. */
export function validateGait(o: any): GaitPath {
  const isP = (p: any) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  if (!o || o.version !== 1 || !Array.isArray(o.anchors) || o.anchors.length < 2)
    throw new Error("Not an ARGOS gait file (version 1 with at least 2 anchors).");
  for (const a of o.anchors)
    if (!isP(a) || !isP(a.hin) || !isP(a.hout)) throw new Error("A path point is missing its position or handles.");
  const G = PARAMS.gait_limits;
  const clampN = (x: any, lo: number, hi: number, d: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  return normalize({
    version: 1,
    name: String(o.name ?? "gait"),
    stanceFlat: o.stanceFlat !== false,
    stepTime: clampN(o.stepTime, G.step_time[0], G.step_time[1], 1),
    stance: clampN(o.stance, G.stance[0], G.stance[1], 0.6),
    anchors: o.anchors.map((a: any) => ({
      id: newId(), x: a.x, y: a.y, hin: { x: a.hin.x, y: a.hin.y }, hout: { x: a.hout.x, y: a.hout.y },
      mode: a.mode === "corner" ? "corner" : "smooth",
    })),
  });
}
