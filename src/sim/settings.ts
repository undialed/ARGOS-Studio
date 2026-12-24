import { BALANCE, Balance, Pattern, ROBOT, WORLD } from "./sim";
import type { Robot, World } from "./model";

export type Settings = { pattern: Pattern; tempo: number | null; tempoOver: number | null; balance: Balance; world: World; robot: Robot; push: number };
export const DEFAULTS: Settings = { pattern: "stand", tempo: null, tempoOver: null, balance: BALANCE, world: WORLD, robot: ROBOT, push: 50 };
/** Motion's step time, unless Sim is trying another one. `tempoOver` is the Motion value it was tried over,
 *  so a new step time in Motion always wins. */
export const stepTime = (s: Settings, motion: number) => (s.tempo !== null && s.tempoOver === motion ? s.tempo : motion);
/** Slider limits: low, high, step. Loaded settings are held to the same limits. */
export const RANGE = {
  tempo: [0.4, 2, 0.05],
  support: [0, 1.2, 0.05], level: [0, 1.5, 0.05], damping: [0, 0.3, 0.01], step: [0, 0.3, 0.01], height: [-40, 25, 1],
  friction: [0.05, 1.2, 0.05], slope: [-15, 15, 1], push: [10, 150, 5],
  mass: [5, 20, 0.5], length: [0.25, 0.5, 0.01], width: [0.16, 0.4, 0.01], torque: [4, 20, 0.5],
} as const;
const KEY = "argos.sim.2", OLD = "argos.sim"; // before the IMU delay: its balance numbers no longer hold
export function parse(raw: string | null): Settings {
  let o: any;
  try { o = JSON.parse(raw ?? "null"); } catch { /* fall back to the defaults */ }
  const hold = <T extends object>(base: T, from: any): T =>
    Object.fromEntries(Object.entries(base).map(([k, d]) => {
      const v = from?.[k], r = RANGE[k as keyof typeof RANGE];
      if (typeof d === "boolean") return [k, typeof v === "boolean" ? v : d];
      return [k, Number.isFinite(v) && r ? Math.min(r[1], Math.max(r[0], v)) : d];
    })) as T;
  return {
    pattern: ["stand", "walk", "trot"].includes(o?.pattern) ? o.pattern : "stand",
    tempo: Number.isFinite(o?.tempo) ? Math.min(RANGE.tempo[1], Math.max(RANGE.tempo[0], o.tempo)) : null,
    tempoOver: Number.isFinite(o?.tempoOver) ? o.tempoOver : null,
    balance: hold(BALANCE, o?.balance), world: hold(WORLD, o?.world), robot: hold(ROBOT, o?.robot),
    push: hold({ push: DEFAULTS.push }, o).push,
  };
}
export const load = () => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parse(raw) : { ...parse(localStorage.getItem(OLD)), balance: BALANCE };
  } catch {
    return parse(null);
  }
};
export const save = (s: Settings) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // No storage or it is full. The settings hold until the app closes.
  }
};
