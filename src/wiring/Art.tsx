// The robot's electronics as small drawn objects, centred on 0,0, in the colours of the real parts, read off product photos.
// Used in the harness diagram and as thumbnails. Colours are literal so the drawing survives in the exported sheet. These are
// likenesses to recognise a part by, not mechanical drawings: only the holes a wire ends in are where the wires need them.
import { ReactNode } from "react";
import { Part } from "./library";
import { perLook, useCorner, useLook } from "../themes";

export const FONT = '"Victor Mono Variable", "Victor Mono", ui-monospace, Menlo, monospace';
export const MONO = FONT;

const GOLD = "#dcb65c", SILVER = "#d0d3d5", BLACK = "#1d1d20", CHIP = "#131315", HOLE = "#2b2924", PRINT = "#ffffff";
const BASE = {
  ink: "#141414", white: "#ffffff", paper: "#f7f7f5", grey: "#6e6e6a", faint: "#b9c4bc", steel: SILVER,
  orange: "#ff5a1f", orangeDark: "#c9440f", fault: "#c8102e", hub: "#17452f",
  /** One ink for every outline, or none: then each colour is edged in its own darker tone. */
  line: null as string | null, shadow: true,
};
const PALETTE = perLook(({ art }) => ({ ...BASE, ...art }));
/** The drawing's colours in the look it is drawn in. */
export const useInk = () => PALETTE[useLook()];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A colour mixed with white (k > 0) or black (k < 0). */
const tone = (hex: string, k: number) => "#" + rgb(hex).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k).toString(16).padStart(2, "0")).join("");
const dark = (hex: string) => Math.max(...rgb(hex)) < 64;
/** The edge a colour gets: darker than itself, or lighter when it is nearly black. */
const EDGE: Record<string, string> = {};
const edge = (hex: string) => (EDGE[hex] ??= tone(hex, dark(hex) ? 0.32 : -0.34));

// ---------------------------------------------------------------- what boards are made of

export function Shadow({ x, y, w, h, r }: { x: number; y: number; w: number; h: number; r: number }) {
  const C = useInk();
  return C.shadow ? <rect x={x + 1} y={y + 3} width={w} height={h} rx={r} fill={C.ink} opacity={0.12} /> : null;
}

/** A block of one colour, by its centre. `tiny` ones go without an outline where outlines are bold. */
export function Box({ x = 0, y = 0, w, h, r = 1, fill, tiny }: { x?: number; y?: number; w: number; h: number; r?: number; fill: string; tiny?: boolean }) {
  const C = useInk(), corner = useCorner();
  return <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={corner(r)} fill={fill} stroke={C.line ? (tiny ? "none" : C.line) : edge(fill)} strokeWidth={C.line ? 1 : 0.6} />;
}

/** A bare board: `holes` for its screws, ringed like the real one's. */
export function Pcb({ w, h, r = 4, fill, holes = [], ring, children }: { w: number; h: number; r?: number; fill: string; holes?: [number, number][]; ring?: string; children?: ReactNode }) {
  const C = useInk(), corner = useCorner();
  return (
    <g>
      <Shadow x={-w / 2} y={-h / 2} w={w} h={h} r={r} />
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={corner(r)} fill={C.line && dark(fill) ? C.line : fill} stroke={C.line ?? "none"} strokeWidth={1.5} />
      {!C.line && <rect x={-w / 2 + 0.6} y={-h / 2 + 0.6} width={w - 1.2} height={h - 1.2} rx={r - 0.6} fill="none" stroke={tone(fill, 0.24)} strokeWidth={0.7} />}
      <g className="fine">{holes.map(([x, y]) => <circle key={`${x} ${y}`} cx={x} cy={y} r={2.2} fill={C.paper} stroke={ring ?? edge(fill)} strokeWidth={ring ? 1.6 : 0.8} />)}</g>
      {children}
    </g>
  );
}

/** A black chip. `legs` along its long sides, none for the kind that sits on its contacts; `rim` lifts it off a black board. */
export function Chip({ x = 0, y = 0, w, h, legs = 4, rim }: { x?: number; y?: number; w: number; h: number; legs?: number; rim?: boolean }) {
  const C = useInk(), corner = useCorner();
  return (
    <g transform={`translate(${x} ${y})`}>
      {legs > 0 && <path className="fine" d={Array.from({ length: legs }, (_, i) => `M${(-w / 2 + ((i + 0.5) * w) / legs).toFixed(1)} ${-h / 2 - 2.5}V${h / 2 + 2.5}`).join("")} stroke={SILVER} strokeWidth={1.4} />}
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={corner(1.5)} fill={CHIP} stroke={rim ? "#8b8c90" : C.line ?? edge(CHIP)} strokeWidth={0.7} />
      <circle className="fine" cx={-w / 2 + 3} cy={h / 2 - 3} r={0.9} fill="#8b8c90" />
    </g>
  );
}

/** A soldered hole with its metal ring. */
const Pad = ({ x, y, ring = SILVER }: { x: number; y: number; ring?: string }) => <circle className="fine" cx={x} cy={y} r={2.1} fill={HOLE} stroke={ring} strokeWidth={1.5} />;

/** A resistor or capacitor: a dark or tan block between two solder ends. */
const Smd = ({ x, y, up, fill = CHIP }: { x: number; y: number; up?: boolean; fill?: string }) => (
  <g className="fine" transform={`translate(${x} ${y})${up ? " rotate(90)" : ""}`}><rect x={-4} y={-2} width={8} height={4} fill={SILVER} /><rect x={-2.4} y={-2} width={4.8} height={4} fill={fill} /></g>
);

const Screw = ({ x, y, r, turn }: { x: number; y: number; r: number; turn: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}><circle r={r} fill={SILVER} stroke={edge(SILVER)} strokeWidth={0.6} /><path d={`M${-r * 0.72} 0H${r * 0.72}`} stroke="#55585b" strokeWidth={r > 2 ? 1.2 : 0.7} /></g>
);

/** Screw terminal block for the bus: two wells with a screw in each. */
const Terminal = ({ x, w, h, dy, fill }: { x: number; w: number; h: number; dy: number; fill: string }) => (
  <g>
    <Box x={x} w={w} h={h} r={1.5} fill={fill} />
    <g className="fine">{[-dy, dy].map((y, i) => <g key={y}><circle cx={x} cy={y} r={4.5} fill={tone(fill, -0.42)} /><Screw x={x} y={y} r={3.4} turn={i ? 20 : -35} /></g>)}</g>
  </g>
);

/** A strip of pins, one for each wire that lands here. */
const Pins = ({ x, dy, fill, pin }: { x: number; dy: number; fill: string; pin: string }) => (
  <g><Box x={x} w={9} h={2 * dy + 13} fill={fill} /><g className="fine">{[-dy, dy].map((y) => <Box key={y} x={x} y={y} w={3} h={3} r={0} fill={pin} tiny />)}</g></g>
);

/** A socket at the edge of the hub board: white for a leg's cable or Qwiic, black for loose wires. */
export const Socket = ({ x, y, h, loose }: { x: number; y: number; h: number; loose?: boolean }) => <g><Box x={x} y={y} w={10} h={h} fill={loose ? CHIP : "#efeee8"} /><g className="fine"><Box x={x + 2} y={y} w={2.4} h={h - 6} r={0} fill={loose ? GOLD : "#a9a79d"} tiny /></g></g>;

/** The axis marks printed on IMU boards. */
const Axes = ({ x, y }: { x: number; y: number }) => <path className="fine" transform={`translate(${x} ${y})`} d="M0 0V-7M0 0H7M-2 -5l2 -2.5L2 -5M5 -2l2.5 2L5 2" fill="none" stroke={PRINT} strokeWidth={0.9} strokeLinecap="round" strokeLinejoin="round" />;

// ---------------------------------------------------------------- motor and its driver

/** Bell of the EaglePower 8308 from the robot's CAD, 46 in radius: six arms that fork at the rim, so a window between two arms and
 *  a smaller one in each fork. Half an outline each, mirrored, then set six times around with an arm level on both sides. */
const WINDOW = [[41.6, 0], [41.3, 4.5], [40.6, 9], [37.9, 9.1], [35.7, 9.6], [33.2, 10.6], [30.2, 12.6], [28.9, 12.8], [27.6, 12.4], [20.5, 8.4], [19.5, 7], [19.3, 6.1], [19.9, 1.7], [20, 0]];
const FORK = [[41.6, 0], [41.3, 4.8], [40.5, 9.5], [38.6, 8.2], [36.6, 5.7], [36, 4.5], [35.2, 2], [35, 0]];
const ring = (r: number) => `M${r} 0A${r} ${r} 0 1 1 ${-r} 0A${r} ${r} 0 1 1 ${r} 0Z`;
const BELL = ring(46) + [0, 1, 2, 3, 4, 5].flatMap((k) => ([[FORK, k * 60], [WINDOW, k * 60 + 30]] as const).map(([half, deg]) => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return "M" + [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [x, -y])].map(([x, y]) => `${(x * c - y * s).toFixed(1)} ${(x * s + y * c).toFixed(1)}`).join("L") + "Z";
})).join("");

export function MotorArt({ r = 38 }: { r?: number }) {
  const C = useInk();
  return (
    <g>
      {C.shadow && <circle cx={1} cy={4} r={r} fill={C.ink} opacity={0.1} />}
      <g transform={`scale(${r / 46})`}>
        <circle r={45.6} fill="#2a1c14" />
        {/* the stator behind the bell: 36 copper coils on green insulation */}
        <g className="fine" fill="none">
          <circle r={24} stroke="#3c6b3d" strokeWidth={6} />
          <circle r={33.5} stroke="#a95a2c" strokeWidth={14} pathLength={36} strokeDasharray="0.74 0.26" />
          <circle r={33.5} stroke="#cf8450" strokeWidth={14} pathLength={36} strokeDasharray="0.26 0.74" strokeDashoffset={-0.24} />
        </g>
        <path d={BELL} fill="#d6b266" fillRule="evenodd" stroke={C.line ?? "#957536"} strokeWidth={C.line ? 1.4 : 0.9} />
        <g className="fine">
          {[45, 135, 225, 315].map((a) => <circle key={a} r={1.9} fill="#6d5423" transform={`rotate(${a}) translate(15.5 0)`} />)}
          <circle r={8.3} fill={SILVER} stroke={edge(SILVER)} strokeWidth={0.8} /><circle r={1.8} fill="#8b8d8f" />
        </g>
      </g>
    </g>
  );
}

const DRIVER: Record<string, { io: string; bus: string; screws: number }> = {
  "odrive-s1": { io: "#e4dfd3", bus: "#ece2c6", screws: 7 },
  "odrive-pro": { io: "#27324d", bus: "#27324d", screws: 6 },
};

/** The bus comes in on the left and goes on from the right. `node` is the CAN number shown on it. */
export function DriverArt({ id, node }: { id: string; node?: number }) {
  const d = DRIVER[id];
  const number = (y: number) => node !== undefined && <text className="t-node" y={y} textAnchor="middle" fontFamily={MONO} fontSize={14} fontWeight={500} fill={PRINT}>{node}</text>;
  if (!d) return ( // moteus: white plugs, a yellow power plug, gold rings in the corners
    <Pcb w={42} h={42} r={6} fill={BLACK} holes={[[-16.5, -16.5], [16.5, -16.5], [-16.5, 16.5], [16.5, 16.5]]} ring={GOLD}>
      {[-1, 1].map((s) => <Box key={s} x={s * 19} w={6} h={13} fill="#efeee8" />)}
      <g className="fine"><Box y={-17.5} w={20} h={6} fill="#efeee8" tiny /><Box x={0} y={17} w={14} h={8} fill="#e9b11f" tiny /></g>
      {number(4.5)}
    </Pcb>
  );
  return (
    <Pcb w={46} h={40} r={5} fill={BLACK}>
      <g className="fine">
        {[-1, 1].flatMap((a) => [-1, 1].map((b) => <g key={`${a}${b}`} transform={`translate(${a * 18.4} ${b * 15.4})`}><circle r={4} fill={GOLD} /><circle r={1.6} fill={HOLE} /></g>))}
        <g className="crowd">
          <Box x={-3} y={-16} w={21} h={6.5} fill={d.io} tiny /><Box x={-3} y={-15} w={16} h={1.6} r={0} fill={tone(d.io, -0.3)} tiny />
          <Box x={11} y={-17} w={5} h={5} fill={SILVER} tiny />
          {[-10.5, -3.5, 3.5, 10.5].map((x) => <circle key={x} cx={x} cy={7} r={2.6} fill={SILVER} stroke={edge(SILVER)} strokeWidth={0.5} />)}
        </g>
      </g>
      <Box y={15} w={28} h={9} r={1} fill="#2c9669" />
      <g className="fine">{Array.from({ length: d.screws }, (_, i) => <Screw key={i} x={(i - (d.screws - 1) / 2) * (25 / d.screws)} y={14.6} r={1.5} turn={i * 50} />)}</g>
      {[-1, 1].map((s) => <Box key={s} x={s * 21} w={6.5} h={13} fill={d.bus} />)}
      {number(2.5)}
    </Pcb>
  );
}

// ---------------------------------------------------------------- CAN boards

/** Transceiver boards, 96 wide. The logic wires land on the left, the bus leaves from the two screws (or holes) on the right. */
const CAN_BOARD: Record<string, { pcb: string; r?: number; ring?: string; holes?: [number, number][]; in: ReactNode; out: ReactNode; body: ReactNode; rim?: boolean }> = {
  "sn65-waveshare": {
    pcb: "#17386e", r: 2, in: <Pins x={-41} dy={5.5} fill={CHIP} pin={SILVER} />, out: <Terminal x={36} w={17} h={40} dy={6.5} fill="#3a74d2" />,
    body: <><Smd x={8} y={16.5} /><g className="fine"><Box x={23} w={5} h={12} fill={CHIP} tiny /><Box x={23} y={-3} w={2} h={2} r={0} fill={GOLD} tiny /><Box x={23} y={3} w={2} h={2} r={0} fill={GOLD} tiny /></g></>,
  },
  tja1051: {
    pcb: BLACK, r: 7, ring: GOLD, holes: [[-40, -15.5], [-40, 15.5]], rim: true, in: <Lands ring={GOLD} />, out: <Terminal x={36} w={15} h={30} dy={6.5} fill="#3fae6a" />,
    body: <g className="fine"><Box x={8} y={16} w={14} h={6} fill={SILVER} tiny /><Box x={8} y={16} w={9} h={2.6} r={0} fill="#e2a81f" tiny /></g>,
  },
  mcp2562fd: {
    pcb: "#0676a4", holes: [[-42, -16], [-42, 16]], in: <Lands />, out: <Terminal x={36} w={15} h={30} dy={6.5} fill="#2b2b2e" />,
    body: <><Smd x={2} y={16.5} /><Smd x={14} y={16.5} fill="#a98460" /></>,
  },
  "tja1050-module": {
    pcb: "#2074ac", r: 1, holes: [[42.5, -16], [42.5, 16]], in: <Lands />, out: <><Pad x={35.5} y={-6.5} /><Pad x={35.5} y={6.5} /></>,
    body: <><Smd x={8} y={-16.5} /><Smd x={-6} y={16.5} /><Smd x={8} y={16.5} fill="#a98460" /><Smd x={26} y={0} up /></>,
  },
};
function Lands({ ring }: { ring?: string }) { return <><Pad x={-41} y={-PITCH / 2} ring={ring} /><Pad x={-41} y={PITCH / 2} ring={ring} /></>; }

export function TransceiverArt({ id, label, bare }: { id: string; label?: string; bare?: boolean }) {
  if (bare) return <Chip w={40} h={26} legs={4} />;
  const b = CAN_BOARD[id];
  return (
    <Pcb w={96} h={44} r={b.r} fill={b.pcb} holes={b.holes} ring={b.ring}>
      {b.in}
      {label && <text className="t-row" x={-33} y={5} fontFamily={FONT} fontSize={14} fontWeight={500} fill={PRINT}>{label}</text>}
      {b.body}<Chip x={8} w={20} h={14} rim={b.rim} />{b.out}
    </Pcb>
  );
}

export function CanCtrlArt({ id, bare }: { id: string; bare?: boolean }) {
  const C = useInk(), corner = useCorner();
  if (id === "no-canctrl") return <rect x={-48} y={-22} width={96} height={44} rx={corner(6)} fill="none" stroke={C.line ?? "#8d8d88"} strokeWidth={1.25} strokeDasharray="5 4" />;
  if (bare) return <g><Chip x={-18} w={30} h={18} legs={7} /><Box x={13} w={14} h={10} fill="#e6e7e8" /><Chip x={38} w={16} h={16} legs={4} /></g>;
  // A controller alone. The transceiver is a separate board.
  if (id === "mcp2518fd") return (
    <Pcb w={64} h={44} r={3} fill="#0f7a3b">
      {[-26, 26].map((x) => [-1, 1].map((s) => <Pad key={`${x}${s}`} x={x} y={(s * PITCH) / 2} />))}
      <Chip x={-7} w={22} h={14} legs={7} /><Box x={12} w={8} h={11} fill={SILVER} /><Smd x={-7} y={16.5} /><Smd x={7} y={16.5} fill="#a98460" />
    </Pcb>
  );
  return (
    <Pcb w={96} h={44} r={1} fill="#1a72b4" holes={[[-43, -17.5], [-43, 17.5]]}>
      <Pins x={-41} dy={5.5} fill="#efcd2c" pin="#a88608" />
      <Chip x={-17} w={27} h={15} legs={7} />
      <Box x={7} w={9} h={24} r={4.5} fill={SILVER} />
      <Chip x={22} w={11} h={12} legs={4} /><Smd x={-22} y={16.5} /><Smd x={-9} y={16.5} fill="#a98460" />
      <Terminal x={41} w={13} h={32} dy={5.5} fill="#2459c7" />
    </Pcb>
  );
}

// ---------------------------------------------------------------- IMU boards

/** `quiet` is for the names of pads that stay empty. */
const IMU_BOARD: Record<string, { pcb: string; pad: string; quiet?: string; holes?: [number, number][]; ring?: string; body: ReactNode }> = {
  bno085: {
    pcb: BLACK, pad: GOLD, holes: [[15.5, -15.5], [15.5, 15.5]], ring: GOLD,
    body: <><Chip x={2} w={13} h={15} legs={0} rim /><Box x={17} w={8} h={13} fill="#5a5b60" /><Axes x={-2} y={18.5} /></>,
  },
  "sparkfun-bno086": {
    pcb: "#c5262d", pad: SILVER, quiet: "#fbe6e7", holes: [[16, -10], [16, 17]],
    body: <><Chip x={2} w={12} h={12} legs={0} /><Box x={2} y={-17} w={15} h={8} fill={CHIP} /><Box x={2} y={17} w={15} h={8} fill={CHIP} /><Smd x={15} y={3} up fill="#a98460" /></>,
  },
  icm42688: {
    pcb: "#2f6a2e", pad: GOLD, holes: [[15.5, 15.5]], ring: GOLD,
    body: <><Box x={5} y={-12} w={20} h={12} fill="#c9ab55" /><Chip x={5} y={6} w={11} h={10} legs={0} /><Axes x={-6} y={19} /></>,
  },
  bmi088: {
    pcb: BLACK, pad: SILVER,
    body: <><Chip x={2} y={-3} w={16} h={12} legs={0} rim /><g className="fine"><circle cx={16} cy={15} r={1.6} fill={PRINT} /><path d="M16 15V-15M16 15H-6M13.5 -13L16 -17L18.5 -13M-4 12.5L-8 15L-4 17.5" fill="none" stroke={PRINT} strokeWidth={1} /></g></>,
  },
};

export function ImuArt({ id }: { id: string }) {
  const b = IMU_BOARD[id];
  return (
    <Pcb w={44} h={44} fill={b.pcb} holes={b.holes} ring={b.ring}>
      {b.body}
      {[-1.5, -0.5, 0.5, 1.5].map((k) => <Pad key={k} x={-16} y={k * PITCH} ring={b.pad} />)}
    </Pcb>
  );
}

/** The IMU breakout with its pads in their real order; the pads in use show the Teensy pin they go to. */
export function ImuPinout({ id, header, to }: { id: string; header: { top?: string[]; bottom: string[] }; to: Record<string, string> }) {
  const C = useInk(), corner = useCorner(), b = IMU_BOARD[id];
  const W = 272, H = header.top ? 88 : 60, cy = 24;
  const row = (labels: string[], y: number, dir: 1 | -1) => {
    const step = (W - 8) / labels.length;
    return labels.map((l, i) => {
      const x = 4 + step * (i + 0.5), used = to[l];
      return (
        <g key={l} textAnchor="middle" fontSize={12}>
          <circle cx={x} cy={y} r={4} fill={used ? b.pad : HOLE} stroke={b.pad} strokeWidth={1.5} />
          <text x={x} y={y - dir * 14 + 4} fontFamily={FONT} fill={used ? PRINT : b.quiet ?? "#a9a9a3"}>{l}</text>
          {used && <text x={x} y={y + dir * 24 + 4} fontFamily={MONO} fontWeight={500} fill={C.ink}>{used}</text>}
        </g>
      );
    });
  };
  const top = header.top ? cy : 0;
  return (
    <svg viewBox={`0 0 ${W} ${top + H + 24}`} width="100%" role="img"
      aria-label={"IMU pads to Teensy pins: " + Object.entries(to).map(([k, v]) => `${k} to ${v}`).join(", ")}>
      <rect x={1} y={top} width={W - 2} height={H} rx={corner(8)} fill={b.pcb} />
      {header.top && row(header.top, top + 12, -1)}
      {row(header.bottom, top + H - 12, 1)}
    </svg>
  );
}

// ---------------------------------------------------------------- computers

/** 40-pin header along the top: the wires of a hub land in its fourth and fifth column. */
const Header40 = ({ y }: { y: number }) => (
  <g><Box x={-11} y={y} w={66} h={9} fill={CHIP} /><path className="fine" d={Array.from({ length: 13 }, (_, i) => `M${-41 + i * 5} ${y - 2}h0M${-41 + i * 5} ${y + 2}h0`).join("")} stroke={GOLD} strokeWidth={1.8} strokeLinecap="round" /></g>
);
/** A metal socket at the right edge, with what shows in its mouth. */
const Port = ({ y, h, mouth, n = 1 }: { y: number; h: number; mouth: string; n?: number }) => (
  <g><Box x={48} y={y} w={21} h={h} r={1.5} fill={SILVER} /><g className="fine">{Array.from({ length: n }, (_, i) => <Box key={i} x={55.6} y={y + (i - (n - 1) / 2) * (h / n)} w={3.4} h={h / n - 4} r={0.5} fill={mouth} tiny />)}</g></g>
);

/** Height of the USB socket the Teensy's cable goes into, and how far the sockets reach to the right. */
export const USB_AT: Record<string, number> = { pi4: -3.75, "jetson-orin-nano": 0.25 };
export const USB_X = 58.5;

export function HostArt({ id }: { id: string }) {
  if (id === "jetson-orin-nano") return (
    <Pcb w={112} h={86} fill={BLACK} holes={[[-51, -38], [-51, 38], [30, 38]]}>
      <Header40 y={-38} />
      {/* heatsink with its fan */}
      <Box x={-9} y={3} w={64} h={62} r={3} fill="#2c2c30" />
      <g className="fine" transform="translate(-9 3)">
        <circle r={27} fill="#101012" stroke="#55565b" strokeWidth={0.8} />
        <path d="M0 -10Q9 -14 8 -24" fill="none" stroke="#47484d" strokeWidth={6} />
        {[40, 80, 120, 160, 200, 240, 280, 320].map((a) => <path key={a} transform={`rotate(${a})`} d="M0 -10Q9 -14 8 -24" fill="none" stroke="#47484d" strokeWidth={6} />)}
        <circle r={10} fill="#2c2c30" stroke="#6b6c71" strokeWidth={0.8} />
      </g>
      <Port y={-24} h={17} mouth={CHIP} /><Port y={-4} h={17} mouth={CHIP} n={2} /><Port y={16} h={17} mouth={CHIP} n={2} /><Port y={34} h={11} mouth={CHIP} />
    </Pcb>
  );
  return (
    <Pcb w={112} h={76} r={5} fill="#1c8f68" holes={[[-50.5, -32], [27.5, -32], [-50.5, 32], [27.5, 32]]} ring="#ebc84a">
      <Header40 y={-29.6} />
      <Box x={-40} y={-13} w={13} h={13} r={1.5} fill={SILVER} />
      <Box x={-16} y={0} w={24} h={24} r={1.5} fill={SILVER} /><g className="fine"><Box x={-16} y={0} w={17} h={17} r={1} fill="#e0e2e3" tiny /></g>
      <Chip x={11} y={2} w={16} h={21} legs={0} /><g className="fine"><Box x={28} y={3} w={8} h={8} fill={CHIP} tiny /><Box x={-53.5} y={9} w={4} h={22} fill="#e8e0cc" tiny /><Box x={5} y={27} w={4} h={17} fill="#e8e0cc" tiny /></g>
      <Box x={-39} y={36} w={11} h={7} fill={SILVER} /><g className="fine"><Box x={-22} y={36.5} w={9} h={5} fill={GOLD} tiny /><Box x={-8} y={36.5} w={9} h={5} fill={GOLD} tiny /></g><Box x={16} y={34} w={9} h={11} fill={CHIP} />
      <Port y={-21} h={19} mouth={CHIP} /><Port y={1} h={19} mouth="#2f86d8" n={2} /><Port y={23} h={19} mouth={CHIP} n={2} />
    </Pcb>
  );
}

/** Pin pitch on the drawn boards. Rows of the diagram sit on this grid so every wire ends in a hole. */
export const PITCH = 11;

/** Teensy 4.1, stretched to match the rows of the diagram. Holes start 11.5 from each end, so give `h` as 23 + a multiple of PITCH.
 *  The big chip and the card slot sit where the pin numbers leave room: `x`, `chip` and `card` from the top left corner. */
export function TeensyArt({ w, h, x, chip, card, size = 34 }: { w: number; h: number; x: number; chip: number; card: number; size?: number }) {
  const pads = Math.floor((h - 23) / PITCH) + 1, k = size / 34;
  return (
    <g transform={`translate(${w / 2} ${h / 2})`}>
      <Pcb w={w} h={h} r={3} fill="#0c6a36">
        {Array.from({ length: pads }, (_, i) => [-1, 1].map((s) => <Pad key={`${i}${s}`} x={s * (w / 2 - 6)} y={(i - (pads - 1) / 2) * PITCH} ring={GOLD} />))}
      </Pcb>
      <g transform={`translate(0 ${-h / 2}) scale(${k ** 0.6})`}><Box y={2} w={28} h={21} r={2} fill={SILVER} /><path className="fine" d="M-14 -5H14M-7 -1V5M7 -1V5" stroke={edge(SILVER)} strokeWidth={1.4} /></g>
      <g transform={`translate(${x - w / 2} ${-h / 2})`}>
        <Chip y={chip} w={size} h={size} legs={0} />
        <g transform={`translate(0 ${chip}) scale(${k})`}>
          <path className="fine" d="M-8 -5H10M-8 0H4M-8 5H8" stroke="#a7a8ac" strokeWidth={1.2} />
          <g className="fine"><Box x={-10} y={-29} w={10} h={10} fill={CHIP} tiny /><Smd x={6} y={-29} up fill="#a98460" /></g>
          <Box x={-10} y={26} w={7} h={10} fill={SILVER} />
          {/* the program button */}
          <Box x={7} y={26} w={15} h={11} r={1.5} fill={SILVER} /><g className="fine"><Box x={7} y={26} w={8} h={6} r={3} fill="#e8bd4c" tiny /></g>
        </g>
        {/* the card slot: a bare metal shell with a small window, its contacts at the outer end */}
        <g transform={`translate(0 ${card}) scale(${k})`}>
          <path className="fine" d={[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `M${i * 3.6 - 12.6} 14V18.5`).join("")} stroke={SILVER} strokeWidth={1.8} />
          <Box w={33} h={29} r={1.5} fill={SILVER} />
          <g className="fine"><Box x={-7} y={-9.5} w={3} h={5} r={0} fill={HOLE} tiny /></g>
        </g>
      </g>
    </g>
  );
}

/** 120 Ω terminating resistor, standing across the pair: brown, red, brown and gold on a tan body. */
const BANDS = [["#6b3d1e", -6], ["#c8322b", -2.2], ["#6b3d1e", 1.6], ["#c39a35", 6]] as const;
export function Resistor({ missing }: { missing?: boolean }) {
  const C = useInk(), corner = useCorner();
  if (missing) return (
    <g>
      <circle r={9} fill={C.white} stroke={C.fault} strokeWidth={1.5} strokeDasharray="3 2" />
      <text y={5} textAnchor="middle" fontFamily={FONT} fontSize={13} fontWeight={600} fill={C.fault}>!</text>
    </g>
  );
  return (
    <g>
      <path d="M0 -15V15" stroke={edge(SILVER)} strokeWidth={1.5} />
      <rect x={-4.5} y={-10} width={9} height={20} rx={corner(3.5)} fill="#dcc094" stroke={C.line ?? "#9d8459"} strokeWidth={0.8} />
      <g className="fine">{BANDS.map(([c, y]) => <path key={y} d={`M-4 ${y}H4`} stroke={c} strokeWidth={2} />)}</g>
    </g>
  );
}

/** Twisted pair along a polyline: H and L cross every half twist, as they should on the robot. A gap in the colour of the sheet
 *  keeps it readable where it crosses a motor. */
export function TwistedPair({ pts }: { pts: [number, number][] }) {
  const C = useInk();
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
      <path className="gap" d={strands.join("")} stroke="var(--sheet, #fff)" strokeWidth={6.6} strokeLinecap="butt" />
      <path d={strands[0]} stroke={C.orangeDark} />
      <path d={strands[1]} stroke={C.orange} />
    </g>
  );
}

/** Small picture of a part for lists. */
export function Thumb({ p }: { p: Part }) {
  const [vw, art] = ((): [number, ReactNode] => {
    switch (p.role) {
      case "controller": return [128, <g transform="rotate(-90) translate(-20 -56)"><TeensyArt w={40} h={111} x={20} chip={46} card={91} size={22} /></g>];
      case "transceiver": return [108, <TransceiverArt id={p.id} />];
      case "canctrl": return [108, <CanCtrlArt id={p.id} />];
      case "imu": return [60, <ImuArt id={p.id} />];
      case "host": return [128, <HostArt id={p.id} />];
      case "driver": return [64, <DriverArt id={p.id} />];
      case "motor": return [106, <MotorArt />];
    }
  })();
  const vh = vw * 0.75;
  return <svg className="wr-thumb" viewBox={`${-vw / 2} ${-vh / 2} ${vw} ${vh}`} aria-hidden>{art}</svg>;
}
