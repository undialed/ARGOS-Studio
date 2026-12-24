// The program in the Sequence window and the sliders beside it. The code's settings move the sliders. Sliders
// moved by hand change the run at once, and burn() writes them back into the code.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GaitPath } from "../gait/path";
import { Change, rewrite, usePython } from "./python";
import { build, Problem, Raw } from "./sequence";
import { DEFAULTS, RANGE, Settings } from "./settings";
import argos from "../../mujoco/argos.py?raw";
import player from "../../mujoco/argos_mujoco.py?raw";

/** What balance(), ground() and robot() set: group, name, then [value, line]. */
export type Told = Record<string, Record<string, [value: number | boolean, line: number]>>;
type Part = "balance" | "world" | "robot";
/** Name in Python, and where Sim keeps it. `scale`: Python is in mm where Sim is in m. */
export const KNOBS: { group: string; name: string; part: Part; key: string; scale: number }[] = [
  ...["on", "support", "level", "damping", "step", "height"].map((k) => ({ group: "balance", name: k, part: "balance" as const, key: k, scale: 1 })),
  { group: "ground", name: "grip", part: "world", key: "friction", scale: 1 },
  { group: "ground", name: "slope", part: "world", key: "slope", scale: 1 },
  ...["mass", "length", "width", "torque"].map((k) => ({ group: "robot", name: k, part: "robot" as const, key: k, scale: k === "length" || k === "width" ? 1000 : 1 })),
];
type Knob = (typeof KNOBS)[number];
const inPython = (s: Settings, k: Knob) => { const v = (s[k.part] as any)[k.key]; return typeof v === "number" ? +(v * k.scale).toFixed(4) : (v as boolean); };
const put = (s: Settings, k: Knob, v: number | boolean): Settings => ({ ...s, [k.part]: { ...s[k.part], [k.key]: typeof v === "number" ? v / k.scale : v } });
/** The settings with everything the program sets. `before`: leave alone what it already said last time. */
export const obey = (s: Settings, told: Told, before: Told = {}) => KNOBS.reduce((s, k) => {
  const v = told[k.group]?.[k.name]?.[0];
  return v === undefined || v === before[k.group]?.[k.name]?.[0] || v === inPython(s, k) ? s : put(s, k, v);
}, s);

/** An edited argos.py can list anything. Say what the app can't play, before it tries. */
export function unsound(raw: unknown, told: unknown): Problem | null {
  const no = (line: unknown, text: string) => ({ line: typeof line === "number" ? line : 0, text });
  const num = (x: unknown, lo = -Infinity, hi = Infinity) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  const xyz = (x: unknown) => Array.isArray(x) && x.length === 3 && x.every((v) => num(v, -1, 1)), list = (x: unknown, n: number, ok: (v: unknown) => boolean) => Array.isArray(x) && x.length === n && x.every(ok);
  if (!Array.isArray(raw)) return no(0, "argos.py must return a list of moves");
  for (const m of raw) {
    if (!m || typeof m !== "object" || !num(m.line, 0) || typeof m.name !== "string" || !num(m.time, 0.01, 3600)) return no(m?.line, "This move needs a line, a name and a time above 0");
    const s = m.shape, ok = s !== undefined
      ? s && typeof s === "object" && [["step", 0.1, 10], ["stance", 0.1, 0.9], ["length", -300, 300], ["lift", 1, 200]].every(([k, lo, hi]) => s[k as string] === undefined || num(s[k as string], lo as number, hi as number))
        && num(m.turn, -2, 2) && list(m.order, 4, (v) => num(v, 0, 1))
      : m.body !== undefined ? xyz(m.body) : m.feet !== undefined ? list(m.feet, 4, xyz) : m.by !== undefined ? xyz(m.by)
      : m.track !== undefined ? Array.isArray(m.track) && m.track.length > 1 && m.track.every((t: unknown) => list(t, 5, xyz)) : true;
    if (!ok) return no(m.line, `${m.name} has a number the app can't play`);
  }
  if (!told || typeof told !== "object") return no(0, "argos.py must return the settings");
  for (const k of KNOBS) {
    const v = (told as any)[k.group]?.[k.name], r = RANGE[k.key as keyof typeof RANGE];
    if (v !== undefined && !(Array.isArray(v) && (r ? num(v[0], r[0] * k.scale - 1e-9, r[1] * k.scale + 1e-9) : typeof v[0] === "boolean"))) return no(v?.[1], r ? `${k.name} goes from ${r[0] * k.scale} to ${r[1] * k.scale} in the app` : `${k.name} is True or False`);
  }
  return null;
}

/** The Python behind `from argos import *`. The app keeps your changes and its own copy. */
export const ORIGINALS = { argos, player };
export type FileKey = keyof typeof ORIGINALS;
const mark = (text: string) => { let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0; return h; };
/** One of those files, and whether your copy began from another version of it. */
function useFile(key: FileKey) {
  const own = ORIGINALS[key], [file, setFile] = useState<{ text: string; from: number }>(() => {
    try { const f = JSON.parse(read(`argos.file.${key}`)!); if (typeof f.text === "string") return f; } catch { /* not changed */ }
    return { text: own, from: mark(own) };
  });
  useEffect(() => {
    if (file.text !== own) return keep(`argos.file.${key}`, JSON.stringify(file));
    try { localStorage.removeItem(`argos.file.${key}`); } catch { /* no storage */ }
  }, [file]);
  const set = useCallback((text: string) => setFile((f) => ({ text, from: text === own ? mark(own) : f.from })), []);
  return { text: file.text, set, changed: file.text !== own, old: file.from !== mark(own) };
}

export type Difference = { words: string; change: Change; coded: boolean };
/** What the sliders say that the code does not. */
export function differences(s: Settings, told: Told, raw: Raw[], steps: Record<number, number>): Difference[] {
  const out: Difference[] = KNOBS.flatMap((k) => {
    const code = told[k.group]?.[k.name], now = inPython(s, k), was = code ? code[0] : inPython(DEFAULTS, k);
    if (now === was) return [];
    const near = code ?? Object.values(told[k.group] ?? {}).pop(); // a call that sets something else can take this too
    return [{ words: `${k.group} ${k.name} ${now}`, change: { name: k.group, line: near ? near[1] : null, set: { [k.name]: now } }, coded: !!code }];
  });
  for (const [line, step] of Object.entries(steps)) {
    const m = raw.find((m) => m.line === +line && m.shape);
    if (m && m.shape!.step !== step) out.push({ words: `line ${line} step ${step}`, change: { name: m.name, line: +line, set: { step } }, coded: true });
  }
  return out;
}

const TEXT = "argos.program", TOLD = "argos.program.told";
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* kept until the app closes */ } };

export type Program = ReturnType<typeof useProgram>;
export function useProgram(on: boolean, first: string, gait: GaitPath, s: Settings, setS: (f: (s: Settings) => Settings) => void) {
  const [text, setText] = useState(() => read(TEXT) ?? first), files = { argos: useFile("argos"), player: useFile("player") };
  const sources = { argos: files.argos.text, player: files.player.text }, [result, setResult] = usePython(text, sources, on);
  // Step times tried on the sliders, by line, for one exact text.
  const [tried, setTried] = useState<{ text: string; by: Record<number, number> }>({ text: "", by: {} });
  const steps = result && tried.text === result.text ? tried.by : null;
  const before = useRef<Told>(undefined!);
  before.current ??= JSON.parse(read(TOLD) ?? "{}");
  /** The editor puts its own typing here, so a burn can be undone like any edit. */
  const write = useRef<((text: string) => void) | null>(null), burned = useRef<string | null>(null);
  const wrong = useMemo(() => (result ? result.problem ?? unsound(result.moves, result.settings) : null), [result]);
  const { moves, problem } = useMemo(() => !result || wrong ? { moves: [], problem: wrong }
    : build(result.moves.map((m) => (m.shape && steps?.[m.line] !== undefined ? { ...m, shape: { ...m.shape, step: steps[m.line] } } : m)), gait), [result, gait, steps]);
  useEffect(() => keep(TEXT, text), [text]);
  const told = (now: Told) => { before.current = now; keep(TOLD, JSON.stringify(now)); };
  useEffect(() => {
    if (!result || wrong) return;
    const old = before.current;
    told(result.settings);
    setS((s) => obey(s, result.settings, old));
  }, [result]);
  const changes = useMemo(() => (result && !wrong ? differences(s, result.settings, result.moves, steps ?? {}) : []), [s.balance, s.world, s.robot, result, steps]);
  return {
    text, setText, files, result, moves, problem, changes, write, burned,
    fresh: result?.text === text && result.argos === sources.argos && result.player === sources.player,
    tweak: (line: number, step: number) => result && setTried({ text: result.text, by: { ...steps, [line]: step } }),
    /** Write the sliders into the code. Says what it could not write. */
    async burn(): Promise<string> {
      const r = await rewrite(text, changes.map((c) => c.change), sources);
      if (r.text !== text && r.result && !r.result.problem) {
        const moved = r.text.split("\n").length - text.split("\n").length; // new lines go above every move
        const left = r.skipped.filter((k) => steps?.[k.line] !== undefined).map((k) => [k.line + moved, steps![k.line]]);
        told(r.result.settings);
        burned.current = r.text;
        setTried({ text: r.text, by: Object.fromEntries(left) });
        setResult(r.result);
        write.current?.(r.text);
      }
      return r.skipped.length ? r.skipped.map((k) => k.text).join(". ") : "Burned to the code";
    },
  };
}
