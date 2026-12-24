import { expect, it, vi } from "vitest";
import { DEFAULTS, load, parse, save, stepTime } from "./settings";
it("survives missing, broken and out-of-range saved settings", () => {
  for (const raw of [null, "", "{", "[]", '"x"', '{"robot":null,"balance":7}']) expect(parse(raw)).toEqual(DEFAULTS);
  const s = parse(JSON.stringify({ ...DEFAULTS, pattern: "fly", tempo: 99, robot: { mass: -4, length: "a", width: null, torque: 1e9 }, world: { friction: 0.3, slope: 90 } }));
  expect(s).toMatchObject({ pattern: "stand", tempo: 2, robot: { mass: 5, length: 0.34, width: 0.23, torque: 20 }, world: { friction: 0.3, slope: 15 } });
  const mine = { ...DEFAULTS, pattern: "trot" as const, tempo: 0.7, push: 90, balance: { ...DEFAULTS.balance, on: false, damping: 0.05 } };
  expect(parse(JSON.stringify(mine))).toEqual(mine);
});
it("drops balance numbers saved before Sim had an IMU delay, and keeps the rest", () => {
  const box = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) });
  const old = { ...DEFAULTS, push: 90, balance: { ...DEFAULTS.balance, damping: 0.2 } };
  box.set("argos.sim", JSON.stringify(old));
  expect(load()).toEqual({ ...DEFAULTS, push: 90 });
  save(old);
  expect(load()).toEqual(old);
  vi.unstubAllGlobals();
});
it("works without storage", () => {
  const no = () => { throw new Error("denied"); };
  vi.stubGlobal("localStorage", { getItem: no, setItem: no });
  expect(load()).toEqual(DEFAULTS);
  expect(() => save(DEFAULTS)).not.toThrow();
  vi.unstubAllGlobals();
});
it("step time follows Motion until Sim changes it, and again once Motion changes", () => {
  expect(stepTime(DEFAULTS, 1.3)).toBe(1.3);
  const tried = { ...DEFAULTS, tempo: 0.5, tempoOver: 1.3 };
  expect(stepTime(tried, 1.3)).toBe(0.5);
  expect(stepTime(tried, 0.9)).toBe(0.9);
  expect(stepTime(parse(JSON.stringify(tried)), 1.3)).toBe(0.5); // kept over a restart
  expect(stepTime(parse('{"tempo":0.5}'), 1.3)).toBe(1.3); // saved before it followed Motion
});
