// The robot's electronics as small drawn objects, centred on 0,0. Used in the harness diagram and as
// thumbnails. Colours are literal so the drawing survives in the exported sheet. These are likenesses
// to recognise a part by, not mechanical drawings.
import { ReactNode } from "react";
import { Part } from "./library";

export const FONT = '"Geist Variable", Geist, -apple-system, "Helvetica Neue", sans-serif';
export const MONO = '"Geist Mono Variable", "Geist Mono", ui-monospace, Menlo, monospace';
export const C = {
  ink: "#141414", pcb: "#242422", hub: "#3f3f3b", chip: "#0d0d0c", edge: "#5a5a55", steel: "#c9c9c4", steelDark: "#8d8d88",
  white: "#ffffff", print: "#f7f7f5", grey: "#6e6e6a", orange: "#ff5a1f", orangeDark: "#c9440f", fault: "#c8102e",
};

export function Pcb({ w, h, r = 4, holes = true, children, fill = C.pcb }: { w: number; h: number; r?: number; holes?: boolean; children?: ReactNode; fill?: string }) {
  return (
    <g>
      <rect x={-w / 2 + 1} y={-h / 2 + 3} width={w} height={h} rx={r} fill={C.ink} opacity={0.12} />
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={r} fill={fill} />
      <rect x={-w / 2 + 0.75} y={-h / 2 + 0.75} width={w - 1.5} height={h - 1.5} rx={r - 0.5} fill="none" stroke={C.edge} strokeWidth={0.75} />
      {holes && [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => (
        <circle key={`${a}${b}`} cx={a * (w / 2 - 5)} cy={b * (h / 2 - 5)} r={1.7} fill={C.steelDark} />
      ))}
      {children}
    </g>
  );
}

export function Chip({ x = 0, y = 0, w, h, legs = 4 }: { x?: number; y?: number; w: number; h: number; legs?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {Array.from({ length: legs }, (_, i) => {
        const lx = -w / 2 + ((i + 0.5) * w) / legs;
        return <path key={i} d={`M${lx} ${-h / 2 - 2.5}V${h / 2 + 2.5}`} stroke={C.steel} strokeWidth={1.4} />;
      })}
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={1.5} fill={C.chip} stroke={C.edge} strokeWidth={0.6} />
      <circle cx={-w / 2 + 3} cy={h / 2 - 3} r={0.9} fill={C.steelDark} />
    </g>
  );
}

export function MotorArt({ r = 38 }: { r?: number }) {
  return (
    <g>
      <circle cx={1} cy={4} r={r} fill={C.ink} opacity={0.1} />
      <circle r={r} fill="#dcdcd7" stroke="#a9a9a3" strokeWidth={1} />
      <circle r={r * 0.9} fill={C.print} stroke="#c6c6c0" strokeWidth={0.6} />
      {/* vents in the bell */}
      <circle r={r * 0.75} fill="none" stroke="#52524d" strokeWidth={r * 0.15} pathLength={120} strokeDasharray="7 5" />
      <circle r={r * 0.58} fill="#e6e6e1" stroke="#c6c6c0" strokeWidth={0.6} />
    </g>
  );
}

export function DriverArt({ id, children }: { id: string; children?: ReactNode }) {
  const round = id === "moteus-r411";
  return (
    <Pcb w={round ? 42 : 46} h={round ? 42 : 40} r={round ? 10 : 4}>
      {[-1, 1].map((s) => <rect key={s} x={s * (round ? 19 : 21) - 3.5} y={-7} width={7} height={14} rx={1.2} fill={C.print} stroke={C.steelDark} strokeWidth={0.6} />)}
      {children}
    </Pcb>
  );
}

export function TransceiverArt({ label, bare }: { label?: string; bare?: boolean }) {
  if (bare) return <Chip w={40} h={26} legs={4} />;
  return (
    <Pcb w={96} h={44}>
      <Pad x={-41} y={-PITCH / 2} /><Pad x={-41} y={PITCH / 2} />
      {label && <text x={-33} y={5} fontFamily={FONT} fontSize={14} fontWeight={500} fill={C.white}>{label}</text>}
      <Chip x={8} w={20} h={14} />
      {/* screw terminal for the bus */}
      <rect x={28} y={-14} width={15} height={28} rx={2} fill={C.print} stroke={C.steelDark} strokeWidth={0.6} />
      {[-6.5, 6.5].map((y) => <g key={y}><circle cx={35.5} cy={y} r={4} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} /><path d={`M33 ${y}h5`} stroke={C.edge} strokeWidth={1} /></g>)}
    </Pcb>
  );
}

export function CanCtrlArt({ id, bare }: { id: string; bare?: boolean }) {
  if (id === "no-canctrl") return <rect x={-48} y={-22} width={96} height={44} rx={6} fill="none" stroke={C.steelDark} strokeWidth={1.25} strokeDasharray="5 4" />;
  const parts = (
    <>
      <Chip x={-18} w={30} h={18} legs={5} />
      {/* crystal */}
      <rect x={4} y={-5} width={18} height={10} rx={5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />
    </>
  );
  if (bare) return <g>{parts}<Chip x={38} w={16} h={16} legs={3} /></g>;
  // A controller alone. The transceiver is a separate board.
  if (id === "mcp2518fd") return (
    <Pcb w={64} h={44}>
      {[-26, 26].map((x) => [-1, 1].map((s) => <Pad key={`${x}${s}`} x={x} y={(s * PITCH) / 2} />))}
      <Chip x={-8} w={22} h={18} legs={5} />
      <rect x={7} y={-5} width={12} height={10} rx={5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />
    </Pcb>
  );
  return (
    <Pcb w={96} h={44}>
      {[-41, 41].map((x) => [-1, 1].map((s) => <Pad key={`${x}${s}`} x={x} y={(s * PITCH) / 2} />))}
      <Chip x={-18} w={28} h={18} legs={5} />
      <rect x={1} y={-5} width={15} height={10} rx={5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />
      <Chip x={27} w={12} h={14} legs={3} />
    </Pcb>
  );
}

export function ImuArt() {
  return (
    <Pcb w={44} h={44} holes={false}>
      <Chip x={-1} w={14} h={14} legs={4} />
      {/* the axis marks printed on every IMU board */}
      <path transform="translate(26 4)" d="M-15 11V4M-15 11H-8M-17 6l2-2.5L-13 6M-10 9l2.5 2L-10 13" fill="none" stroke={C.white} strokeWidth={0.9} strokeLinecap="round" strokeLinejoin="round" />
      {[-1.5, -0.5, 0.5, 1.5].map((k) => <Pad key={k} x={-16} y={k * PITCH} />)}
    </Pcb>
  );
}

/** The IMU breakout with its pads in their real order; the pads in use show the Teensy pin they go to. */
export function ImuPinout({ header, to }: { header: { top?: string[]; bottom: string[] }; to: Record<string, string> }) {
  const W = 272, H = header.top ? 88 : 60, cy = 24;
  const row = (labels: string[], y: number, dir: 1 | -1) => {
    const step = (W - 8) / labels.length;
    return labels.map((l, i) => {
      const x = 4 + step * (i + 0.5), used = to[l];
      return (
        <g key={l} textAnchor="middle" fontSize={12}>
          <circle cx={x} cy={y} r={4} fill={used ? C.steel : "none"} stroke={C.steelDark} strokeWidth={1.25} />
          <text x={x} y={y - dir * 14 + 4} fontFamily={FONT} fill={used ? C.white : "#a9a9a3"}>{l}</text>
          {used && <text x={x} y={y + dir * 24 + 4} fontFamily={MONO} fontWeight={500} fill={C.ink}>{used}</text>}
        </g>
      );
    });
  };
  const top = header.top ? cy : 0;
  return (
    <svg viewBox={`0 0 ${W} ${top + H + 24}`} width="100%" role="img"
      aria-label={"IMU pads to Teensy pins: " + Object.entries(to).map(([k, v]) => `${k} to ${v}`).join(", ")}>
      <rect x={1} y={top} width={W - 2} height={H} rx={8} fill={C.pcb} />
      {header.top && row(header.top, top + 12, -1)}
      {row(header.bottom, top + H - 12, 1)}
    </svg>
  );
}

export function HostArt({ id }: { id: string }) {
  if (id === "jetson-orin-nano") return (
    <Pcb w={112} h={86}>
      <rect x={-38} y={-32} width={64} height={58} rx={3} fill="#33332f" stroke={C.edge} strokeWidth={0.8} />
      {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${-33 + i * 6.8} -28V22`} stroke={C.steelDark} strokeWidth={2} strokeLinecap="round" />)}
      {[-26, -4, 18].map((y) => <rect key={y} x={38} y={y} width={18} height={16} rx={1.5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />)}
    </Pcb>
  );
  return (
    <Pcb w={112} h={76}>
      {/* 40-pin header */}
      <rect x={-44} y={-34} width={66} height={9} rx={1} fill={C.chip} />
      {Array.from({ length: 13 }, (_, i) => <path key={i} d={`M${-41 + i * 5} -31.6h0M${-41 + i * 5} -27.6h0`} stroke={C.steel} strokeWidth={1.8} strokeLinecap="round" />)}
      <rect x={-30} y={-13} width={26} height={26} rx={2} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />
      <rect x={4} y={-11} width={18} height={22} rx={1.5} fill={C.chip} stroke={C.edge} strokeWidth={0.6} />
      {[-30, -8, 14].map((y) => <rect key={y} x={38} y={y} width={21} height={18} rx={1.5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.6} />)}
    </Pcb>
  );
}

/** Teensy, drawn from its top left corner so the diagram can stretch it to match its rows. */
/** Pin pitch on the drawn boards. Rows of the diagram sit on this grid so every wire ends in a hole. */
export const PITCH = 11;

/** A soldered hole. */
const Pad = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r={2} fill="none" stroke={C.steelDark} strokeWidth={1} />;

/** Holes start 11.5 from each end, so give `h` as 23 + a multiple of PITCH. */
export function TeensyArt({ w, h, children }: { w: number; h: number; children?: ReactNode }) {
  const pads = Math.floor((h - 23) / PITCH) + 1;
  return (
    <g transform={`translate(${w / 2} ${h / 2})`}>
      <rect x={-15} y={-h / 2 - 9} width={30} height={20} rx={2.5} fill={C.steel} stroke={C.steelDark} strokeWidth={0.8} />
      <Pcb w={w} h={h} r={6} holes={false}>
        {Array.from({ length: pads }, (_, i) => {
          const y = (i - (pads - 1) / 2) * PITCH;
          return [-1, 1].map((s) => <Pad key={`${i}${s}`} x={s * (w / 2 - 6)} y={y} />);
        })}
      </Pcb>
      <g transform={`translate(${-w / 2} ${-h / 2})`}>{children}</g>
    </g>
  );
}

/** 120 Ω terminating resistor, standing across the pair. */
export function Resistor({ missing }: { missing?: boolean }) {
  if (missing) return (
    <g>
      <circle r={9} fill={C.white} stroke={C.fault} strokeWidth={1.5} strokeDasharray="3 2" />
      <text y={5} textAnchor="middle" fontFamily={FONT} fontSize={13} fontWeight={600} fill={C.fault}>!</text>
    </g>
  );
  return (
    <g>
      <path d="M0 -15V15" stroke={C.steelDark} strokeWidth={1.5} />
      <rect x={-4.5} y={-10} width={9} height={20} rx={3.5} fill={C.print} stroke={C.steelDark} strokeWidth={0.8} />
      <path d="M-4 -5.5H4M-4 -1.5H4M-4 2.5H4" stroke={C.ink} strokeWidth={1.8} />
      <path d="M-4 6.5H4" stroke={C.orangeDark} strokeWidth={1.4} />
    </g>
  );
}

/** Twisted pair along a polyline: H and L cross every half twist, as they should on the robot. */
export function TwistedPair({ pts }: { pts: [number, number][] }) {
  const A = 3.4, PERIOD = 22;
  const strands = [0, Math.PI].map((phase) => {
    let d = "", s0 = 0;
    pts.slice(1).forEach(([x1, y1], k) => {
      const [x0, y0] = pts[k], L = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / L, uy = (y1 - y0) / L;
      const n = Math.max(2, Math.round(L / 2));
      for (let i = k ? 1 : 0; i <= n; i++) {
        const s = (i / n) * L, o = A * Math.sin(((s0 + s) / PERIOD) * 2 * Math.PI + phase);
        d += `${d ? "L" : "M"}${(x0 + ux * s - uy * o).toFixed(1)} ${(y0 + uy * s + ux * o).toFixed(1)}`;
      }
      s0 += L;
    });
    return d;
  });
  return (
    <g fill="none" strokeWidth={2.8} strokeLinejoin="round" strokeLinecap="round">
      <path d={strands[0]} stroke={C.orangeDark} />
      <path d={strands[1]} stroke={C.orange} />
    </g>
  );
}

/** Small picture of a part for lists. */
export function Thumb({ p }: { p: Part }) {
  const [vw, art] = ((): [number, ReactNode] => {
    switch (p.role) {
      case "controller": return [150, <g transform="rotate(90) translate(-20 -52)"><TeensyArt w={40} h={104}><Chip x={20} y={50} w={22} h={22} legs={5} /></TeensyArt></g>];
      case "transceiver": return [108, <TransceiverArt />];
      case "canctrl": return [108, <CanCtrlArt id={p.id} />];
      case "imu": return [66, <ImuArt />];
      case "host": return [128, <HostArt id={p.id} />];
      case "driver": return [64, <DriverArt id={p.id} />];
      case "motor": return [112, <MotorArt />];
    }
  })();
  const vh = vw * 0.75;
  return <svg className="wr-thumb" viewBox={`${-vw / 2} ${-vh / 2} ${vw} ${vh}`} aria-hidden>{art}</svg>;
}
