import { beforeAll, expect, it } from "vitest";
import { defaultPath } from "../gait/path";
import { differences, KNOBS, obey, unsound } from "./program";
import { ask, burn, FILES, limits, program, python } from "./program.testkit";
import { DEFAULTS, RANGE, Settings } from "./settings";

beforeAll(python, 30000);
const read = (t: string) => program(t, defaultPath());
const TOP = "# hi\nfrom argos import *\n\nstand(1)\nwalk(4, step=0.6)  # é\n";
/** Burn, and check that afterwards the code says exactly what the sliders do. */
function write(text: string, s: Settings, steps: Record<number, number> = {}) {
  const p = read(text), r = burn(text, differences(s, p.settings, p.raw, steps).map((d) => d.change));
  expect(r.result.problem).toBeNull();
  if (!r.skipped.length) {
    expect(obey(DEFAULTS, r.result.settings)).toEqual(s);
    expect(differences(s, r.result.settings, r.result.moves, {})).toEqual([]);
  }
  return r;
}
it("allows in code what the sliders allow", () => {
  read("stand(1)");
  const py = limits();
  for (const k of KNOBS) {
    const r = RANGE[k.key as keyof typeof RANGE];
    expect([k.name, py[k.group][k.name]]).toEqual([k.name, k.name === "on" ? null : [r[0] * k.scale, r[1] * k.scale]]);
  }
  expect(Object.values(py).flatMap((g) => Object.keys(g as object)).length).toBe(KNOBS.length);
}, 30000);
it("reads settings, and moves only the sliders whose code changed", () => {
  const { settings } = read("balance(damping=0.1, on=False)\nground(slope=-3)\nrobot(length=400)\nstand(1)");
  const s = obey(DEFAULTS, settings);
  expect([s.balance.damping, s.balance.on, s.world.slope, s.robot.length]).toEqual([0.1, false, -3, 0.4]);
  const mine = { ...s, balance: { ...s.balance, damping: 0.2 } };
  expect(obey(mine, settings, settings)).toEqual(mine);
  expect(read("stand(1)\nbalance(damping=0.1)").problem).toEqual({ line: 2, text: "balance goes before the first move" });
  expect(read("ground(grip=5)\nstand(1)").problem!.text).toContain("grip goes from 0.05 to 1.2, not 5");
  expect(read("balance(on=1)\nstand(1)").problem!.text).toContain("True or False");
});
it("burns new settings under the imports, and step times where they belong", () => {
  const s = { ...DEFAULTS, balance: { ...DEFAULTS.balance, damping: 0.11, on: false }, world: { friction: 0.6, slope: 4 }, robot: { ...DEFAULTS.robot, width: 0.29 } };
  expect(write(TOP, s, { 5: 0.75 }).text).toBe("# hi\nfrom argos import *\n\nbalance(on=False, damping=0.11)\nground(grip=0.6, slope=4)\nrobot(width=290)\n\nstand(1)\nwalk(4, step=0.75)  # é\n");
  expect(write("stand(1)", { ...DEFAULTS, world: { friction: 0.6, slope: 0 } }).text).toBe("ground(grip=0.6)\n\nstand(1)");
});
it("burns into calls that are there, however they are written", () => {
  const s = { ...DEFAULTS, balance: { ...DEFAULTS.balance, damping: 0.11, height: -5 } };
  expect(write("balance(\n    damping=0.2,  # é, soft\n)\nwalk(2)", s, { 4: 0.8 }).text).toBe("balance(\n    damping=0.11, height=-5,  # é, soft\n)\nwalk(2, step=0.8)".replace("0.11, height=-5,", "0.11, height=-5"));
  expect(write("import argos\nargos.balance(height=-9)\nargos.walk((2))", s, { 3: 0.8 }).text).toBe("import argos\nargos.balance(height=-5, damping=0.11)\nargos.walk((2), step=0.8)");
  // The code says a value and the slider is back at its start: write that too.
  expect(write("balance(damping=0.2)\nstand(1)", DEFAULTS).text).toBe("balance(damping=0.07)\nstand(1)");
});
it("leaves your own math alone and burns the rest", () => {
  const s = { ...DEFAULTS, world: { friction: 0.6, slope: 0 } }, text = "for x in (0.6, 0.7):\n    walk(2, step=x)\n";
  const r = write(text, s, { 2: 1 });
  expect(r.text).toBe("ground(grip=0.6)\n\n" + text);
  expect(r.skipped).toEqual([{ line: 2, text: "Line 2 works out step itself. Change it there" }]);
  expect(write("walk(1); walk(2)", DEFAULTS, { 1: 0.8 }).skipped).toHaveLength(1);
});
it("runs programs with an edited argos.py, and comes back from a broken one", () => {
  const own = (extra: string) => FILES.argos.replace('"robot", "math"]', '"robot", "math", "dance"]').replace("# ---- writing", `${extra}\n\n# ---- writing`);
  const good = ask("dance(2)", { argos: own("def dance(n):\n    for _ in range(n):\n        body(0.3, height=-30)\n        body(0.3)") });
  expect(good.moves.map((m: any) => [m.name, m.line])).toEqual(Array(4).fill(["body", 1]));
  expect(ask("stand(1)\ndance()", { argos: own("def dance():\n    return oops") }).problem.text).toMatch(/^NameError: .*\(argos.py line \d+\)$/);
  const line = FILES.argos.split("\n").length;
  expect(ask("stand(1)", { argos: FILES.argos + "\ndef (" }).problem).toMatchObject({ file: "argos.py", line: line + 1 });
  expect(ask("stand(1)", { argos: "x = 1" }).problem.file).toBe("argos.py");
  expect(ask("stand(1)", { argos: "def run_json(s):\n    return '{\"moves\": NaN}'" }).problem.file).toBe("argos.py");
  expect(ask("stand(1)", { player: "def (" })).toMatchObject({ problem: null, mujoco: { file: "argos_mujoco.py", line: 1 } });
  // Burning uses the app's own code, whatever the file says.
  expect(ask("stand(1)", { argos: FILES.argos.replace("def burn(", "def burnt("), changes: [{ name: "ground", line: null, set: { grip: 0.5 } }] }).text).toBe("ground(grip=0.5)\n\nstand(1)");
  expect(ask("stand(1)").problem).toBeNull();
});
it("refuses moves the app can't play, whatever argos.py lists", () => {
  const at = { line: 3, name: "x", time: 1 };
  const all = read("walk(1, step=0.6)\nbody(1, height=-5)\nfeet(1, FL=(0, 9))\nthrust(1, up=5)\nfollow(1, lambda t: {})\nstand(1)");
  expect(unsound(all.raw, all.settings)).toBeNull();
  for (const bad of [null, 5, [null], [{ ...at, time: 0 }], [{ ...at, body: [0, 0] }], [{ ...at, feet: [[0, 0, 0]] }], [{ ...at, track: [] }], [{ ...at, shape: { step: 0 }, turn: 0, order: [0, 0, 0, 0] }], [{ ...at, shape: {}, turn: 0 }], [{ ...at, by: [0, null, 0] }]]) expect(unsound(bad, {})).not.toBeNull();
  expect(unsound([at], { robot: { mass: [1, 2] } })).toEqual({ line: 2, text: "mass goes from 5 to 20 in the app" });
  expect(unsound([at], null)).not.toBeNull();
});
