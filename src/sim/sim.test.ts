import { PARAMS } from "../robot/params.gen";
import { beforeAll, expect, it } from "vitest";
import load, { MainModule } from "@mujoco/mujoco";
import { defaultPath } from "../gait/path";
import { crankRad, HIP_LIM, KNEE_LIM, legFK, thighRad } from "../robot/kinematics";
import { RATIO } from "./model";
import { BALANCE, forward, ROBOT, Sim, WORLD } from "./sim";
import { Recovery } from "./recovery";

let mj: MainModule;
beforeAll(async () => void (mj = await load()));
const make = (robot = {}, world = {}) => new Sim(mj, { ...ROBOT, ...robot }, { ...WORLD, ...world });
const run = (s: Sim, seconds: number) => {
  for (let i = 0; i < seconds * 1000; i++) s.step();
  return s.read();
};
it("puts the foot where legFK does, all over the reach, through the closed four-bar", () => {
  const s = make();
  let n = 0, worst = 0;
  for (let h = HIP_LIM[0]; h <= HIP_LIM[1]; h += 0.23)
    for (let k = KNEE_LIM[0]; k <= KNEE_LIM[1]; k += 0.23) {
      const f = legFK(thighRad(h), crankRad(k));
      if (!f) continue;
      const feet = s.probe(f);
      if (!feet) continue;
      n++;
      for (const p of feet.feet) worst = Math.max(worst, Math.hypot(p.x - f.x, p.y - f.y));
      worst = Math.max(worst, feet.gap);
    }
  expect(n).toBeGreaterThan(40);
  expect(worst).toBeLessThan(0.001);
  s.dispose();
});
it("weighs what the settings say", () => {
  const s = make({ mass: 9 });
  expect(s.mass()).toBeCloseTo(9, 6);
  s.dispose();
});
it("stands for 10 s, still and level, with the linkage closed", () => {
  const s = make();
  const r = run(s, 10);
  expect(r.fell).toBe(false);
  expect(r.tilt).toBeLessThan(2);
  expect(r.contact).toEqual([true, true, true, true]);
  expect(Math.hypot(...r.position.map((v, i) => (i === 1 ? 0 : v)))).toBeLessThan(0.02);
  expect(s.gap()).toBeLessThan(0.001);
  expect(r.load).toBeGreaterThan(0.02); // it really carries its weight
  s.dispose();
});
it("carries the robot's weight on its feet", () => {
  const s = make();
  run(s, 3);
  expect(s.weight()).toBeCloseTo(ROBOT.mass * 9.81, 0);
  s.dispose();
});
for (const pattern of ["trot", "walk"] as const)
  it(`${pattern}s forward for 20 s without falling`, () => {
    const s = make();
    s.gait({ ...defaultPath(), stepTime: 0.7 }, pattern); // at 1 s a trot mostly rocks between two feet
    const r = run(s, 20);
    expect(r.fell).toBe(false);
    expect(-r.position[0]).toBeGreaterThan(1); // forward is -x
    s.dispose();
  });
it("never asks a motor for more than the limit", () => {
  const s = make({ torque: 5 });
  s.gait(defaultPath(), "trot");
  let most = 0;
  for (let i = 0; i < 5000; i++) {
    if (i === 2000) s.push(120, 0);
    s.step();
    most = Math.max(most, ...s.torques().map(Math.abs));
  }
  expect(most).toBeLessThanOrEqual(5 + 1e-9);
  expect(most).toBeGreaterThan(1);
  s.dispose();
});
it("stays finite for 60 s of walking, pushes and changing ground", () => {
  const s = make();
  s.gait(defaultPath(), "trot");
  for (let k = 0; k < 60; k++) {
    if (k % 5 === 0) s.push(40, k);
    if (k % 7 === 0) s.friction(0.2 + (k % 3) * 0.4);
    const r = run(s, 1);
    expect([...r.position, ...r.quaternion, ...r.angles.flat(), r.tilt, r.speed, r.load].every(Number.isFinite)).toBe(true);
    if (r.fell) s.reset();
  }
  s.dispose();
}, 60000);
it("a push moves the robot the way the arrow points", () => {
  for (const [angle, axis, sign] of [[0, 0, -1], [Math.PI, 0, 1], [Math.PI / 2, 2, 1], [-Math.PI / 2, 2, -1]] as const) {
    const s = make();
    run(s, 1);
    s.push(60, angle);
    expect(run(s, 0.15).position[axis] * sign).toBeGreaterThan(0.001);
    s.dispose();
  }
});
it("a hard shove makes it fall, and it goes limp until reset", () => {
  const s = make();
  s.push(900, Math.PI / 2);
  const r = run(s, 3);
  expect(r.fell).toBe(true);
  expect(s.torques().every((t) => t === 0)).toBe(true);
  for (const p of r.poses.flatMap((l, i) => [l.K, l.R, l.C].map((q) => s.world3(i, q)))) expect(p[1]).toBeGreaterThan(-0.01);
  s.reset();
  expect(run(s, 2).fell).toBe(false);
  s.dispose();
});
it("balance keeps the body more level after a push and on a slope", () => {
  const lean = (on: boolean) => {
    const s = make({}, { slope: 6 });
    s.balance = { ...BALANCE, on };
    const r = run(s, 4);
    s.dispose();
    return r.tilt;
  };
  expect(lean(true)).toBeLessThan(lean(false) * 0.75);
});
it("slides on ice and holds on rubber", () => {
  const slip = (friction: number) => {
    const s = make({}, { slope: 12, friction }), a = s.read().position, b = run(s, 3).position;
    s.dispose();
    return Math.hypot(...b.map((v, i) => v - a[i]));
  };
  expect(slip(0.9)).toBeLessThan(0.05);
  expect(slip(0.1)).toBeGreaterThan(0.2);
});
it("does not lunge at the ground: a level trot stays off the torque limit", () => {
  for (const stepTime of [0.6, 1]) {
    const s = make();
    s.gait({ ...defaultPath(), stepTime }, "trot");
    run(s, 3);
    let at = 0;
    for (let i = 0; i < 5000; i++) { s.step(); if (s.torques().some((t) => Math.abs(t) > ROBOT.torque * 0.99)) at++; }
    expect(at / 5000).toBeLessThan(0.005);
    s.dispose();
  }
});
it("weight support stops the body sagging onto its swinging feet", () => {
  const sag = (support: number) => {
    const s = make();
    s.balance = { ...BALANCE, support };
    s.gait({ ...defaultPath(), stepTime: 0.6 }, "trot");
    run(s, 3);
    let low = 1;
    for (let i = 0; i < 2000; i++) { s.step(); low = Math.min(low, s.read().position[1]); }
    s.dispose();
    return low;
  };
  expect(sag(1) - sag(0)).toBeGreaterThan(0.004);
});
it("needs some damping to take a push, but too much shakes it because the IMU is late", () => {
  const make2 = (damping: number) => {
    const s = make();
    s.balance = { ...BALANCE, damping };
    return s;
  };
  const falls = (damping: number) => {
    const s = make2(damping);
    run(s, 2);
    s.push(80, Math.PI / 2);
    const fell = run(s, 3).fell;
    s.dispose();
    return fell;
  };
  expect(falls(0)).toBe(true);
  expect(falls(BALANCE.damping)).toBe(false);
  const shakes = (damping: number) => {
    const s = make2(damping);
    s.gait({ ...defaultPath(), stepTime: 0.6 }, "trot");
    let at = 0;
    for (let i = 0; i < 6000; i++) { s.step(); if (s.torques().some((t) => Math.abs(t) > ROBOT.torque * 0.99)) at++; }
    s.dispose();
    return at / 6000;
  };
  expect(shakes(BALANCE.damping)).toBeLessThan(0.005);
  expect(shakes(0.2)).toBeGreaterThan(0.05);
});
it("climbs a slope, keeps its heading and levels its body", () => {
  const s = make({}, { slope: 8 });
  s.gait({ ...defaultPath(), stepTime: 0.7 }, "trot");
  const r = run(s, 10), [x, y, z, w] = r.quaternion;
  expect(r.fell).toBe(false);
  expect(-r.position[0]).toBeGreaterThan(0.4);
  expect(Math.abs(Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)))).toBeLessThan(0.35);
  expect(r.tilt).toBeLessThan(6);
  s.dispose();
});
it("goes back to a quiet stand when asked to stop walking", () => {
  const s = make();
  s.gait(defaultPath(), "trot");
  run(s, 3);
  s.gait(defaultPath(), "stand");
  run(s, 3);
  const a = s.read().position[0], r = run(s, 2);
  expect(r.fell).toBe(false);
  expect(Math.abs(r.position[0] - a)).toBeLessThan(0.01);
  s.dispose();
});
it("refuses a gait the robot cannot do and keeps standing", () => {
  const s = make(), bad = defaultPath();
  bad.anchors[1].y += 200;
  expect(s.gait(bad, "trot")).toContain("mm");
  expect(run(s, 2).tilt).toBeLessThan(2);
  s.dispose();
});
it("draws the pose the physics is in", () => {
  const s = make();
  s.gait(defaultPath(), "trot");
  const r = run(s, 2.3);
  for (const [i, p] of r.poses.entries()) {
    const f = legFK(r.angles[i][1], r.angles[i][2])!;
    expect(Math.hypot(p.F.x - f.x, p.F.y - f.y)).toBeLessThan(0.002);
    expect(Math.hypot(p.R.x - p.C.x, p.R.y - p.C.y)).toBeCloseTo(PARAMS.leg.pushrod, 2);
  }
  s.dispose();
});
it("measures how far a push leans the body and how long it takes to calm down", () => {
  const r = new Recovery();
  const lean = (t: number) => (t < 2 ? 1 : 1 + 8 * Math.exp(-(t - 2) * 4) * Math.abs(Math.cos((t - 2) * 6)));
  for (let t = 0; t < 5; t += 0.01) {
    if (Math.abs(t - 2) < 0.005) r.push(t);
    r.add(t, lean(t), false);
  }
  expect(r.result!.peak).toBeCloseTo(9, 0);
  expect(r.result!.time).toBeGreaterThan(0.2);
  expect(r.result!.time).toBeLessThan(0.8);
  const f = new Recovery();
  f.push(0);
  f.add(0.1, 50, true);
  expect(f.result).toMatchObject({ fell: true });
});
it("runs faster than real time", () => {
  const s = make();
  s.gait(defaultPath(), "trot");
  const t = performance.now();
  run(s, 5);
  expect(performance.now() - t).toBeLessThan(2500);
  s.dispose();
});
const jumps = (s: Sim, seconds: number) => {
  // Fastest motor speed the controller asks for, turns/s.
  const any = s as any, plan = any.plan.bind(s);
  let most = 0;
  any.plan = () => { const t = plan(); t.rates.forEach((r: number, j: number) => (most = Math.max(most, Math.abs(r * RATIO[j % 3]) / (2 * Math.PI)))); return t; };
  run(s, seconds);
  any.plan = plan;
  return most;
};
it("goes from trot to walk through a stand, without a jump", () => {
  const s = make(), path = { ...defaultPath(), stepTime: 0.6 };
  s.gait(path, "trot");
  run(s, 3);
  s.gait(path, "walk");
  expect(jumps(s, 4)).toBeLessThan(12);
  expect((s as any).pattern).toBe("walk");
  expect(s.read().fell).toBe(false);
  s.dispose();
});
it("holds up a leg that is out of reach and brings it back no faster than the motor turns", () => {
  const s = make({}, { slope: 10 }), any = s as any;
  s.balance = { ...BALANCE, height: 25 };
  s.gait({ ...defaultPath(), stepTime: 0.6 }, "trot");
  const plan = any.plan.bind(s);
  let blocked = 0, limp = 0, most = 0;
  any.plan = () => {
    const t = plan();
    if (any.blocked) blocked++;
    for (let i = 0; i < 4; i++) if (any.share[i] > 0.5 && !t.extra[i * 3 + 1] && !t.extra[i * 3 + 2]) limp++;
    t.rates.forEach((r: number, j: number) => (most = Math.max(most, Math.abs(r * RATIO[j % 3]) / (2 * Math.PI))));
    return t;
  };
  run(s, 6);
  expect(blocked).toBeGreaterThan(0);
  expect(limp).toBe(0);
  expect(most).toBeLessThan(15.01);
  s.dispose();
});
it("knows a gait drawn backwards asks for backward speed", () => {
  const path = { ...defaultPath(), stepTime: 0.6 }, x0 = -16.8;
  const back = { ...path, anchors: path.anchors.map((a) => ({ ...a, x: 2 * x0 - a.x, hin: { x: -a.hin.x, y: a.hin.y }, hout: { x: -a.hout.x, y: a.hout.y } })) };
  expect(forward(path)).toBeCloseTo(166.7, 0);
  expect(forward(back)).toBeCloseTo(-166.7, 0);
  const s = make();
  s.gait(back, "trot");
  run(s, 6);
  expect(Math.abs((s as any).drift.x)).toBeLessThan(0.08);
  s.dispose();
});
