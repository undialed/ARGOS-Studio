import { PARAMS } from "../robot/params.gen";
export const ids = [PARAMS.joints.hip.node, PARAMS.joints.knee.node] as const;
export const modes = [
  "idle",
  "home",
  "stand",
  "lower",
  "standing",
  "walk",
  "stroke",
  "watch",
  "test",
  "move",
  "holding",
] as const;
export type Mode = (typeof modes)[number];
export type Disarm = "none" | "pending" | "failed" | "confirmed";
export type Joint = {
  id: number;
  state: number;
  errors: number;
  cmd: number;
  pos: number;
  vel: number;
  iq: number;
  busV: number;
  heartbeatFresh: boolean;
  encoderFresh: boolean;
  disarm: Disarm;
};
export type Frame = {
  type: "T";
  ms: number;
  mode: Mode;
  homed: boolean;
  standing: boolean;
  actionSeq: number;
  steadyWalk: boolean;
  gainsValid: boolean;
  overruns: number;
  joints: Joint[];
};
export type Gains = { id: number; valid: boolean; pos: number; vel: number; velInt: number };
export type Command =
  | ["HELLO" | "HB" | "i" | "x" | "s" | "?" | "f" | "GAINS" | "L" | "S" | "R" | "COMMIT" | "START" | "UPDATE"]
  | ["BEGIN", number, number, number]
  | ["P", number, string, string]
  | ["BASELINE", number, number, number]
  | ["GAIN", number, number, number, number]
  | ["STEP", number, number];
export type EventLine = { type: "EV"; seq: number; kind: string; detail: string };
export type Sample = { type: "D"; seq: number; id: number; us: number; cmd: number; pos: number };
export type OK = { type: "OK"; seq: number } & (
  | { kind: "ack" }
  | { kind: "HELLO"; version: number; ids: number[] }
  | { kind: "GAINS"; gains: Gains[] }
  | { kind: "STATUS"; mode: Mode; homed: boolean; hip: boolean; knee: boolean }
  | { kind: "FOOT"; x: number; y: number }
);
export type Message =
  | Frame
  | OK
  | EventLine
  | Sample
  | { type: "END"; seq: number; count: number }
  | { type: "ERR"; seq: number; reason: string };

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid protocol line");
}
export const uint = (s: string) => /^\d+$/.test(s) && +s <= 4294967295;
export const real = (s: string) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s) && s.replace(/\D/g, "").length <= 12;
// A leading zero counts towards the protocol's 12 digits. Omit it only when needed.
export function decimal(value: number) {
  const raw = String(value);
  const fixed = raw.includes("e-") ? value.toFixed(12).replace(/0+$/, "") : raw;
  if (Number(fixed) !== value) return raw;
  return fixed.replace(/^(-?)0(?=\.\d{12}$)/, "$1");
}
export function encode(seq: number, command: Command) {
  check(uint(String(seq)) && seq > 0);
  const tokens = command.slice(1).map((x) => typeof x === "number" ? decimal(x) : x);
  check(
    tokens.every((t, i) => real(t) && Number(t) === Number(command[i + 1])) &&
      /^[a-zA-Z?]+$/.test(command[0]),
  );
  const line = [seq, command[0], ...tokens].join(" ");
  check(line.length <= 255);
  return line;
}
function u(s: string) {
  check(uint(s));
  return +s;
}
function b(s: string) {
  check(s === "0" || s === "1");
  return s === "1";
}
function f(s: string) {
  if (s === "nan") return NaN;
  check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && Number.isFinite(+s));
  return +s;
}
function mode(s: string) {
  check(modes.includes(s as Mode));
  return s as Mode;
}
export function decode(line: string): Message {
  check(line.length <= 382 && /^[ -~]+$/.test(line));
  const [type, n, ...v] = line.trim().split(/ +/),
    seq = u(n);
  switch (type) {
    case "T": {
      check(v.length === 7 + 11 * ids.length);
      const joints = ids.map((id, i) => {
        const [node, state, errors, cmd, pos, vel, iq, bus, hb, enc, d] = v.slice(7 + 11 * i);
        check(u(node) === id && ["none", "pending", "confirmed", "failed"].includes(d));
        return {
          id,
          state: u(state),
          errors: u(errors),
          cmd: f(cmd),
          pos: f(pos),
          vel: f(vel),
          iq: f(iq),
          busV: f(bus),
          heartbeatFresh: b(hb),
          encoderFresh: b(enc),
          disarm: d as Disarm,
        };
      });
      return {
        type,
        ms: seq,
        mode: mode(v[0]),
        homed: b(v[1]),
        standing: b(v[2]),
        actionSeq: u(v[3]),
        steadyWalk: b(v[4]),
        gainsValid: b(v[5]),
        overruns: u(v[6]),
        joints,
      };
    }
    case "ERR":
      check(v.length);
      return { type, seq, reason: line.replace(/^ *ERR +\d+ +/, "") };
    case "EV":
      check(v.length >= 2);
      return { type, seq, kind: v[0], detail: line.replace(/^ *EV +\d+ +\S+ +/, "") };
    case "D":
      check(v.length === 4);
      return { type, seq, id: u(v[0]), us: u(v[1]), cmd: f(v[2]), pos: f(v[3]) };
    case "END":
      check(v.length === 1);
      return { type, seq, count: u(v[0]) };
    case "OK":
      if (!v.length) return { type, seq, kind: "ack" };
      switch (v[0]) {
        case "HELLO":
          check(v.length === 3 + u(v[2]));
          return { type, seq, kind: "HELLO", version: u(v[1]), ids: v.slice(3).map(u) };
        case "STATUS":
          check(v.length === 5);
          return { type, seq, kind: "STATUS", mode: mode(v[1]), homed: b(v[2]), hip: b(v[3]), knee: b(v[4]) };
        case "FOOT":
          check(v.length === 3);
          return { type, seq, kind: "FOOT", x: f(v[1]), y: f(v[2]) };
        case "GAINS":
          check(v.length === 1 + 5 * ids.length);
          return {
            type,
            seq,
            kind: "GAINS",
            gains: ids.map((id, i) => {
              const [node, valid, p, w, t] = v.slice(1 + 5 * i);
              check(id === u(node));
              const g = { id, valid: b(valid), pos: f(p), vel: f(w), velInt: f(t) };
              check(!g.valid || [g.pos, g.vel, g.velInt].every(Number.isFinite));
              return g;
            }),
          };
      }
  }
  throw Error("Unknown protocol line");
}
