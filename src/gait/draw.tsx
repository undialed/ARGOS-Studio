// Side-view drawing pieces. World units are mm in the leg frame (y up, +x = robot rear);
// SVG y points down, so every y is negated at draw time.
// The leg is drawn as matte white printed parts with metal bearings and orange capstan cable.
// Link lengths and pivots are true to the model; part outlines are placeholders until the CAD.
import { createContext, memo, ReactNode, useContext, useId, useMemo } from "react";
import { Pose, reach } from "../robot/kinematics";

export const Y = (y: number) => -y;
type Pt = { x: number; y: number };
const mm = (p: Pt) => ({ x: p.x * 1000, y: p.y * 1000 });

// Gradient ids must be unique per drawing: a hidden workspace's copy (display: none) paints nothing.
const Ids = createContext("");
const useFill = () => { const id = useContext(Ids); return (name: string) => `url(#${name}${id})`; };

/** Outline of a tapered link lying along +x: two circles joined by their outer tangents. */
function taper(L: number, r1: number, r2: number, x0 = 0) {
  const s = (r1 - r2) / L, c = Math.sqrt(1 - s * s);
  return `M${x0 + r1 * s} ${-r1 * c}L${x0 + L + r2 * s} ${-r2 * c}A${r2} ${r2} 0 0 1 ${x0 + L + r2 * s} ${r2 * c}L${x0 + r1 * s} ${r1 * c}A${r1} ${r1} 0 1 1 ${x0 + r1 * s} ${-r1 * c}Z`;
}
function along(a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = Y(b.y) - Y(a.y);
  return { L: Math.hypot(dx, dy), t: `translate(${a.x} ${Y(a.y)}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})` };
}

/** One printed part, possibly made of several arms: shadow, edge, then face, so arms merge cleanly. */
function Printed({ arms, children }: { arms: { a: Pt; b: Pt; r1: number; r2: number }[]; children?: ReactNode }) {
  const fill = useFill();
  const g = arms.map(({ a, b, r1, r2 }) => { const { L, t } = along(a, b); return { t, d: taper(L, r1, r2) }; });
  return (
    <g>
      <g transform="translate(1.5 4)" fill="var(--ink)" stroke="var(--ink)" strokeLinejoin="round">
        {g.map((p, i) => <path key={i} transform={p.t} d={p.d} opacity={0.035} strokeWidth={5} />)}
        {g.map((p, i) => <path key={`b${i}`} transform={p.t} d={p.d} opacity={0.05} strokeWidth={1} />)}
      </g>
      {g.map((p, i) => <path key={i} transform={p.t} d={p.d} fill="none" stroke="#b9b9b3" strokeWidth={1.5} />)}
      {g.map((p, i) => <path key={i} transform={p.t} d={p.d} fill={fill("pla")} />)}
      {children}
    </g>
  );
}

/** Lightening pocket cut into a printed link. */
function Pocket({ a, b, from, to, r1, r2 }: { a: Pt; b: Pt; from: number; to: number; r1: number; r2: number }) {
  const { L, t } = along(a, b);
  return <path transform={t} d={taper(L * (to - from), r1, r2, L * from)} fill="#e3e3de" stroke="#c6c6c0" strokeWidth={0.7} />;
}

function Bearing({ p, r = 5.5 }: { p: Pt; r?: number }) {
  const fill = useFill();
  return (
    <g transform={`translate(${p.x} ${Y(p.y)})`}>
      <circle r={r} fill={fill("steel")} stroke="#8d8d88" strokeWidth={0.6} />
      <circle r={r * 0.62} fill="none" stroke="#9a9a95" strokeWidth={0.6} />
      <circle r={r * 0.4} fill="#3b3b38" />
    </g>
  );
}

export const LegDrawing = memo(function LegDrawing({ pose, faded }: { pose: Pose | null; faded?: boolean }) {
  const id = useId().replace(/[^\w-]/g, "");
  const fill = (name: string) => `url(#${name}${id})`;
  const O = { x: 0, y: 0 };
  const P = pose && { K: mm(pose.K), C: mm(pose.C), R: mm(pose.R), F: mm(pose.F) };
  const hipDeg = P ? along(O, P.K).t.match(/rotate\((.*)\)/)![1] : "0";
  return (
    <Ids.Provider value={id}><g opacity={faded ? 0.35 : 1}>
      <defs>
        {/* light falls across each part; bounding box units so it follows the link */}
        <linearGradient id={`pla${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0f0ec" /><stop offset="0.35" stopColor="#ffffff" /><stop offset="1" stopColor="#e9e9e4" />
        </linearGradient>
        <linearGradient id={`steel${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f7f7f5" /><stop offset="1" stopColor="#b4b4ae" />
        </linearGradient>
        <linearGradient id={`disc${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#e8e8e3" />
        </linearGradient>
      </defs>
      {P && (
        <>
          <Printed arms={[{ a: O, b: P.C, r1: 11, r2: 8 }]} />
          {/* pushrod: steel, with a rod end at each side */}
          <g strokeLinecap="round">
            <path d={`M${P.C.x} ${Y(P.C.y)}L${P.R.x} ${Y(P.R.y)}`} stroke="#83837e" strokeWidth={4.4} />
            <path d={`M${P.C.x} ${Y(P.C.y)}L${P.R.x} ${Y(P.R.y)}`} stroke="#d2d2cd" strokeWidth={2.6} />
          </g>
          <Bearing p={P.C} r={5} />
          <Printed arms={[{ a: P.K, b: P.R, r1: 13, r2: 8.5 }, { a: P.K, b: P.F, r1: 13, r2: 7 }]}>
            <Pocket a={P.K} b={P.F} from={0.2} to={0.82} r1={5.5} r2={3} />
          </Printed>
          <Bearing p={P.R} r={5} />
          {/* foot: rubber ball; the orange dot is the live foot position */}
          <circle cx={P.F.x} cy={Y(P.F.y)} r={8.5} fill="#2b2b29" />
          <Printed arms={[{ a: O, b: P.K, r1: 24, r2: 14 }]}>
            <Pocket a={O} b={P.K} from={0.36} to={0.8} r1={8.5} r2={6} />
          </Printed>
          <Bearing p={P.K} r={7} />
        </>
      )}
      {/* capstan drum: printed flanges with the cable wound between them */}
      <g>
        <circle cx={1.5} cy={4} r={38} fill="var(--ink)" opacity={0.05} />
        <circle r={36} fill={fill("disc")} stroke="#b9b9b3" strokeWidth={0.8} />
        <circle r={30} fill="none" stroke="#c9440f" strokeWidth={6.4} />
        {[27.9, 30, 32.1].map((r) => <circle key={r} r={r} fill="none" stroke="var(--capstan)" strokeWidth={1.8} />)}
        <circle r={26} fill={fill("disc")} stroke="#c6c6c0" strokeWidth={0.7} />
        <g transform={`rotate(${hipDeg})`}>
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <g key={a} transform={`rotate(${a}) translate(18.5 0)`}>
              <circle r={2.5} fill={fill("steel")} stroke="#9a9a95" strokeWidth={0.5} /><circle r={1.1} fill="#4a4a46" />
            </g>
          ))}
        </g>
        <Bearing p={O} r={9.5} />
      </g>
    </g></Ids.Provider>
  );
});

/** 25 mm dots over the whole canvas. Each row is one line whose near-zero dashes draw as dots. */
const DOT_ROWS = Array.from({ length: 241 }, (_, i) => `M-3000 ${Y(-3000 + i * 25)}H3000`).join("");
export const DotGrid = memo(function DotGrid() {
  return <path d={DOT_ROWS} fill="none" stroke="#b4b4ad" strokeWidth={1.5} strokeLinecap="round" strokeDasharray="0.01 24.99" pointerEvents="none" />;
});

/** Where the foot can go, as one smooth white field on the tinted canvas. Traced once from the
 *  reach test on 2 mm cells. */
export const ReachField = memo(function ReachField() {
  const d = useMemo(() => {
    const cell = 2, x0 = -260, y0 = -360, nx = 260, ny = 220;
    const ok = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && grid[j * nx + i];
    const grid = new Array<boolean>(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
      grid[j * nx + i] = reach({ x: (x0 + (i + 0.5) * cell) / 1000, y: (y0 + (j + 0.5) * cell) / 1000 }).status === "ok";
    // directed boundary edges with the field on the left, then linked into loops
    const next = new Map<string, [number, number][]>();
    const edge = (a: [number, number], b: [number, number]) => { const k = a.join(); next.set(k, [...(next.get(k) ?? []), b]); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!ok(i, j)) continue;
      if (!ok(i, j - 1)) edge([i, j], [i + 1, j]);
      if (!ok(i + 1, j)) edge([i + 1, j], [i + 1, j + 1]);
      if (!ok(i, j + 1)) edge([i + 1, j + 1], [i, j + 1]);
      if (!ok(i - 1, j)) edge([i, j + 1], [i, j]);
    }
    let path = "";
    while (next.size) {
      let k = next.keys().next().value as string;
      const loop: [number, number][] = [];
      while (next.has(k)) {
        const outs = next.get(k)!, p = outs.pop()!;
        if (!outs.length) next.delete(k);
        loop.push(p); k = p.join();
      }
      if (loop.length < 40) continue; // single-cell specks
      // the staircase is a sampling artefact: average it out over about 1 cm
      const m = loop.length, w = 3;
      const pts = loop.map((_, i) => {
        let x = 0, y = 0;
        for (let q = -w; q <= w; q++) { const p = loop[(i + q + m) % m]; x += p[0]; y += p[1]; }
        return `${(x0 + (x / (2 * w + 1)) * cell).toFixed(1)} ${Y(y0 + (y / (2 * w + 1)) * cell).toFixed(1)}`;
      }).filter((_, i) => i % 2 === 0);
      path += `M${pts.join("L")}Z`;
    }
    return path;
  }, []);
  return (
    <path d={d} fill="#fff" stroke="var(--rule)" strokeWidth={0.8} fillRule="evenodd" pointerEvents="none" />
  );
});
