import { beforeAll, expect, it } from "vitest";
import load, { MainModule } from "@mujoco/mujoco";
import { defaultPath } from "../gait/path";
import { Player, shape } from "./sequence";
import { EXAMPLES, program, python } from "./program.testkit";
import { ROBOT, Sim, WORLD } from "./sim";

let mj: MainModule;
beforeAll(async () => { mj = await load(); await python(); }, 30000);
const read = (t: string) => program(t, defaultPath());
const why = (t: string) => { const p = read(t).problem; return p ? `${p.line}: ${p.text}` : ""; };
function play(text: string, each?: (s: Sim, p: Player) => void) {
  const { moves, problem } = read(text);
  expect(problem).toBeNull();
  const s = new Sim(mj, { ...ROBOT }, { ...WORLD }), p = new Player(moves);
  let air = 0, high = 0;
  for (let i = 0; !p.done && i < 60000; i++) {
    p.step(s); s.step(); each?.(s, p);
    const r = s.read();
    if (!r.contact.some(Boolean)) air++;
    high = Math.max(high, r.position[1]);
  }
  const r = s.read(), [x, y, z, w] = r.quaternion;
  s.dispose();
  return { ...r, air, high, done: p.done, yaw: (Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x)) * 180) / Math.PI };
}
it("runs real Python and remembers which line made each move", () => {
  const { moves, problem } = read("def hop(n):\n  for i in range(n):\n    body(.5, height=-10 * i)\n\nstand(1)\nhop(3)\nwalk(\n  2,\n  step=0.6)");
  expect(problem).toBeNull();
  expect(moves.map((m) => [m.line, m.name])).toEqual([[5, "stand"], [3, "body"], [3, "body"], [3, "body"], [7, "walk"]]);
});
it("works with and without the import, and starts clean each time", () => {
  expect(why("from argos import *\nstand(1)")).toBe("");
  expect(why("import argos, random\nx = 1\nargos.walk(random.uniform(1, 2))")).toBe("");
  expect(why("stand(x)")).toContain("name 'x' is not defined");
  expect(read("stand(1)").moves).toHaveLength(1);
});
it("keeps what the program prints", () => expect(read("print('hi', 2)\nstand(1)").printed).toBe("hi 2\n"));
it("says what is wrong and on which line", () => {
  expect(why("stand(1)\njump(2)")).toMatch(/^2: NameError/);
  expect(why("stand(1)\nwalk(2")).toMatch(/^2: '\(' was never closed/);
  expect(why("for i in range(2):\nstand(1)")).toMatch(/^2: Expected an indented block/);
  expect(why("walk()")).toContain("walk() missing 1 required positional argument");
  expect(why("walk(2, speed=3)")).toContain("unexpected keyword argument 'speed'");
  expect(why("walk('2')")).toContain("seconds needs a number, not '2'");
  expect(why("walk(float('nan'))")).toContain("seconds needs a number");
  expect(why("walk(2, step=9)")).toContain("step goes from 0.4 to 5, not 9");
  expect(why("feet(1, FL=4)")).toContain("FL=(0, 40)");
  expect(why("feet(1, FL=(0, -5))")).toContain("below the ground");
  expect(why("feet(1, XX=(0, 5))")).toContain("'XX' is not a leg");
  expect(why("gait(1, FL=0, FR=2, RL=0, RR=0)")).toContain("FR goes from 0 to 1");
  expect(why("def f(t):\n  return {'height': 1 / (t - 1)}\nfollow(2, f)")).toMatch(/^2: ZeroDivisionError/);
  expect(why("follow(1, lambda t: 5)")).toContain("must return");
  expect(why("follow(1, lambda t: {'tall': 5})")).toContain("'tall' is not a leg");
  expect(why("while True:\n  stand(1)")).toMatch(/^2: More than 2000 moves/);
  expect(why("")).toContain("Nothing to play");
});
it("refuses moves the legs can't make, wherever the body is by then", () => {
  expect(why("thrust(0.12, up=30)")).toContain("too straight");
  expect(why("thrust(0.12, up=40)")).toContain("can't reach");
  expect(why("body(0.5, height=-60)\nthrust(0.12, up=80)")).toBe("");
  expect(why("body(0.5, height=-60)\nfor i in range(2):\n  thrust(0.12, up=80)")).toMatch(/^3: /);
  expect(why("walk(2, step=0.4, stance=0.8, length=120)")).toContain("can't do this walk");
  expect(why("stand(1)\nfollow(2, lambda t: {'height': 30 * t})")).toMatch(/^2: /);
});
it("plays its own leg order and follows a function", () => {
  const up = new Set<string>();
  expect(play("gait(3, FL=0, RL=0, FR=0.5, RR=0.5, step=0.4, stance=0.6)", (s, p) => { if (p.move?.kind === "gait") up.add(s.read().feet.map((f) => +(f[1] > 0.012)).join("")); }).done).toBe(true);
  expect([...up]).toContain("1010");
  const heights: number[] = [];
  play("follow(2, lambda t: {'height': -30 + 30 * math.cos(2 * math.pi * t)})", (s) => heights.push(s.read().position[1]));
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.045);
});
it("reshapes the path from Motion", () => {
  const p = shape(defaultPath(), { length: 100, lift: 20, step: 0.7 }), a = p.anchors;
  expect(a[0].x - a[2].x).toBeCloseTo(100, 6);
  expect(a[1].y - a[0].y).toBeCloseTo(20, 1);
  expect(p.stepTime).toBe(0.7);
  expect(shape(defaultPath(), {}).anchors.map((q) => q.x)).toEqual(defaultPath().anchors.map((q) => q.x));
});
for (const e of EXAMPLES) it(`the ${e.name} example plays without falling`, () => {
  const r = play(e.text);
  expect(r.done).toBe(true);
  expect(r.fell).toBe(false);
}, 30000);
it("a thrust leaves the ground, within the motor limit", () => {
  let most = 0;
  const r = play(EXAMPLES.find((e) => e.name === "thrust")!.text, (s) => (most = Math.max(most, ...s.torques().map(Math.abs))));
  expect(r.air).toBeGreaterThan(150);
  expect(r.high).toBeGreaterThan(0.33);
  expect(most).toBeLessThanOrEqual(ROBOT.torque + 1e-9);
});
it("lifts only the paw it is told to", () => {
  let up = 0;
  const others = [0, 0, 0];
  play("body(0.8, forward=-25, left=-25)\nfeet(0.5, FL=(20, 40))\nfeet(0.5, FL=(20, 40))\nstand(0.05)", (s, p) => {
    const m = p.move, r = s.read();
    if (m?.kind !== "feet") return;
    up = Math.max(up, r.feet[0][1]);
    [1, 2, 3].forEach((k, i) => (others[i] = Math.max(others[i], r.feet[k][1])));
  });
  expect(up).toBeGreaterThan(0.035);
  expect(Math.max(...others)).toBeLessThan(0.02);
});
it("turns left and right, and walks backward", () => {
  expect(play("trot(5, step=0.5, turn=15)").yaw).toBeGreaterThan(50);
  expect(play("trot(5, step=0.5, turn=-15)").yaw).toBeLessThan(-50);
  expect(play("walk(5, step=0.7, stance=0.75, length=-60)").position[0]).toBeGreaterThan(0.2);
});
it("puts a lifted foot down before it walks, and stands between gaits", () => {
  const seen: string[] = [];
  const r = play("body(0.8, forward=-25, left=-25)\nfeet(0.4, FL=(0, 30))\nwalk(1.5, step=0.6)\ntrot(1.5, step=0.5)", (s) => { const d = String(s.doing); if (seen[seen.length - 1] !== d) seen.push(d); });
  expect(r.fell).toBe(false);
  expect(seen).toEqual(["stand", "walk", "null", "walk", "null", "stand"]);
});
it("stopping halfway goes back to a quiet stand", () => {
  const { moves } = read("body(0.3, height=-60)\nfeet(2, FL=(0, 30))"), s = new Sim(mj, { ...ROBOT }, { ...WORLD }), p = new Player(moves);
  for (let i = 0; i < 700; i++) { p.step(s); s.step(); }
  s.rest();
  for (let i = 0; i < 2500; i++) s.step();
  expect(s.read().fell).toBe(false);
  expect(s.moved.flat().every((x) => x === 0)).toBe(true);
  expect(s.read().position[1]).toBeGreaterThan(0.255);
  s.dispose();
});
