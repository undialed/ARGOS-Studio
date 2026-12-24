// Turns a build setup + chosen parts into a pin map, wire list, CAN node table and checks.
// Connections are stored by role ("bus 2's transceiver RX"), so swapping a part re-derives every pin.
import { part, Part, Role } from "./library";

export type SetupId = "bench" | "full-modules" | "full-hub";
export type Leg = "FL" | "FR" | "RL" | "RR";
export type JointName = "ab/ad" | "hip" | "knee";

export type Setup = {
  id: SetupId; name: string; short: string; summary: string;
  legs: Leg[];
  chain: JointName[];          // order along each bus, controller end first
  hub: boolean;                // CAN hub PCB: transceivers + 4th controller are on the board
  imu: boolean;
  roles: Role[];               // which part slots can be swapped in this setup
};

export const SETUPS: Setup[] = [
  {
    id: "bench", name: "Bench · hip + knee", short: "Bench",
    summary: "Front-left hip and knee on one bus, Teensy through a loose transceiver. What's on your bench now.",
    legs: ["FL"], chain: ["hip", "knee"], hub: false, imu: false,
    roles: ["controller", "transceiver", "host", "driver", "motor"],
  },
  {
    id: "full-modules", name: "Full robot · loose modules", short: "Modules",
    summary: "12 joints on 4 buses, chained ab/ad → knee → hip, with loose transceivers and an add-on 4th controller.",
    legs: ["FL", "FR", "RL", "RR"], chain: ["ab/ad", "knee", "hip"], hub: false, imu: true,
    roles: ["controller", "transceiver", "canctrl", "imu", "host", "driver", "motor"],
  },
  {
    id: "full-hub", name: "Full robot · CAN hub PCB", short: "Hub PCB",
    summary: "Same 12 joints, with the hub board carrying the transceivers, the 4th controller and the Pi socket.",
    legs: ["FL", "FR", "RL", "RR"], chain: ["ab/ad", "knee", "hip"], hub: true, imu: true,
    roles: ["imu", "host", "driver", "motor"],
  },
];
export const setup = (id: SetupId) => SETUPS.find((s) => s.id === id)!;

export type Picks = Partial<Record<Role, string>>;
export const DEFAULT_PICKS: Record<SetupId, Picks> = {
  bench: { controller: "teensy41", transceiver: "sn65-waveshare", host: "pi4", driver: "odrive-s1", motor: "eagle8308" },
  "full-modules": { controller: "teensy41", transceiver: "sn65-waveshare", canctrl: "mcp2518fd", imu: "bno085", host: "pi4", driver: "odrive-s1", motor: "eagle8308" },
  "full-hub": { imu: "bno085", host: "pi4", driver: "odrive-s1", motor: "eagle8308" },
};
// Parts the hub board fixes
const HUB_FIXED: Picks = { controller: "teensy41", transceiver: "tja1051", canctrl: "mcp2518fd" };

export type Kind = "can" | "canbus" | "spi" | "i2c" | "uart" | "gpio" | "power" | "gnd" | "usb" | "motor";
export type PinRow = { pin: string; fn: string; to: string; kind: Kind; group: string; conflict?: boolean };
export type Wire = { id: string; from: string; to: string; kind: Kind; note?: string; group: string };
export type NodeRow = { leg: Leg; joint: JointName; bus: string; node: number; from: string; to: string; term: boolean };
export type Check = { level: "error" | "warn" | "info" | "ok"; text: string; role?: Role };
export type Bus = {
  leg: Leg; name: string; fd: boolean; via: "native" | "spi" | "shared";
  transceiver: Part | null; canctrl: Part | null; nodes: NodeRow[]; ends: [string, string];
};
export type Resolved = {
  setup: Setup; parts: Record<Role, Part | null>;
  pins: PinRow[]; wires: Wire[]; nodes: NodeRow[]; buses: Bus[]; checks: Check[];
  load3v3: number; budget3v3: number;
};

const LEG_INDEX: Record<Leg, number> = { FL: 0, FR: 1, RL: 2, RR: 3 };
const JOINT_OFFSET: Record<JointName, number> = { "ab/ad": 0, hip: 1, knee: 2 };
const LEG_NAME: Record<Leg, string> = { FL: "front-left", FR: "front-right", RL: "rear-left", RR: "rear-right" };
/** node = 3 × leg + (ab/ad 0, hip 1, knee 2): bench hip 1 / knee 2 drop into FL unchanged. */
export const nodeId = (leg: Leg, j: JointName) => 3 * LEG_INDEX[leg] + JOINT_OFFSET[j];

export function resolve(setupId: SetupId, picks: Picks): Resolved {
  const s = setup(setupId);
  const pick = (r: Role): Part | null => {
    const id = (s.hub ? HUB_FIXED[r] : undefined) ?? picks[r] ?? DEFAULT_PICKS[setupId][r];
    return id ? part(id) : null;
  };
  const parts = {
    controller: pick("controller"), transceiver: pick("transceiver"), canctrl: s.legs.length > 3 ? pick("canctrl") : null,
    imu: s.imu ? pick("imu") : null, host: pick("host"), driver: pick("driver"), motor: pick("motor"),
  } as Record<Role, Part | null>;

  const ctl = parts.controller!.controller!;
  const drv = parts.driver!.driver!;
  const pins: PinRow[] = [];
  const wires: Wire[] = [];
  const checks: Check[] = [];
  const used = new Map<string, PinRow>();
  const C = parts.controller!.name;

  const use = (pin: string, fn: string, to: string, kind: Kind, group: string) => {
    const row: PinRow = { pin, fn, to, kind, group };
    const prev = used.get(pin);
    if (prev) {
      prev.conflict = row.conflict = true;
      checks.push({ level: "error", text: `${C} pin ${pin} is used twice: ${prev.fn} and ${fn}.` });
    } else used.set(pin, row);
    pins.push(row);
  };
  const spare = [...ctl.spare];
  /** Each optional signal has a home pin (as on the wiring sheets), so swapping one part never
   *  moves unrelated wires. Falls back to the next free spare pin. */
  const takeSpare = (prefer: string) => {
    if (!used.has(prefer) && spare.includes(prefer)) { spare.splice(spare.indexOf(prefer), 1); return prefer; }
    while (spare.length && used.has(spare[0])) spare.shift();
    return spare.shift() ?? "?";
  };
  const wire = (id: string, from: string, to: string, kind: Kind, group: string, note?: string) =>
    wires.push({ id, from, to, kind, group, note });

  // ---------------- CAN buses
  const buses: Bus[] = [];
  const nodes: NodeRow[] = [];
  let spiUsed = false;
  s.legs.forEach((leg, i) => {
    let via: Bus["via"] = "native";
    let port = ctl.can[i];
    let cc: Part | null = null;
    if (!port) {
      cc = parts.canctrl;
      if (!cc || cc.canctrl!.kind === "none") { via = "shared"; port = ctl.can[ctl.can.length - 1]; }
      else via = "spi";
    }
    const usesOwnTransceiver = !(via === "spi" && cc?.canctrl?.integratedTransceiver);
    const tr = via === "shared" ? null : usesOwnTransceiver ? parts.transceiver : null;
    const fd = via === "spi" ? cc!.canctrl!.fd && (tr ? tr.transceiver!.fd : false) : port.fd && (tr ? tr.transceiver!.fd : false);
    const busName = via === "spi" ? "CAN4 · SPI" : port.name;
    const g = `${leg} · ${busName}`;
    const tLabel = s.hub ? `Hub ${["J7", "J8", "J9", "J10"][i]} "${leg} LEG"` : via === "shared" ? `(shared with ${s.legs[i - 1]})` : `T${i + 1} ${tr ? tr.name : cc!.canctrl!.integratedTransceiver!.name}`;

    if (via === "native") {
      const t = tr!.transceiver!;
      use(port.tx, `${port.name} TX`, `${s.hub ? `hub U${4 + i}` : `T${i + 1}`} ${t.pins.tx}`, "can", g);
      use(port.rx, `${port.name} RX`, `${s.hub ? `hub U${4 + i}` : `T${i + 1}`} ${t.pins.rx}`, "can", g);
      if (port.note) checks.push({ level: "info", text: `${port.name} on pins ${port.tx}/${port.rx} ${port.note}.` });
      if (!s.hub) {
        wire(`L${i + 1}a`, `${C} pin ${port.tx} (${port.name} TX)`, `T${i + 1} ${t.pins.tx}`, "can", g, i === 0 ? "TX to TX, not crossed" : undefined);
        wire(`L${i + 1}b`, `${C} pin ${port.rx} (${port.name} RX)`, `T${i + 1} ${t.pins.rx}`, "can", g);
        wire(`L${i + 1}c`, t.vccV === 3.3 ? `${C} 3.3V` : "5 V supply", `T${i + 1} ${t.pins.vcc}`, "power", g, t.vccV === 3.3 ? "never 5 V" : undefined);
        if (t.pins.vio) wire(`L${i + 1}d`, `${C} 3.3V`, `T${i + 1} ${t.pins.vio}`, "power", g, "logic level reference");
        wire(`L${i + 1}e`, `${C} GND`, `T${i + 1} ${t.pins.gnd}`, "gnd", g);
      }
    } else if (via === "spi") {
      const p = cc!.canctrl!.pins!;
      const intPin = takeSpare("9");
      if (!spiUsed) {
        use(ctl.spi.cs, "SPI0 CS", `${cc!.name} ${p.cs}`, "spi", g);
        use(ctl.spi.mosi, "SPI0 MOSI", `${cc!.name} ${p.si}`, "spi", g);
        use(ctl.spi.miso, "SPI0 MISO", `${cc!.name} ${p.so}`, "spi", g);
        use(ctl.spi.sck, "SPI0 SCK", `${cc!.name} ${p.sck}`, "spi", g);
        spiUsed = true;
      }
      use(intPin, "CAN4 INT", `${cc!.name} ${p.int}`, "gpio", g);
      if (!s.hub) {
        wire("S1", `${C} pin ${ctl.spi.cs} / ${ctl.spi.mosi} / ${ctl.spi.miso} / ${ctl.spi.sck}`, `${cc!.name} ${p.cs} / ${p.si} / ${p.so} / ${p.sck}`, "spi", g, "4 wires, keep under ~15 cm");
        wire("S2", `${C} pin ${intPin}`, `${cc!.name} ${p.int}`, "gpio", g, "RX interrupt, 10k pull-up");
        wire("S3", cc!.canctrl!.logicV === 5 ? "5 V supply" : `${C} 3.3V`, `${cc!.name} VDD`, "power", g);
        if (tr) wire("S4", `${cc!.name} TXCAN / RXCAN`, `T${i + 1} ${tr.transceiver!.pins.tx} / ${tr.transceiver!.pins.rx}`, "can", g, "TX to TX, RX to RX");
        if (tr) wire("S5", tr.transceiver!.vccV === 3.3 ? `${C} 3.3V` : "5 V supply", `T${i + 1} ${tr.transceiver!.pins.vcc}`, "power", g, tr.transceiver!.vccV === 3.3 ? "never 5 V" : undefined);
        if (tr?.transceiver!.pins.vio) wire("S6", `${C} 3.3V`, `T${i + 1} ${tr.transceiver!.pins.vio}`, "power", g, "logic level reference");
        if (tr) wire("S7", `${C} GND`, `T${i + 1} ${tr.transceiver!.pins.gnd}`, "gnd", g);
        wire("S8", `${C} GND`, `${cc!.name} GND`, "gnd", g);
      }
    }

    // chain along the leg
    const chainNodes: NodeRow[] = s.chain.map((j, k) => ({
      leg, joint: j, bus: busName, node: nodeId(leg, j),
      from: k === 0 ? (s.hub ? tLabel : via === "shared" ? `${s.legs[i - 1]} ${s.chain[s.chain.length - 1]} ${drv.portOut}` : `T${i + 1}`) : `${s.chain[k - 1]} ${drv.portOut}`,
      to: k === s.chain.length - 1 ? "end of bus" : `${s.chain[k + 1]} ${drv.portIn}`,
      term: k === s.chain.length - 1,
    }));
    nodes.push(...chainNodes);
    if (via === "shared") {
      // the bus now runs on into this leg: the previous leg's far end is no longer the end
      const prev = buses[i - 1], last = prev.nodes[prev.nodes.length - 1];
      last.term = false;
      last.to = `${leg} ${s.chain[0]} ${drv.portIn}`;
      prev.ends[1] = `${leg} ${s.chain[s.chain.length - 1]}: ${drv.termination}`;
    }

    if (via !== "shared") {
      const first = s.chain[0];
      wire(`C${i + 1}.1`, s.hub ? tLabel : `T${i + 1} ${tr ? `${tr.transceiver!.pins.h} / ${tr.transceiver!.pins.l} / ${tr.transceiver!.pins.gnd}` : "CANH / CANL / GND"}`,
        `${leg} ${first} ${parts.driver!.name} ${drv.portIn}`, "canbus", g,
        `${drv.connector}: ${drv.pins.h}, ${drv.pins.l}, ${drv.pins.gnd}${drv.pins.aux ? `, ${drv.pins.aux.split(" ")[0]} empty` : ""}. Twist H/L.`);
    }
    else {
      const prevLeg = s.legs[i - 1], last = s.chain[s.chain.length - 1];
      wire(`C${i + 1}.1`, `${prevLeg} ${last} ${parts.driver!.name} ${drv.portOut}`, `${leg} ${s.chain[0]} ${parts.driver!.name} ${drv.portIn}`, "canbus", g,
        `bus continues from ${prevLeg}: same ${drv.connector} cable, pin 1 to pin 1. Turn the ${prevLeg} ${last}'s 120 Ω off.`);
    }
    for (let k = 1; k < s.chain.length; k++)
      wire(`C${i + 1}.${k + 1}`, `${leg} ${s.chain[k - 1]} ${drv.portOut}`, `${leg} ${s.chain[k]} ${drv.portIn}`, "canbus", g,
        k === s.chain.length - 1 && s.chain.length > 2 ? "crosses the knee and hip axes: leave a service loop" : "pin 1 to pin 1, no T-branches");

    const boardEnd = s.hub ? `hub JP${i + 2} bridged` : via === "shared" ? "(shared)" : tr ? (tr.transceiver!.onboard120 ? `${tr.name} on-board 120 Ω` : "MISSING") : cc!.canctrl!.integratedTransceiver!.onboard120 ? "module's 120 Ω" : "MISSING";
    buses.push({ leg, name: busName, fd, via, transceiver: tr, canctrl: via === "spi" ? cc : null, nodes: chainNodes, ends: [boardEnd, `${leg} ${s.chain[s.chain.length - 1]}: ${drv.termination}`] });

    // ---- per-bus checks
    if (via === "shared") {
      checks.push({ level: "warn", role: "canctrl", text: `${LEG_NAME[leg].replace(/^./, (c) => c.toUpperCase())} has no CAN controller of its own: it shares ${port.name} with ${LEG_NAME[s.legs[i - 1]]} (${2 * s.chain.length} drivers on one bus, about half the loop rate). Daisy-chain from the ${s.legs[i - 1]} ${s.chain[s.chain.length - 1]} and move that bus's 120 Ω to the ${leg} ${s.chain[s.chain.length - 1]}.` });
    }
    if (boardEnd === "MISSING")
      checks.push({ level: "warn", role: "transceiver", text: `${leg} bus has no 120 Ω at the controller end: ${tr?.name ?? cc?.name} has none fitted. Add a 120 Ω across CANH–CANL there.` });
    const rxV = via === "spi" ? (cc!.canctrl!.integratedTransceiver?.rxOutV ?? cc!.canctrl!.logicV ?? 3.3) : tr?.transceiver!.rxOutV ?? 3.3;
    if (rxV > ctl.logicV && !ctl.fiveVTolerant)
      checks.push({ level: "error", role: via === "spi" ? "canctrl" : "transceiver", text: `${via === "spi" ? cc!.name : tr!.name} drives ${rxV} V logic into ${C} pins, which are 3.3 V only and not 5 V tolerant. Use a 3.3 V part, or a level shifter.` });
    if (via === "spi" && tr && tr.transceiver!.rxOutV > (cc!.canctrl!.logicV ?? 3.3))
      checks.push({ level: "error", role: "transceiver", text: `T${i + 1} ${tr.name} drives ${tr.transceiver!.rxOutV} V into the ${cc!.name} RXCAN pin, which runs at ${cc!.canctrl!.logicV ?? 3.3} V. Use a 3.3 V transceiver there.` });
    if (drv.requiresFd && !fd && via !== "shared")
      checks.push({ level: "error", role: "driver", text: `${parts.driver!.name} needs CAN FD, but the ${leg} bus (${busName}${tr ? ` via ${tr.name}` : ""}) is classic CAN only.` });
  });
  if (s.legs.length > ctl.can.length && parts.canctrl?.canctrl?.kind === "spi" && !s.hub)
    checks.push({ level: "info", text: `${C} has ${ctl.can.length} CAN controllers, so the ${LEG_NAME[s.legs[ctl.can.length]]} bus runs through ${parts.canctrl.name} on SPI.` });

  // ---------------- IMU
  if (parts.imu) {
    const im = parts.imu.imu!;
    const g = "IMU";
    use(ctl.i2c.sda, "I²C SDA", `${parts.imu.name} ${im.pins.sda}`, "i2c", g);
    use(ctl.i2c.scl, "I²C SCL", `${parts.imu.name} ${im.pins.scl}`, "i2c", g);
    let intPin = "", rstPin = "";
    if (im.pins.int) { intPin = takeSpare("2"); use(intPin, "IMU INT", `${parts.imu.name} ${im.pins.int}`, "gpio", g); }
    if (im.pins.rst) { rstPin = takeSpare("3"); use(rstPin, "IMU RST", `${parts.imu.name} ${im.pins.rst}`, "gpio", g); }
    const where = s.hub ? "Hub J6 Qwiic" : `${C}`;
    wire("I1", `${where} ${s.hub ? "SDA" : `pin ${ctl.i2c.sda}`}`, `${parts.imu.name} ${im.pins.sda}`, "i2c", g, s.hub ? "Qwiic cable; 4.7k pull-ups are on the hub" : `400 kHz${im.pullups ? `. ${im.pullups}` : ""}`);
    wire("I2", `${where} ${s.hub ? "SCL" : `pin ${ctl.i2c.scl}`}`, `${parts.imu.name} ${im.pins.scl}`, "i2c", g);
    wire("I3", `${where} 3.3V`, `${parts.imu.name} ${im.pins.vin}`, "power", g);
    wire("I4", `${where} GND`, `${parts.imu.name} ${im.pins.gnd}`, "gnd", g);
    if (intPin) wire("I5", `${s.hub ? "Hub J5" : C} pin ${intPin}`, `${parts.imu.name} ${im.pins.int}`, "gpio", g, im.intNote ?? "optional");
    if (rstPin) wire("I6", `${s.hub ? "Hub J5" : C} pin ${rstPin}`, `${parts.imu.name} ${im.pins.rst}`, "gpio", g, im.rstNote ?? "optional");
    if (s.hub && im.needsInt) checks.push({ level: "info", role: "imu", text: `The Qwiic cable has no INT or RST. Run two more wires from hub J5: pin ${intPin} to ${im.pins.int}, pin ${rstPin} to ${im.pins.rst}.` });
    checks.push({ level: "info", role: "imu", text: `${parts.imu.name} at I²C address ${im.addr}. Mount it rigidly near the body's centre, axes square to the chassis.` });
  }

  // ---------------- host computer
  if (parts.host) {
    const h = parts.host.host!;
    const g = "Host";
    const link = s.hub && h.links.includes("uart") && parts.host.id === "pi4" ? "uart" : "usb";
    if (link === "uart") {
      use(ctl.uart.rx, `${ctl.uart.name} RX`, `${parts.host.name} ${h.uart!.tx}`, "uart", g);
      use(ctl.uart.tx, `${ctl.uart.name} TX`, `${parts.host.name} ${h.uart!.rx}`, "uart", g);
      wire("H1", `${parts.host.name} ${h.uart!.where}`, "Hub Pi socket (stacked)", "uart", g, "TX → pin 7, RX ← pin 8, both 3.3 V. SW1 OFF unless the hub powers the Pi.");
    } else {
      wire("H1", `${parts.host.name} USB`, `${C} USB`, "usb", g, s.hub ? "USB serial" : "USB serial, as on the bench");
      if (s.hub && parts.host.id !== "pi4") checks.push({ level: "info", role: "host", text: `${parts.host.name} doesn't fit the hub's Pi socket, so it talks to the Teensy over USB.` });
    }
  }
  pins.push({ pin: "3.3V", fn: "3.3 V out", to: ["transceivers", parts.imu && "IMU", buses.some((b) => b.via === "spi") && "4th controller"].filter(Boolean).join(", "), kind: "power", group: "Power" });
  pins.push({ pin: "GND", fn: "Ground", to: "every module, star point at battery −", kind: "gnd", group: "Power" });
  pins.push({ pin: "VIN", fn: "5 V in", to: s.hub ? "hub 5 V buck" : "USB from the host (or a 5 V buck)", kind: "power", group: "Power" });

  // ---------------- power wiring (motor current never passes through the logic)
  const nJ = s.legs.length * s.chain.length;
  const drvName = parts.driver!.name;
  s.legs.forEach((leg, i) => {
    if (s.legs.length > 1) wire(`B${i + 1}`, "DC+ bus", `${leg} leg fuse → branch`, "power", "Power", "12 AWG + 30 A blade fuse suggested (3 × 10 A dc limit)");
  });
  wire("P", s.legs.length > 1 ? "Leg branch DC+ / DC−" : "Battery + / −", `each ${drvName} DC+ / DC− (×${nJ})`, "power", "Power", "one pair per driver, 14 AWG suggested. Never daisy-chain power through a driver.");
  wire("M", `each ${drvName} A / B / C`, `its ${parts.motor!.name} phases (×${nJ})`, "motor", "Power", "any order; recalibrate if you swap two");
  wire("G", `${C} GND`, "battery − (star point)", "gnd", "Power", "the only place logic ground meets battery ground");
  if (s.hub) wire("H0", "Battery (own light branch)", "Hub J1 (1 = −, 2 = +)", "power", "Power", "hub draws ≤ 1.2 A; input protection assumes ≤ 33.6 V");

  // ---------------- global checks
  const load = (["transceiver", "canctrl", "imu"] as Role[]).reduce((a, r) => {
    const p = parts[r];
    if (!p?.mA3v3 || s.hub) return a;
    const n = r === "transceiver" ? buses.filter((b) => b.transceiver).length : 1;
    const powered3v3 = r !== "transceiver" || p.transceiver!.vccV === 3.3 || !!p.transceiver!.pins.vio;
    return a + (powered3v3 ? p.mA3v3 * n : 0);
  }, 0);
  if (!s.hub) {
    if (load > ctl.budget3v3) checks.push({ level: "error", text: `About ${load} mA on the ${C} 3.3 V pin, over its ~${ctl.budget3v3} mA.` });
    else checks.push({ level: "ok", text: `About ${load} mA on the ${C} 3.3 V pin (of ~${ctl.budget3v3} mA). Rough figures.` });
  }
  const needs5v = !s.hub && buses.some((b) => b.transceiver && b.transceiver.transceiver!.vccV === 5);
  if (needs5v) checks.push({ level: "warn", role: "transceiver", text: `${parts.transceiver!.name} needs a 5 V supply on VCC; the Teensy only gives 3.3 V. Feed it from VIN / a 5 V buck.` });
  for (const r of Object.keys(parts) as Role[]) {
    const p = parts[r];
    if (p && !p.verified && s.roles.includes(r)) checks.push({ level: "warn", role: r, text: `${p.name}: pin data not checked against its datasheet yet. Verify before wiring.` });
  }
  checks.push({ level: "info", text: "Power off, every bus should read about 60 Ω between CAN_H and CAN_L. 120 Ω means a terminator is missing; 40 Ω means a third one is on." });
  if (!checks.some((c) => c.level === "error")) checks.unshift({ level: "ok", text: "No pin conflicts. Every pin is used once." });

  // per-bus checks can repeat word for word (same part on every bus): keep one of each
  const seen = new Set<string>();
  const unique = checks.filter((c) => (seen.has(c.text) ? false : (seen.add(c.text), true)));
  checks.length = 0; checks.push(...unique);
  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  checks.sort((a, b) => order[a.level] - order[b.level]);
  return { setup: s, parts, pins, wires, nodes, buses, checks, load3v3: load, budget3v3: ctl.budget3v3 };
}

// ---------------------------------------------------------------- diff (for the swap preview)
export type Change<T> = { kind: "added" | "removed" | "changed"; before?: T; after?: T };
export function diff(a: Resolved, b: Resolved) {
  const pinKey = (p: PinRow) => p.pin;
  const pinsA = new Map(a.pins.map((p) => [pinKey(p), p])), pinsB = new Map(b.pins.map((p) => [pinKey(p), p]));
  const pins: Change<PinRow>[] = [];
  for (const [k, p] of pinsB) {
    const q = pinsA.get(k);
    if (!q) pins.push({ kind: "added", after: p });
    else if (q.fn !== p.fn || q.to !== p.to) pins.push({ kind: "changed", before: q, after: p });
  }
  for (const [k, q] of pinsA) if (!pinsB.has(k)) pins.push({ kind: "removed", before: q });
  const wA = new Map(a.wires.map((w) => [w.id, w])), wB = new Map(b.wires.map((w) => [w.id, w]));
  const wires: Change<Wire>[] = [];
  for (const [k, w] of wB) {
    const v = wA.get(k);
    if (!v) wires.push({ kind: "added", after: w });
    else if (v.from !== w.from || v.to !== w.to || v.note !== w.note) wires.push({ kind: "changed", before: v, after: w });
  }
  for (const [k, v] of wA) if (!wB.has(k)) wires.push({ kind: "removed", before: v });
  const issues = (r: Resolved) => new Set(r.checks.filter((c) => c.level === "error" || c.level === "warn").map((c) => c.text));
  const ia = issues(a), ib = issues(b);
  return {
    pins, wires,
    newIssues: b.checks.filter((c) => (c.level === "error" || c.level === "warn") && !ia.has(c.text)),
    fixed: a.checks.filter((c) => (c.level === "error" || c.level === "warn") && !ib.has(c.text)),
  };
}
