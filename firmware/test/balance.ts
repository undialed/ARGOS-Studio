// Runs the robot firmware's own balance code against the simulated robot.
//   parity:  given the same inputs, it commands the same as Sim.
//   closed:  it keeps the MuJoCo robot up through BNO085 reports, encoder readings, a 500 Hz loop
//            and ODrive frames, with delay and noise. Simulation only.
import load from "@mujoco/mujoco";
import { execFileSync, spawn } from "node:child_process";
import { openSync, readSync, writeSync } from "node:fs";
import { defaultPath } from "../../src/gait/path";
import { hipTurns } from "../../src/robot/kinematics";
import { RATIO, STEP } from "../../src/sim/model";
import { BALANCE, Pattern, ROBOT, Robot, Sim, WORLD } from "../../src/sim/sim";
import { PARAMS } from "../../src/robot/params.gen";
import { checkPath } from "../../src/gait/check";

const [bin, dir] = process.argv.slice(2);
execFileSync("mkfifo", [`${dir}/in`, `${dir}/out`]);
const child = spawn(bin, [`${dir}/in`, `${dir}/out`], { stdio: "inherit" });
const tx = openSync(`${dir}/in`, "w"), rx = openSync(`${dir}/out`, "r");
const ask = (op: number, f: number[], n: number) => {
  const head = Buffer.from(new Uint32Array([op, f.length]).buffer);
  writeSync(tx, Buffer.concat([head, Buffer.from(new Float32Array(f).buffer)]));
  const back = new Uint8Array(n * 4);
  for (let at = 0; at < back.length; ) {
    const got = readSync(rx, back, at, back.length - at, null);
    if (!got) throw new Error("firmware process ended");
    at += got;
  }
  return Array.from(new Float32Array(back.buffer));
};
const mj = (await load()) as any;
let failed = 0;
const expect = (ok: boolean, what: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

const begin = (b = {}, robot: Robot = ROBOT, mirrored = false) => {
  const t = { ...BALANCE, ...b };
  ask(0, [+t.on, t.support, t.level, t.damping, t.step, t.height, robot.mass, robot.length, robot.width, +mirrored], 1);
  return t;
};
const PATTERNS = ["stand", "trot", "walk"];
const send = (pattern: Pattern, stepTime: number) => {
  const path = { ...defaultPath(), stepTime }, { timing } = checkPath(path), pts: number[] = [], n = 1000;
  for (let i = 0; i <= n; i++) { const { p } = timing.at(((i % n) / n) * stepTime); pts.push(p.x / 1000, p.y / 1000); }
  if (!ask(1, [PATTERNS.indexOf(pattern), stepTime, path.stance, ...pts], 1)[0]) throw new Error("gait refused");
  return path;
};

// ---- same numbers on both sides ----
{
  const own = ask(5, [], 11), b = BALANCE, S = PARAMS.sim;
  const app = [+b.on, b.support, b.level, b.damping, b.step, b.height, S.mass, S.hip_length, S.hip_width, S.usable_torque, PARAMS.gait_limits.vel_limit];
  expect(app.every((x, i) => Math.abs(x - own[i]) < 1e-5), "starts from the same tuning and robot size as Sim");
}
// ---- parity ----
const RATE = 1.5; // rad/s; both differentiate angles over 1 ms, so rounding shows here first
for (const [pattern, stepTime, slope, push] of [["stand", 1, 8, 60], ["trot", 0.6, 0, 60], ["trot", 1, 5, 0], ["walk", 0.8, 0, 50]] as const) {
  const s = new Sim(mj, ROBOT, { ...WORLD, slope }), any = s as any;
  s.balance = begin({ height: pattern === "stand" ? 10 : 0 });
  const plan = any.plan.bind(s);
  let angle = 0, torque = 0, rate = 0, before = any.upward();
  any.plan = () => {
    const [hx, , hz] = any.heading(), t = plan(), { up, heading } = any.felt, vx = any.data.qvel[0], vz = -any.data.qvel[1];
    const r = ask(2, [STEP, ...up, (up[0] - before[0]) / STEP, (up[2] - before[2]) / STEP, Math.atan2(heading[2], heading[0]), vx * hx + vz * hz, vz * hx - vx * hz], 38);
    before = up;
    for (let j = 0; j < 12; j++) {
      angle = Math.max(angle, Math.abs(r[2 + j] - t.targets[j]));
      torque = Math.max(torque, Math.abs(r[26 + j] - t.extra[j]));
      rate = Math.max(rate, Math.abs(r[14 + j] - t.rates[j]));
    }
    return t;
  };
  if (pattern !== "stand") s.gait(send(pattern, stepTime), pattern);
  for (let i = 0; i < 4000; i++) { if (push && i === 2000) s.push(push, 1); s.step(); }
  expect(angle < 0.002 && torque < 0.2 && rate < RATE, `same as Sim: ${pattern} ${stepTime} s, slope ${slope}, push ${push} N: worst ${(angle * 57.3).toFixed(3)} deg, ${torque.toFixed(3)} Nm, ${rate.toFixed(2)} rad/s`);
  s.dispose();
}

// ---- closed loop ---- (IMU 10 ms and joints 3 ms old unless said otherwise)
let seed = 1;
const noise = () => { // unit normal, repeatable
  const u = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  return Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
};
type Run = { pattern?: Pattern; stepTime?: number; slope?: number; push?: number; seconds?: number; balance?: object; real?: Partial<Robot>;
  delay?: number; late?: number; imuGone?: number; gyroGone?: number; jointsGone?: number; lost?: number; own?: boolean; mirrored?: boolean; friction?: number; quiet?: boolean };
function run(o: Run) {
  const { pattern = "stand", stepTime = 0.6, slope = 0, push = 0, seconds = 10, delay = 10, late = 3, mirrored = false } = o;
  const s = new Sim(mj, { ...ROBOT, ...o.real }, { ...WORLD, slope, friction: o.friction ?? WORLD.friction }), any = s as any, d = any.data;
  begin(o.balance, ROBOT, mirrored); // the firmware always believes the nominal robot
  const zero = [0, PARAMS.joints.hip.zero_deg, PARAMS.joints.knee.zero_deg], per = [PARAMS.joints.hip, PARAMS.joints.hip, PARAMS.joints.knee].map((j) => j.deg_per_turn);
  const flip = (j: number) => (j % 3 === 0 ? (j % 2 ? -1 : 1) : mirrored && j >= 6 ? -1 : 1); // motor against joint
  const seen: number[][] = [];
  let hold: any, released = false, releasedAt = -1, tippedAt = -1, ms = 0, maxTilt = 0, err = 0, n = 0, sat = 0, stood = -1, spin = 0;
  any.plan = () => {
    const w = d.qvel.slice(3, 6), q = d.qpos; // MuJoCo body axes: x rear, y right, z up
    // The sensor sits X forward, Y left, Z up: MuJoCo's body turned half round about z.
    const [a, b, c, e] = [q[3], q[4], q[5], q[6]]; // w x y z, times (0,0,0,1)
    const quat = [c, -b, a, -e], gyro = [-w[0], -w[1], w[2]];
    const joints: number[] = [];
    for (let j = 0; j < 12; j++) {
      const slot = Math.floor(j / 3) * 5 + [0, 1, 3][j % 3], g = per[j % 3], f = flip(j);
      joints.push((f * (q[7 + slot] * 57.29578 - zero[j % 3])) / g, (f * d.qvel[6 + slot] * 57.29578) / g + 0.03 * (o.quiet ? 0 : noise()));
    }
    seen.push([...quat, ...gyro.map((x) => x + (o.quiet ? 0 : 0.02 * noise() + 0.01)), ...joints]);
    if (seen.length > 64) seen.shift();
    if (ms % 2 === 0) {
      const ago = (k: number) => seen[Math.max(0, seen.length - 1 - k)], gone = (t?: number) => t !== undefined && ms > t;
      // Nothing arrives together: gyro and rotation take turns, and so do the two halves of the joints.
      const imu = gone(o.imuGone) ? 0 : ms % 4 === 0 ? +!gone(o.gyroGone) : 2;
      const enc = (ms % 4 === 0 ? 0b010101010101 : 0b101010101010) & (gone(o.jointsGone) ? ~(o.lost ?? 0xfff) : ~0);
      const r = ask(3, [ms, 0.002, imu, enc, ...ago(delay).slice(0, 7), ...ago(late).slice(7)], 42);
      if (tippedAt < 0 && any.upward()[1] < Math.SQRT1_2) tippedAt = ms;
      if (!r[0] && !released && ms > 20) { released = true; releasedAt = ms; }
      if (r[3] && stood < 0 && ms > 100) stood = ms;
      if (ms > 1000 && r[4]) { const [hx, , hz] = any.heading(); err += Math.abs(r[1] - (d.qvel[0] * hx - d.qvel[1] * hz)); n++; }
      if (!r.every(Number.isFinite)) throw new Error("not a number");
      const f = r.slice(6);
      hold = { targets: [], rates: [], extra: [] };
      for (let j = 0; j < 12; j++) {
        const g = per[j % 3];
        hold.targets.push((f[j * 3] * g * flip(j) + zero[j % 3]) / 57.29578);
        hold.rates.push((f[j * 3 + 1] * g * flip(j)) / 57.29578);
        hold.extra.push((f[j * 3 + 2] * 360 * flip(j)) / g);
      }
    }
    ms++;
    return hold;
  };
  const drive = any.drive.bind(s);
  any.drive = (t: any) => (released ? d.ctrl.fill(0) : drive(t));
  if (pattern !== "stand") o.own ? ask(6, [PATTERNS.indexOf(pattern), stepTime], 1) : send(pattern, stepTime);
  let x3 = 0, down = 0;
  for (let i = 0; i < seconds * 1000; i++) {
    if (push && (i === 4000 || i === 7000)) s.push(push, i === 4000 ? Math.PI / 2 : -Math.PI / 2);
    s.step();
    if (any.fell) any.plan(); // the physics gives up at once; let the firmware notice by itself
    if (i === 3000) x3 = s.read().position[0];
    if (i > 1000) { const r = s.read(); maxTilt = Math.max(maxTilt, r.tilt); if (s.torques().some((t) => Math.abs(t) > 15.9)) sat++; if (r.fell && (down += 1) > 200) break; }
  }
  const r = s.read();
  spin = (Math.atan2(any.heading()[2], any.heading()[0]) * 180) / Math.PI;
  const out = { fell: r.fell, tilt: maxTilt, speed: (-(r.position[0] - x3) / (seconds - 3)) * 1000, error: (err / Math.max(1, n)) * 1000, released, releasedAt, tippedAt, stood, spin, sat: (100 * sat) / (seconds * 1000), height: r.position[1] };
  s.dispose();
  return out;
}
const say = (r: ReturnType<typeof run>) => `lean ${r.tilt.toFixed(1)} deg, ${r.speed.toFixed(0)} mm/s, speed estimate off by ${r.error.toFixed(0)} mm/s, heading ${r.spin.toFixed(0)} deg, at torque limit ${r.sat.toFixed(1)} %`;
const upright = (name: string, o: Run, more: (r: ReturnType<typeof run>) => boolean = () => true) => {
  const r = run(o);
  expect(!r.fell && !r.released && more(r), `${name}: ${r.fell ? "FELL, " : ""}${say(r)}`);
};
if (hipTurns(0) > 0 || Math.abs(RATIO[1] - 360 / PARAMS.joints.hip.deg_per_turn) > 1e-6) throw new Error("gearing changed, update this test");
upright("stand", {}, (r) => r.tilt < 2);
upright("stand on 10 deg", { slope: 10 });
upright("stand, pushed 80 N", { push: 80 });
upright("trot 0.6 s", { pattern: "trot" }, (r) => r.speed > 100);
upright("trot 0.6 s, mirrored rear motors", { pattern: "trot", mirrored: true }, (r) => r.speed > 100);
upright("trot 0.6 s, the sketch's own step", { pattern: "trot", own: true }, (r) => r.speed > 100);
upright("trot 0.8 s", { pattern: "trot", stepTime: 0.8 }, (r) => r.speed > 60);
upright("trot, pushed 60 N", { pattern: "trot", push: 60 });
upright("trot up 8 deg", { pattern: "trot", slope: 8 });
upright("walk 0.8 s", { pattern: "walk", stepTime: 0.8 }, (r) => r.speed > 40);
// One push says little: at 60 N it is a matter of the moment (6 of 8 fell with the links of 2026-12-24, 4 of 8 with the older ones).
for (let k = 0; k < 8; k++) { seed = 11 + k * 97; upright(`walk ${(0.8 + k * 0.01).toFixed(2)} s, pushed 40 N`, { pattern: "walk", stepTime: 0.8 + k * 0.01, push: 40 }); }
seed = 1;
for (const delay of [0, 15, 20]) upright(`trot, pushed 50 N, sensors ${delay} ms late`, { pattern: "trot", push: 50, delay }, (r) => r.sat < 1 && r.speed > 100);
upright("trot, robot 20 % heavier than believed", { pattern: "trot", push: 50, real: { mass: ROBOT.mass * 1.2 } });
upright("trot, robot 20 % lighter", { pattern: "trot", push: 50, real: { mass: ROBOT.mass * 0.8 } });
upright("trot, robot 40 mm wider and longer", { pattern: "trot", push: 50, real: { width: 0.27, length: 0.38 } });
upright("trot, grip 0.4", { pattern: "trot", push: 40, friction: 0.4 });
upright("IMU lost while trotting: stops and stands", { pattern: "trot", imuGone: 4500 }, (r) => r.stood > 4500 && r.stood < 6000);
upright("only the gyro lost while trotting: stops and stands", { pattern: "trot", gyroGone: 4500 }, (r) => r.stood > 4500 && r.stood < 6000);
for (const lost of [0xfff, 1 << 7]) {
  const r = run({ pattern: "trot", jointsGone: 4500, lost });
  expect(r.releasedAt > 4750 && r.releasedAt < 4850, `${lost === 0xfff ? "all joints" : "one joint"} silent at 4500 ms: releases at ${r.releasedAt} ms`);
}
for (const gyroGone of [undefined, 3900]) {
  const r = run({ push: 200, gyroGone });
  expect(r.tippedAt > 0 && r.releasedAt >= r.tippedAt && r.releasedAt - r.tippedAt <= 20, `pushed over${gyroGone ? " with a dead gyro" : ""}: past 45 deg at ${r.tippedAt} ms, releases at ${r.releasedAt} ms`);
}
{ // the shake that instant sensors hide: this must stay visible to the test
  const r = run({ pattern: "trot", balance: { damping: 0.2 } });
  expect(r.sat > 5, `damping 0.2 shakes with a late IMU: ${say(r)}`);
}
child.kill();
process.exit(failed ? 1 : 0);
