import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PARAMS } from "./params.gen";
import { BA, CR, hipTurns, kneeTurns, L1, legFK, legIK, opening, PR, reach, STAND, thighRad, crankRad } from "./kinematics";
import { checkPath } from "../gait/check";
import { defaultPath } from "../gait/path";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
// The bench sketch lives beside this folder and is not published, so its checks only run where it exists.
const bench = resolve(root, "../bringup/leg_bench"), hasBench = existsSync(bench);
const legModel = hasBench ? readFileSync(resolve(bench, "leg_model.h"), "utf8") : "";
const sketch = hasBench ? readFileSync(resolve(bench, "leg_bench.ino"), "utf8") : "";
const num = (src: string, name: string) => {
  const m = src.match(new RegExp(`\\b${name}\\s*=\\s*(-?[\\d.]+)f?`));
  if (!m) throw new Error(`${name} not found`);
  return parseFloat(m[1]);
};

describe.skipIf(!hasBench)("argos.yaml matches the sketch", () => {
  it("leg geometry and turn mappings (leg_model.h)", () => {
    expect(num(legModel, "L1")).toBe(PARAMS.leg.thigh);
    expect(num(legModel, "L2")).toBe(PARAMS.leg.shin);
    expect(num(legModel, "CR")).toBe(PARAMS.leg.crank);
    expect(num(legModel, "BA")).toBe(PARAMS.leg.back_arm);
    expect(num(legModel, "PR")).toBe(PARAMS.leg.pushrod);
    expect(num(legModel, "OFF")).toBe(PARAMS.leg.back_arm_offset_deg);
    expect(num(legModel, "HIP_DEG_PER_TURN")).toBe(PARAMS.joints.hip.deg_per_turn);
    expect(num(legModel, "QT0_DEG")).toBe(PARAMS.joints.hip.zero_deg);
    expect(num(legModel, "KNEE_DEG_PER_TURN")).toBe(PARAMS.joints.knee.deg_per_turn);
    expect(num(legModel, "QC0_DEG")).toBe(PARAMS.joints.knee.zero_deg);
  });
  it("stand pose, speed limit and soft limits (leg_bench.ino)", () => {
    expect(num(sketch, "STAND_X")).toBe(PARAMS.stand.foot[0]);
    expect(num(sketch, "STAND_Y")).toBe(PARAMS.stand.foot[1]);
    expect(num(sketch, "V_VEL_LIM")).toBe(PARAMS.gait_limits.vel_limit);
    expect(num(sketch, "G_LEN_MAX")).toBe(PARAMS.gait_limits.step_length_max);
    expect(num(sketch, "G_HEIGHT_MAX")).toBe(PARAMS.gait_limits.step_height_max);
    expect(num(sketch, "G_T_MIN")).toBe(PARAMS.gait_limits.step_time[0]);
    expect(num(sketch, "G_T_MAX")).toBe(PARAMS.gait_limits.step_time[1]);
    expect(sketch).toContain(`{"hip", 1, ${PARAMS.joints.hip.soft_limits[0].toFixed(2)}f, ${PARAMS.joints.hip.soft_limits[1].toFixed(2)}f`);
    expect(sketch).toContain(`{"knee", 2, ${PARAMS.joints.knee.soft_limits[0].toFixed(2)}f, ${PARAMS.joints.knee.soft_limits[1].toFixed(2)}f`);
  });
});

describe.skipIf(!hasBench)("generated/argos_params.h", () => {
  it("has the same values as leg_model.h and leg_bench.ino", () => {
    const hdr = readFileSync(resolve(root, "generated/argos_params.h"), "utf8");
    for (const n of ["L1", "L2", "CR", "BA", "PR", "OFF", "HIP_DEG_PER_TURN", "QT0_DEG", "KNEE_DEG_PER_TURN", "QC0_DEG"])
      expect(num(hdr, n)).toBe(num(legModel, n));
    for (const n of ["STAND_X", "STAND_Y", "V_VEL_LIM", "G_T_MIN", "G_T_MAX", "G_LEN_MAX", "G_HEIGHT_MAX"])
      expect(num(hdr, n)).toBe(num(sketch, n));
    expect(hdr).not.toMatch(/(?<![\d.])\d+f\b/); // every float literal has a decimal point
  });
});

describe("kinematics port", () => {
  it("stand pose gives hip -1.393, knee -0.896 turns (sketch comment)", () => {
    const p = legIK(STAND)!;
    expect(p).not.toBeNull();
    expect(hipTurns(p.qt)).toBeCloseTo(-1.393, 3);
    expect(kneeTurns(p.qc)).toBeCloseTo(-0.896, 3);
  });
  it("FK round-trips IK over the reachable grid", () => {
    let n = 0;
    for (let x = -0.12; x <= 0.12; x += 0.01)
      for (let y = -0.31; y <= -0.15; y += 0.01) {
        const p = legIK({ x, y });
        if (!p) continue;
        const f = legFK(p.qt, p.qc)!;
        expect(f).not.toBeNull();
        expect(f.x).toBeCloseTo(x, 6);
        expect(f.y).toBeCloseTo(y, 6);
        n++;
      }
    expect(n).toBeGreaterThan(100);
  });
  it("turn mappings invert", () => {
    expect(hipTurns(thighRad(-1.2))).toBeCloseTo(-1.2, 9);
    expect(kneeTurns(crankRad(-0.7))).toBeCloseTo(-0.7, 9);
  });
  it("agrees with LEG OPTIM/leg_sweep.py wherever the sketch's extra assembly check passes", () => {
    const pts: { x: number; y: number; qt: number; qc: number }[] = JSON.parse(
      readFileSync(resolve(root, "robot/fixtures/leg_sweep_ik.json"), "utf8"));
    let n = 0;
    for (const q of pts) {
      const p = legIK({ x: q.x / 1000, y: q.y / 1000 });
      if (!p) continue;
      expect(p.qt).toBeCloseTo(q.qt, 9);
      expect(p.qc).toBeCloseTo(q.qc, 9);
      n++;
    }
    expect(n).toBeGreaterThan(100);
  });
});

describe("gait path", () => {
  it("default path (the sketch's C default) passes the check", () => {
    const r = checkPath(defaultPath());
    expect(r.reason).toBeNull();
    expect(r.ok).toBe(true);
    expect(r.timing.swingTangentClamped).toBe(false);
  });
  it("timing is continuous: no position jumps between 2 ms samples", () => {
    const r = checkPath(defaultPath());
    let maxStep = 0;
    for (let i = 1; i < r.samples.length; i++) {
      const a = r.samples[i - 1].p, b = r.samples[i].p;
      maxStep = Math.max(maxStep, Math.hypot(b.x - a.x, b.y - a.y));
    }
    expect(maxStep).toBeLessThan(1.0); // mm per 2 ms at ~1 s/step
  });
  it("a very fast step is refused for speed, like the sketch", () => {
    const p = defaultPath();
    p.stepTime = 0.1;
    const r = checkPath(p);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/turns\/s/);
  });
});

describe("the leg's dead point", () => {
  const max = PARAMS.leg.open_angle_max_deg, down = (mm: number) => reach({ x: 0, y: -mm / 1000 });
  it("is where the pushrod and back arm line up, about 302 mm out", () => {
    const dead = (Math.acos((L1 ** 2 + CR ** 2 - (BA + PR) ** 2) / (2 * L1 * CR)) * 180) / Math.PI;
    expect(dead).toBeCloseTo(145.24, 2);
    expect(dead - max).toBeGreaterThan(4);
    const p = legIK({ x: 0, y: -0.302 })!;
    expect(opening(hipTurns(p.qt), kneeTurns(p.qc))).toBeCloseTo(dead, 1);
  });
  it("is refused with room to spare, whichever way the leg points", () => {
    expect(down(286).status).toBe("ok");
    expect(down(292).status).toBe("straight");
    for (const a of [-0.3, 0.2]) expect(reach({ x: 0.292 * Math.sin(a), y: -0.292 * Math.cos(a) }).status).toBe("straight");
  });
  it("refuses a path that stretches the leg to it and says what to do", () => {
    const p = defaultPath();
    p.anchors.forEach((a) => (a.y -= 32));
    expect(checkPath(p).reason).toMatch(/too straight.*Raise the path/);
  });
  it("matches the bench firmware", () => {
    expect(num(readFileSync(resolve(root, "firmware/argos_leg/path.h"), "utf8"), "OPENING_MAX")).toBe(max);
  });
});
