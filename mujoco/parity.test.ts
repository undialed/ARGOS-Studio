// The app and argos_mujoco.py must play a program the same way, step for step. Needs Python with mujoco:
//   ARGOS_PYTHON=/path/to/python npx vitest run mujoco
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import load, { MainModule } from "@mujoco/mujoco";
import { defaultPath } from "../src/gait/path";
import { setup } from "../src/sim/bundle";
import { EXAMPLES, program, python as startPython } from "../src/sim/program.testkit";
import { obey } from "../src/sim/program";
import { Player } from "../src/sim/sequence";
import { DEFAULTS } from "../src/sim/settings";
import { Sim } from "../src/sim/sim";

const python = process.env.ARGOS_PYTHON, script = resolve(import.meta.dirname, "argos_mujoco.py");
it("the committed argos.json is the one codegen writes", () => {
  const { gait, ...rest } = JSON.parse(readFileSync(resolve(import.meta.dirname, "argos.json"), "utf8"));
  const { gait: _, ...now } = JSON.parse(setup(DEFAULTS, defaultPath()));
  expect(rest).toEqual(now);
});
describe.skipIf(!python)("argos_mujoco.py", () => {
  let mj: MainModule, dir: string;
  beforeAll(async () => { mj = await load(); await startPython(); dir = mkdtempSync(join(tmpdir(), "argos-")); }, 30000);
  afterAll(() => rmSync(dir, { recursive: true }));
  const run = (text: string, s = DEFAULTS, path = defaultPath()) => {
    writeFileSync(join(dir, "a.py"), text);
    writeFileSync(join(dir, "argos.json"), setup(s, path));
    return spawnSync(python!, [script, join(dir, "a.py"), "--setup", join(dir, "argos.json"), "--trace", join(dir, "t.json")], { encoding: "utf8" });
  };
  const hill = { ...DEFAULTS, world: { friction: 0.6, slope: 5 }, robot: { ...DEFAULTS.robot, mass: 9 }, balance: { ...DEFAULTS.balance, height: -10 } };
  const loose = { ...DEFAULTS, balance: { ...DEFAULTS.balance, on: false } };
  const cases = [...EXAMPLES.map((e) => [e.name, e.text, DEFAULTS] as const),
    ["Uphill, lighter, lower", "trot(2, step=0.6, length=80, lift=30)\nwalk(2, step=0.7, turn=-10)\nfeet(0.4, RR=(0, 20, 10))\nwalk(1)", hill] as const,
    ["Balance off", "trot(2, step=0.6)\nbody(0.5, height=-20, left=20)\nstand(1)", loose] as const,
    ["Follow into a gait", "body(0.3, height=-20)\nfollow(1.234, lambda t: {'height': -20 - 30 * t, 'FL': (10 * t, 0)})\ngait(2, FL=0, FR=0.3, RL=0.5, RR=0.8, step=0.6)", DEFAULTS] as const,
    ["Settings in the code", "balance(damping=0.1, height=-10)\nground(grip=0.6, slope=3)\nrobot(mass=9, length=340, width=300, torque=12)\ntrot(3, step=0.5)", DEFAULTS] as const];
  it.each(cases)("%s: the same motion and torques", (_, text, s) => {
    const p = run(text, s);
    expect(p.stderr).toBe("");
    const theirs: number[][] = JSON.parse(readFileSync(join(dir, "t.json"), "utf8"));
    const code = program(text, defaultPath()), t = obey(s, code.settings), sim = new Sim(mj, { ...t.robot }, { ...t.world }), player = new Player(code.moves);
    sim.balance = t.balance;
    sim.reset();
    let n = 0, away = 0, torque = 0;
    for (let i = 0; ; i++) {
      player.step(sim);
      sim.step();
      if (player.done || sim.read().fell) break;
      if (i % 50) continue;
      const d = (sim as any).data, mine = Array.from(d.qpos.slice(0, 7) as Float64Array);
      away = Math.max(away, ...mine.map((x, k) => Math.abs(x - theirs[n][k])));
      torque = Math.max(torque, ...sim.torques().map((x, k) => Math.abs(x - theirs[n][7 + k])));
      n++;
    }
    sim.dispose();
    expect(Math.abs(n - theirs.length)).toBeLessThanOrEqual(1);
    // The controllers agree to 1e-12. On a slope MuJoCo itself answers a 1e-12 m nudge with up to 1 Nm.
    expect(away).toBeLessThan(0.005);
    expect(torque).toBeLessThan(2.5);
  }, 60000);
  it("refuses the same programs on the same line", () => {
    for (const t of ["jump(1)", "stand(1)\nwalk()", "stand(1)\nwalk(2", "walk(2, step=9)", "thrust(0.12, up=80)", "body(0.5, height=-60)\nfor i in range(2):\n  thrust(0.12, up=80)", "walk(2, step=0.4, stance=0.8, length=120)", "stand(1)\nfollow(2, lambda t: {'height': 30 * t})"]) {
      const p = run(t), q = program(t, defaultPath()).problem!;
      expect([t, p.status, p.stderr.split(":")[0]]).toEqual([t, 1, `Line ${q.line}`]);
    }
  }, 60000);
});
