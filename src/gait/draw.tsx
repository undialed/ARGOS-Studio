// Side-view drawing pieces. World units are mm in the leg frame (y up, +x = robot rear);
// SVG y points down, so every y is negated at draw time.
// The leg is the CAD of the front left shoulder, seen from the outside: every outline comes from leg.cad.ts. The ab/adduction
// drive is left out. Colours are the app's: matte white printed parts, steel bearings, orange capstan cable.
import { createContext, memo, useContext, useId, useMemo } from "react";
import { circles, hipTurns, kneeTurns, Pose, reach, vcross } from "../robot/kinematics";
import { CABLE, Ink, Layer, LAYERS, Link, LINKS, PINION_R, PINS } from "./leg.cad";
import { perLook, useLook } from "../themes";

export const Y = (y: number) => -y;
type Pt = { x: number; y: number };

// Gradient ids must be unique per drawing: a hidden workspace's copy (display: none) paints nothing.
const Ids = createContext("");
const useFill = () => { const id = useContext(Ids); return (name: string) => `url(#${name}${id})`; };

/** Each material: facing you, leaning to the light, sideways, away from it. Then its edge, how wide that is in mm, and the fine line where a face breaks into its bevel. */
type Paint = { tones: string[]; edge: string; width: number; crease?: string };
const PAINT: Record<Ink, Paint> = {
  print: { tones: ["#ffffff", "#ffffff", "#e9e9e4", "#d6d6d0"], edge: "#b4b4ae", width: 0.7, crease: "#d2d2cc" },
  plate: { tones: ["#f5f5f2", "#ffffff", "#e6e6e1", "#d6d6d0"], edge: "#c3c3bd", width: 0.7, crease: "#d9d9d4" },
  wheel: { tones: ["#ffffff", "#ffffff", "#e9e9e4", "#d6d6d0"], edge: "#b4b4ae", width: 0.7 },
  steel: { tones: ["#d8d8d3", "#f0f0ec", "#c0c0ba", "#a6a6a0"], edge: "#8d8d88", width: 0.4 },
  ball: { tones: ["#f2f2ee", "#ffffff", "#cfcfc9", "#a9a9a3"], edge: "#9a9a95", width: 0.3 },
  dark: { tones: ["#4a4a46", "#6e6e6a", "#3b3b38", "#2b2b29"], edge: "#2b2b29", width: 0.4 },
  bell: { tones: ["#4a4a46", "#6e6e6a", "#3b3b38", "#2f2f2c"], edge: "#2b2b29", width: 0.5 },
  copper: { tones: ["#c26a3f", "#d98a62", "#a9572f", "#8f4726"], edge: "#7a3b1f", width: 0.3 },
};
/** `rim`: how much wider the cable's outline is, where a look has heavy ones. */
const STYLE = perLook(({ leg }) => ({
  paint: { ...PAINT, ...leg.paint } as Record<Ink, Paint>, wound: leg.wound ?? "#c9440f", rim: leg.rim,
  inside: leg.inside ?? "#2f2f2c", // behind the windings, where you look into the motor
  light: leg.light ?? ["#f0f0ec", "#ffffff", "#e9e9e4"], // across a part
  shade: leg.shade ?? { fill: "var(--ink)", soft: 0.035, firm: 0.05, x: 1.5, y: 4 }, // what a raised part throws on the one behind it
  raised: new Set(leg.raised ?? ["plate", "thigh", "pin1", "rodback", "crank", "shin", "rodfront", "front"]),
}));

const DEG = 180 / Math.PI;
type Hinges = Record<"O" | "K" | "C" | "R" | "F", Pt>;
/** The hinges of the CAD for a foot position. Its crank and push rod are longer than in argos.yaml, which was measured on
 *  the first version of the shoulder, so the drawing closes the linkage with the CAD's own lengths. */
export function hinges(F: Pt): Hinges | null {
  const O = { x: 0, y: 0 }, K = circles(O, LINKS.thigh, F, LINKS.shin).find((k) => vcross(F, k) > 0);
  if (!K) return null;
  const s = Math.atan2(F.y - K.y, F.x - K.x) + LINKS.offsetDeg / DEG;
  const R = { x: K.x + LINKS.backArm * Math.cos(s), y: K.y + LINKS.backArm * Math.sin(s) }, d = Math.hypot(R.x, R.y);
  // out of its reach the crank just points at the rod
  const C = circles(O, LINKS.crank, R, LINKS.rod).find((c) => vcross(R, c) > 0) ?? { x: (R.x * LINKS.crank) / d, y: (R.y * LINKS.crank) / d };
  return { O, K, C, R, F };
}
/** From one hinge along the line to the next. */
const along = (a: Pt, b: Pt) => `translate(${a.x} ${Y(a.y)}) rotate(${Math.atan2(Y(b.y) - Y(a.y), b.x - a.x) * DEG})`;

/** One layer of the CAD. It never changes; only the group around it moves. */
const Part = memo(function Part({ layer: { name, fill, tone, crease } }: { layer: Layer }) {
  const url = useFill(), { paint, rim: heavy } = STYLE[useLook()]; // a heavy outline would swallow the cable, so there it goes on top
  const rope = name === "thigh" ? <Cable d={CABLE} width={heavy ? 2.8 : 2.4} /> : name === "pin1" && <Cable d={`M${-PINION_R} 0a${PINION_R} ${PINION_R} 0 1 1 ${2 * PINION_R} 0a${PINION_R} ${PINION_R} 0 1 1 ${-2 * PINION_R} 0z`} width={heavy ? 2 : 1.1} />;
  return (
    <>
      {!heavy && name === "thigh" && rope}
      {fill.map(([m, d]) => <path key={m} d={d} fill={m === "print" ? url("pla") : paint[m].tones[0]} />)}
      {tone.map(([m, t, d]) => paint[m].tones[t] && <path key={m + t} d={d} fill={paint[m].tones[t]} />)}
      {!heavy && name === "pin1" && rope}
      {crease && <path d={crease} fill="none" stroke={paint[fill[0][0]].crease ?? paint[fill[0][0]].edge} strokeWidth={0.35} />}
      {fill.map(([m, d]) => <path key={m} d={d} fill="none" stroke={paint[m].edge} strokeWidth={paint[m].width} strokeLinejoin="round" />)}
      {heavy && rope}
    </>
  );
});
function Cable({ d, width }: { d: string; width: number }) {
  const { wound, rim = 0.8 } = STYLE[useLook()];
  return (
    <g fill="none" strokeLinecap="round">
      <path d={d} stroke={wound} strokeWidth={width + rim} /><path d={d} stroke="var(--capstan)" strokeWidth={width} />
    </g>
  );
}
const Shadow = memo(function Shadow({ d, soft, firm }: { d: string; soft: number; firm: number }) {
  return <><path d={d} opacity={soft} strokeWidth={5} /><path d={d} opacity={firm} strokeWidth={1} /></>;
});

/** A dithered shadow. The screen stays where it is and only its outline moves: a turning screen is slow, and no printer has one. */
function Screen({ d, t }: { d: string; t: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <><clipPath id={id}><path d={d} transform={t} /></clipPath><rect x={-400} y={-300} width={800} height={800} stroke="none" clipPath={`url(#${id})`} /></>;
}

export const LegDrawing = memo(function LegDrawing({ pose, faded }: { pose: Pose | null; faded?: boolean }) {
  const id = useId().replace(/[^\w-]/g, ""), { light, inside, shade, raised } = STYLE[useLook()];
  const h = pose && hinges({ x: pose.F.x * 1000, y: pose.F.y * 1000 });
  /** Motors turn against their drums, as the cable makes them. */
  const at = (on: Link): string | null => {
    if (on === "frame") return "translate(0 0)";
    if (on === "pin1" || on === "pin2") return `translate(${PINS[on].x} ${Y(PINS[on].y)}) rotate(${pose ? 360 * (on === "pin1" ? hipTurns(pose.qt) : kneeTurns(pose.qc)) : 0})`;
    if (!h) return null;
    return on === "thigh" ? along(h.O, h.K) : on === "crank" ? along(h.O, h.C) : on === "rod" ? along(h.C, h.R) : along(h.K, h.F);
  };
  return (
    <Ids.Provider value={id}><g opacity={faded ? 0.35 : 1}>
      <defs>
        {/* light falls across each part; bounding box units so it follows the link */}
        <linearGradient id={`pla${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={light[0]} /><stop offset="0.35" stopColor={light[1]} /><stop offset="1" stopColor={light[2]} />
        </linearGradient>
      </defs>
      {Object.values(PINS).map((p) => <circle key={p.x} cx={p.x} cy={Y(p.y)} r={44} fill={inside} />)}
      {LAYERS.map((l) => {
        const t = at(l.on);
        return t && (
          <g key={l.name}>
            {raised.has(l.name) && <g transform={`translate(${shade.x} ${shade.y})`} className="leg-shadow" fill={shade.fill} stroke={shade.fill} strokeLinejoin="round">{shade.soft > 0 ? <g transform={t}><Shadow d={l.shade} soft={shade.soft} firm={shade.firm} /></g> : <Screen d={l.shade} t={t} />}</g>}
            <g transform={t}><Part layer={l} /></g>
          </g>
        );
      })}
    </g></Ids.Provider>
  );
});

/** 25 mm dots over the whole canvas. Each row is one line whose near-zero dashes draw as dots. */
const DOT_ROWS = Array.from({ length: 241 }, (_, i) => `M-3000 ${Y(-3000 + i * 25)}H3000`).join("");
export const DotGrid = memo(function DotGrid() {
  return <path className="ge-dots" d={DOT_ROWS} fill="none" stroke="#b4b4ad" strokeWidth={1.5} strokeLinecap="round" strokeDasharray="0.01 24.99" pointerEvents="none" />;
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
    <path className="ge-reach" d={d} fill="#fff" stroke="var(--rule)" strokeWidth={0.8} fillRule="evenodd" pointerEvents="none" />
  );
});
