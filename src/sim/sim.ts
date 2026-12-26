// The simulated robot: MuJoCo physics, the same position-velocity loop the ODrives run,
// the gait from Motion, and the balance controller this screen tunes. No drawing here.
import type { MainModule, MjData, MjModel } from "@mujoco/mujoco";
import { checkPath } from "../gait/check";
import type { GaitPath, Timing } from "../gait/path";
import { PARAMS } from "../robot/params.gen";
import { BA, CR, L1, L2, legIK, OFF, Pose, reach, STAND, V2, v, vadd } from "../robot/kinematics";
import { hips, LEGS, RATIO, Robot, STEP, World, xml } from "./model";

const S = PARAMS.sim;
export const ROBOT: Robot = { mass: S.mass, length: S.hip_length, width: S.hip_width, torque: S.usable_torque };
export const WORLD: World = { friction: 0.8, slope: 0 };
export type Balance = { on: boolean; support: number; level: number; damping: number; step: number; height: number };
// support: share of the weight handed to the standing legs as torque, so the drives
// need not sag to find it. level: how much of the lean the legs take out. damping: s. step: s, how far a foot
// reaches toward a drift. height: mm above the stand pose.
export const BALANCE: Balance = { on: true, support: 1, level: 0.6, damping: 0.07, step: 0.1, height: 0 };
export type Pattern = "stand" | "trot" | "walk";
// Share of a step each leg is ahead by, FL FR RL RR.
const PHASE = { stand: [0, 0, 0, 0], trot: [0, 0.5, 0.5, 0], walk: [0.75, 0.25, 0, 0.5] } as const;
const PUSH = 0.1; // s
type XYZ = [number, number, number];
export type Reading = {
  time: number;
  position: XYZ; // body, app frame, m from the start
  quaternion: [number, number, number, number]; // x y z w, app frame
  angles: XYZ[]; // abduction, thigh, crank per leg
  poses: Pose[]; // linkage points per leg, straight from the physics
  feet: XYZ[]; // app frame, world
  roll: number; pitch: number; tilt: number; // degrees from level
  speed: number; // m/s, forward
  load: number; // largest motor torque over the limit, 0 to 1
  contact: boolean[];
  slip: boolean[];
  fell: boolean;
  blocked: boolean; // a foot target was outside the leg's reach
  pushing: XYZ | null; // N, app frame
};
/** Speed the gait asks for, mm/s. Negative when the feet on the ground travel forward. */
export const forward = (g: GaitPath) => (g.anchors[0].x - g.anchors[g.anchors.length - 1].x) / (g.stance * g.stepTime);
const clamp = (x: number, m: number) => Math.max(-m, Math.min(m, x));
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** How the thigh (a, b) and crank (c, d) turn as the foot moves along x and y. Null close to the dead point
 *  near 300 mm of leg length, where both turn together and no torque can hold the leg up. */
function slope(foot: V2) {
  const e = 1e-4, at = legIK(foot), dx = legIK({ x: foot.x + e, y: foot.y }), dy = legIK({ x: foot.x, y: foot.y + e });
  if (!at || !dx || !dy) return null;
  const a = (dx.qt - at.qt) / e, b = (dy.qt - at.qt) / e, c = (dx.qc - at.qc) / e, d = (dy.qc - at.qc) / e;
  const det = a * d - b * c;
  return Math.abs(det) < 10 ? null : { a, b, c, d, det };
}

export class Sim {
  balance: Balance = { ...BALANCE };
  private model: MjModel;
  private data: MjData;
  private mounts: ReturnType<typeof hips>;
  private timing?: Timing;
  private period = 1;
  private stance = 1;
  private speed = 0; // m/s, forward
  private path?: GaitPath;
  private next?: { path: GaitPath; pattern: Pattern; order: readonly number[] }; // starts once the robot stands
  protected share = [1, 1, 1, 1]; // of the weight, per leg
  private held = LEGS.map(() => ({ foot: STAND, ab: 0 })); // last foot each leg could reach
  private pattern: Pattern = "stand";
  private order: readonly number[] = PHASE.stand;
  private phase = 0;
  private blend = 0;
  private offset = LEGS.map(() => ({ x: 0, z: 0 }));
  private lift = LEGS.map(() => ({ x: 0, z: 0 }));
  private aim = LEGS.map(() => ({ x: 0, z: 0 })); // where the foot will land
  private drift = { x: 0, z: 0 };
  private swinging = LEGS.map(() => false);
  private last: number[] = [];
  private integral: number[] = [];
  private up = [0, 1, 0];
  private late: { up: number[]; heading: XYZ }[] = []; // what the IMU has not delivered yet
  private felt = { up: [0, 1, 0], heading: [1, 0, 0] as XYZ };
  private rate = [0, 0];
  private lean = LEGS.map(() => 0);
  private grade = [0, 0]; // slow part of the lean: the slope underfoot
  private height = 0;
  // Set by a program (sequence.ts), all at rest otherwise.
  moved: XYZ[] = LEGS.map(() => [0, 0, 0]); // each foot from where stand or the gait puts it, m
  raised = [0, 0, 0, 0]; // 1 when a foot is held up and carries nothing
  boost = 0; // m/s2, extra push from the legs
  turning = 0; // rad/s, to the left
  private goal = 0; // heading to hold, rad to the left of the start
  private fell = false;
  private blocked = false;
  private force: XYZ | null = null;
  private until = 0;
  private peak = 0;

  constructor(private mj: MainModule, readonly robot: Robot, readonly world: World) {
    this.mounts = hips(robot);
    this.model = mj.MjModel.from_xml_string(xml(robot, world))!;
    this.data = new mj.MjData(this.model);
    this.reset();
  }
  dispose() {
    this.data.delete();
    this.model.delete();
  }
  private pose(leg: number, p: Pose, ab = 0) {
    const q = this.data.qpos, a = 7 + leg * 5;
    const shin = Math.atan2(p.F.y - p.K.y, p.F.x - p.K.x), rod = Math.atan2(p.R.y - p.C.y, p.R.x - p.C.x);
    q[a] = ab; q[a + 1] = p.qt; q[a + 2] = shin - p.qt; q[a + 3] = p.qc; q[a + 4] = rod - p.qc;
  }
  reset() {
    this.mj.mj_resetData(this.model, this.data);
    const p = legIK(STAND)!, slope = (this.world.slope * Math.PI) / 180, q = this.data.qpos;
    for (let i = 0; i < 4; i++) this.pose(i, p);
    // Start parallel to the ground with the feet just touching.
    const h = S.foot_radius - STAND.y;
    q[0] = Math.sin(slope) * h; q[1] = 0; q[2] = Math.cos(slope) * h;
    q[3] = Math.cos(slope / 2); q[4] = 0; q[5] = Math.sin(slope / 2); q[6] = 0;
    this.offset = LEGS.map(() => ({ x: 0, z: 0 }));
    this.lift = LEGS.map(() => ({ x: 0, z: 0 }));
    this.swinging = LEGS.map(() => false);
    this.aim = LEGS.map(() => ({ x: 0, z: 0 }));
    this.drift = { x: 0, z: 0 };
    this.last = [];
    this.held = LEGS.map(() => ({ foot: STAND, ab: 0 }));
    this.integral = Array(12).fill(0);
    this.rate = [0, 0];
    this.lean = LEGS.map(() => 0);
    this.grade = [0, 0];
    this.moved = LEGS.map(() => [0, 0, 0]);
    this.raised = [0, 0, 0, 0];
    this.boost = this.turning = this.goal = 0;
    this.easing = false;
    this.phase = this.blend = this.peak = 0;
    this.height = this.balance.height;
    this.fell = this.blocked = false;
    this.force = null;
    this.mj.mj_forward(this.model, this.data);
    this.up = this.upward();
    this.felt = { up: this.up, heading: this.heading() };
    this.late = Array(Math.round(S.imu_delay / STEP)).fill(this.felt);
  }
  /** Foot path and leg order. Returns why the gait cannot be used, or "". */
  gait(path: GaitPath | null, pattern: Pattern, order: readonly number[] = PHASE[pattern]) {
    if (pattern === "stand" || !path) {
      this.walking = false;
      this.next = undefined;
      return "";
    }
    const check = checkPath(path);
    if (!check.ok) return check.reason!;
    // Another leg order or foot path would make the feet jump. Stand in between, as the firmware insists.
    const p = this.path, same = p && order.every((x, i) => x === this.order[i]) && p.stance === path.stance && p.stanceFlat === path.stanceFlat &&
      JSON.stringify(p.anchors) === JSON.stringify(path.anchors);
    if (this.pattern !== "stand" && !same) {
      this.next = { path, pattern, order };
      this.walking = false;
      return "";
    }
    this.next = undefined;
    this.path = path;
    this.speed = forward(path) / 1000;
    this.timing = check.timing;
    this.period = path.stepTime;
    this.stance = path.stance;
    if (this.pattern === "stand") this.phase = 0;
    this.pattern = pattern;
    this.order = order;
    this.walking = true;
    return "";
  }
  private walking = false;
  /** Drop what a program was doing. The feet go back over half a second. */
  rest() {
    this.boost = this.turning = 0;
    this.raised = [0, 0, 0, 0];
    this.gait(null, "stand");
    this.easing = true;
  }
  private easing = false;
  /** What the legs are doing now. A gait that was asked to stop still counts until it stands. */
  get doing(): Pattern | null { return this.next || (!this.walking && this.pattern !== "stand") ? null : this.pattern; }
  friction(mu: number) {
    this.world.friction = mu;
    this.model.geom_friction[0] = mu;
  }
  /** N for 0.1 s. Angle 0 pushes forward, 90 degrees pushes left. */
  push(newton: number, angle: number) {
    const [x, , z] = this.heading();
    const f = -Math.cos(angle), s = Math.sin(angle); // in the body's own level frame
    this.shove(newton, [f * x - s * z, f * z + s * x]);
  }
  /** The same push along a level direction of the world, app frame x and z. */
  shove(newton: number, [x, z]: readonly [number, number]) {
    this.force = [newton * x, 0, newton * z];
    this.until = this.data.time + PUSH;
  }
  /** Body rear axis, level, app frame. */
  private heading(): XYZ {
    const m = this.data.xmat, x = m[9], z = -m[12], k = Math.hypot(x, z) || 1;
    return [x / k, 0, z / k];
  }
  /** World up seen from the body, app frame. */
  private upward() {
    const m = this.data.xmat; // rows: world axes, columns: body axes
    return [m[15], m[17], -m[16]];
  }
  step() {
    const d = this.data;
    const f = d.xfrc_applied;
    if (this.force && d.time >= this.until) this.force = null;
    f[6] = this.force?.[0] ?? 0; f[7] = -(this.force?.[2] ?? 0); f[8] = 0;
    if (this.fell) d.ctrl.fill(0);
    else this.control();
    this.mj.mj_step(this.model, d);
    this.judge();
  }
  private control() {
    this.drive(this.plan());
  }
  /** The balance controller: joint angles, their speeds, and extra torque. firmware/argos_robot/balance.h
   *  is the same law on the Teensy; firmware/test/balance.ts holds the two together. */
  private plan() {
    const d = this.data, b = this.balance;
    // Damping tuned on an instant IMU shakes the real robot, so this one is late too.
    this.late.push({ up: this.upward(), heading: this.heading() });
    this.felt = this.late.shift()!;
    const up = this.felt.up;
    for (const [i, k] of [[0, 0], [1, 2]]) this.rate[i] += 0.05 * ((up[k] - this.up[k]) / STEP - this.rate[i]); // 20 ms filter
    this.up = up;
    [0, 2].forEach((k, i) => (this.grade[i] = b.on ? clamp(this.grade[i] + b.level * up[k] * STEP * 1.5, 0.27) : 0));
    if (this.easing) {
      let left = 0;
      this.moved = this.moved.map((m) => m.map((x) => { const y = x - clamp(x, 0.12 * STEP); left += Math.abs(y); return y; }) as XYZ);
      this.easing = left > 0;
    }
    this.blend = Math.max(0, Math.min(1, this.blend + (this.walking ? STEP : -STEP)));
    if (!this.walking && !this.blend) {
      this.pattern = "stand";
      if (this.next) this.gait(this.next.path, this.next.pattern, this.next.order);
    }
    if (this.pattern !== "stand") this.phase = (this.phase + STEP / this.period) % 1;
    this.height += clamp(b.height - this.height, 0.03 * 1000 * STEP); // 30 mm/s
    const amount = smooth(this.blend);
    // Drift from the speed the gait asks for, in the body's level frame.
    const [hx, , hz] = this.heading(), vx = d.qvel[0], vz = -d.qvel[1];
    const want = this.pattern === "stand" ? 0 : -amount * this.speed;
    const drift = this.drift;
    drift.x += (STEP / 0.03) * (vx * hx + vz * hz - want - drift.x);
    drift.z += (STEP / 0.03) * (vz * hx - vx * hz - drift.z);
    this.blocked = false;
    const targets: number[] = [], extra: number[] = [];
    // Hold the heading it started with: standing feet turn the body, swinging feet reset.
    const facing = Math.atan2(this.felt.heading[2], this.felt.heading[0]);
    this.goal += this.turning * amount * STEP;
    let off0 = facing + this.goal;
    off0 -= 2 * Math.PI * Math.round(off0 / (2 * Math.PI));
    if (this.turning && Math.abs(off0) > 0.4) this.goal -= off0 - clamp(off0, 0.4); // never aim further than it can keep up with
    const turn = b.on ? clamp(1.5 * off0, 0.4) * amount : 0; // rad/s
    // Share of the weight per leg, handed over during the last and first 12% of a step.
    const share = this.share = LEGS.map((_, i) => {
      if (this.pattern === "stand") return 1 - this.raised[i];
      const u = (this.phase + this.order[i]) % 1, edge = Math.min(0.12, this.stance / 3);
      const w = u >= this.stance ? 0 : smooth(Math.min(u, this.stance - u) / edge + 0.05);
      return 1 + amount * (w - 1);
    });
    const total = share.reduce((x, y) => x + y, 0) || 1;
    for (let i = 0; i < 4; i++) {
      let foot: V2 = STAND, off = this.offset[i];
      if (this.timing && this.pattern !== "stand") {
        const u = (this.phase + this.order[i]) % 1;
        const p = this.timing.at(u * this.period).p;
        foot = { x: STAND.x + amount * (p.x / 1000 - STAND.x), y: STAND.y + amount * (p.y / 1000 - STAND.y) };
        const swing = u >= this.stance;
        if (swing && !this.swinging[i]) this.lift[i] = { ...off };
        this.swinging[i] = swing;
        const [mx, , mz] = this.mounts[i], half = (this.stance * this.period) / 2;
        const spin = { x: -turn * (mz + off.z), z: turn * (mx + foot.x + off.x) };
        if (!swing) this.offset[i] = off = { x: clamp(off.x + spin.x * STEP, 0.08), z: clamp(off.z + spin.z * STEP, 0.08) };
        else {
          const done = (u - this.stance) / (1 - this.stance), s = smooth(done), gain = b.on ? b.step * amount : 0;
          // Commit to a landing spot before touchdown. Chasing it to the end makes the hip lunge.
          if (done < 0.65) this.aim[i] = { x: clamp(gain * drift.x - spin.x * half, 0.06), z: clamp(gain * drift.z - spin.z * half, 0.06) };
          const to = this.aim[i];
          off = this.offset[i] = { x: this.lift[i].x + s * (to.x - this.lift[i].x), z: this.lift[i].z + s * (to.z - this.lift[i].z) };
        }
      }
      const [mx, , mz] = this.mounts[i];
      const [ox, oy, oz] = this.moved[i], x = foot.x + off.x + ox, z = off.z + oz;
      let y = foot.y - this.height / 1000 + oy;
      if (b.on) {
        // Shorten the legs on the high side, lengthen the low side.
        const lean = (mx + x) * (b.level * up[0] + this.grade[0] + b.damping * this.rate[0]) + (mz + z) * (b.level * up[2] + this.grade[1] + b.damping * this.rate[1]);
        this.lean[i] += (STEP / 0.02) * (clamp(lean, 0.07) - this.lean[i]);
      } else this.lean[i] -= (STEP / 0.02) * this.lean[i];
      y += this.lean[i];
      const long = -Math.hypot(y, z), r = reach({ x, y: long });
      const W = b.on ? (b.support * this.robot.mass * (9.81 + this.boost) * share[i]) / total : 0;
      // Paths stop at 140 degrees of opening. Balance may use what is left, up to slope()'s limit.
      if ((r.status === "ok" || r.status === "straight") && slope({ x, y: long })) {
        this.held[i] = { foot: { x, y: long }, ab: Math.atan2(-z, -y) };
        targets.push(Math.atan2(-z, -y), r.pose!.qt, r.pose!.qc);
      }
      else {
        this.blocked = true;
        targets.push(...(this.last.length ? this.last.slice(i * 3, i * 3 + 3) : [0, legIK(STAND)!.qt, legIK(STAND)!.qc]));
      }
      extra.push(...this.carry(this.held[i].foot, this.held[i].ab, W));
    }
    // Coming back into reach is a jump on paper. Ask for no more than the motor can do.
    if (this.last.length) targets.forEach((q, j) => {
      const most = (PARAMS.gait_limits.vel_limit * 2 * Math.PI * STEP) / RATIO[j % 3];
      targets[j] = this.last[j] + clamp(q - this.last[j], most);
    });
    const rates = targets.map((q, j) => (this.last.length ? (q - this.last[j]) / STEP : 0));
    this.last = targets;
    return { targets, rates, extra };
  }
  /** The S1 cascade in motor units: position error -> speed -> torque. */
  private drive({ targets, rates, extra }: { targets: number[]; rates: number[]; extra: number[] }) {
    const d = this.data, g = S.drive_gains, limit = this.robot.torque;
    let most = 0;
    for (let j = 0; j < 12; j++) {
      const leg = Math.floor(j / 3), a = j % 3, slot = [0, 1, 3][a], k = RATIO[a], turns = k / (2 * Math.PI);
      const q = d.qpos[7 + leg * 5 + slot], v = d.qvel[6 + leg * 5 + slot];
      const speed = clamp(g.pos * (targets[j] - q) * turns + rates[j] * turns, PARAMS.gait_limits.vel_limit);
      const error = speed - v * turns;
      const raw = k * (g.vel * error + this.integral[j]) + extra[j];
      // Stop winding up while saturated.
      if (Math.abs(raw) < limit || raw * error < 0) this.integral[j] = clamp(this.integral[j] + g.vel_int * error * STEP, limit / k);
      const torque = clamp(raw, limit);
      d.ctrl[j] = torque;
      most = Math.max(most, Math.abs(torque) / limit);
    }
    this.peak = Math.max(most, this.peak * (1 - STEP / 0.3)); // short memory so a spike is readable
  }
  /** Joint torques that press the foot down with W newtons (virtual work). */
  private carry(foot: V2, ab: number, W: number) {
    if (!W) return [0, 0, 0];
    const { a, c, det } = slope(foot)!; // only called for a foot that passed it
    const down = -W * Math.cos(ab); // along the leg plane
    return [-W * -foot.y * Math.sin(ab), (down * -c) / det, (down * a) / det];
  }
  /** Height of the body above the ground plane. */
  private clearance() {
    const s = (this.world.slope * Math.PI) / 180, q = this.data.qpos;
    return q[0] * Math.sin(s) + q[2] * Math.cos(s);
  }
  private judge() {
    if (this.fell) return;
    if (this.upward()[1] < Math.cos(Math.PI / 4) || this.clearance() < 0.1) this.fell = true;
  }
  torques() { return Array.from(this.data.ctrl as Float64Array); }
  mass() { return (this.model.body_mass as Float64Array).reduce((a, b) => a + b, 0); }
  weight() { return [0, 1, 2, 3].reduce((a, i) => a + this.data.sensordata[i * 13], 0); }
  /** Worst opening of the four-bar loops, m. */
  gap() {
    const s = this.data.sensordata;
    return Math.max(...[0, 1, 2, 3].map((i) => Math.hypot(...[0, 1, 2].map((k) => s[i * 13 + 7 + k] - s[i * 13 + 10 + k]))));
  }
  /** Pose every leg at a foot position without physics. For checking the model. */
  probe(foot: V2) {
    const p = legIK(foot);
    if (!p) return null;
    this.mj.mj_resetData(this.model, this.data);
    this.data.qpos[2] = 1;
    for (let i = 0; i < 4; i++) this.pose(i, p);
    this.mj.mj_forward(this.model, this.data);
    const s = this.data.sensordata;
    const feet = this.mounts.map(([mx], i) => ({ x: s[i * 13 + 1] - mx, y: s[i * 13 + 3] - 1 }));
    return { feet, gap: this.gap() };
  }
  /** A point of a leg's drawing in the world, app frame. */
  world3(leg: number, p: V2): XYZ {
    const m = this.data.xmat, o = this.data.xpos, q = this.data.qpos[7 + leg * 5];
    const [hx, , hz] = this.mounts[leg], x = hx + p.x, y = p.y * Math.cos(q), z = hz + p.y * Math.sin(q); // body, app frame
    const at = (r: number) => o[3 + r] + m[9 + r * 3] * x - m[10 + r * 3] * z + m[11 + r * 3] * y;
    return [at(0), at(2), -at(1)];
  }
  read(): Reading {
    const d = this.data, q = d.qpos, s = d.sensordata, up = this.upward(), deg = 180 / Math.PI;
    const [hx, , hz] = this.heading();
    const contact = LEGS.map((_, i) => s[i * 13] > 1);
    return {
      time: d.time,
      position: [q[0], q[2], -q[1]],
      quaternion: [q[4], q[6], -q[5], q[3]],
      angles: LEGS.map((_, i) => [q[7 + i * 5], q[8 + i * 5], q[10 + i * 5]]),
      poses: LEGS.map((_, i) => {
        const a = 7 + i * 5, qt = q[a + 1], qc = q[a + 3], at = (r: number, t: number) => v(r * Math.cos(t), r * Math.sin(t));
        const K = at(L1, qt), C = at(CR, qc), shin = qt + q[a + 2];
        return { qt, qc, K, C, F: vadd(K, at(L2, shin)), R: vadd(K, at(BA, shin + OFF)) };
      }),
      feet: LEGS.map((_, i) => [s[i * 13 + 1], s[i * 13 + 3], -s[i * 13 + 2]]),
      roll: Math.atan2(up[2], up[1]) * deg,
      pitch: Math.atan2(up[0], up[1]) * deg,
      tilt: Math.acos(Math.min(1, up[1])) * deg,
      speed: -(d.qvel[0] * hx - d.qvel[1] * hz),
      load: this.peak,
      contact,
      slip: contact.map((c, i) => c && (this.pattern === "stand" || !this.swinging[i]) && Math.hypot(s[i * 13 + 4], s[i * 13 + 5], s[i * 13 + 6]) > 0.08),
      fell: this.fell,
      blocked: this.blocked,
      pushing: this.force,
    };
  }
}
