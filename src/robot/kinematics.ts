// Leg kinematics, ported line for line from bringup/leg_bench/leg_model.h.
// Frame: hip at the origin, y up, +x toward the robot's REAR. Metres and radians.
import { PARAMS } from "./params.gen";

export type V2 = { x: number; y: number };
export const v = (x: number, y: number): V2 => ({ x, y });
export const vadd = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
export const vsub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
export const vmul = (a: V2, k: number): V2 => ({ x: a.x * k, y: a.y * k });
export const vcross = (a: V2, b: V2) => a.x * b.y - a.y * b.x;
export const vnorm = (a: V2) => Math.hypot(a.x, a.y);
export const vrot = (a: V2, t: number): V2 => {
  const c = Math.cos(t), s = Math.sin(t);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};

const DEG = Math.PI / 180;
const L = PARAMS.leg;
export const L1 = L.thigh, L2 = L.shin, CR = L.crank, BA = L.back_arm, PR = L.pushrod;
export const OFF = L.back_arm_offset_deg * DEG;
const HIP = PARAMS.joints.hip, KNEE = PARAMS.joints.knee;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Intersections of circle (p0, r0) and (p1, r1): [] or two points. */
export function circles(p0: V2, r0: number, p1: V2, r1: number): V2[] {
  const d = vsub(p1, p0);
  const D = vnorm(d);
  if (D < 1e-9 || D > r0 + r1 || D < Math.abs(r0 - r1)) return [];
  const a = (r0 * r0 - r1 * r1 + D * D) / (2 * D);
  const h = Math.sqrt(Math.max(r0 * r0 - a * a, 0));
  const m = vadd(p0, vmul(d, a / D));
  const perp = { x: -d.y / D, y: d.x / D };
  return [vadd(m, vmul(perp, h)), vsub(m, vmul(perp, h))];
}

export type Pose = { qt: number; qc: number; K: V2; R: V2; C: V2; F: V2 };

/** Foot -> pose (thigh and crank angles plus linkage points), or null if unreachable.
 *  Same branches and assembly-mode check as legIK() in leg_model.h. */
export function legIK(foot: V2): Pose | null {
  const d = vnorm(foot);
  if (d > L1 + L2 - 1e-4 || d < Math.abs(L1 - L2) + 1e-4) return null;
  const a = Math.atan2(foot.y, foot.x);
  const beta = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  let K: V2 | null = null;
  for (const s of [1, -1]) {
    const k = v(L1 * Math.cos(a + s * beta), L1 * Math.sin(a + s * beta));
    if (vcross(foot, k) > 0) { K = k; break; }
  }
  if (!K) return null;
  const us = vmul(vsub(foot, K), 1 / L2);
  const R = vadd(K, vmul(vrot(us, OFF), BA));
  const c = circles(v(0, 0), CR, R, PR);
  if (c.length === 0) return null;
  for (let i = 0; i < 2; i++) {
    if (vcross(R, c[i]) > 0) {
      // built linkage: rod pin on the negative side of the knee -> crank pin line
      if (vcross(vsub(c[i], K), vsub(R, K)) >= 0) return null;
      return { qt: Math.atan2(K.y, K.x), qc: Math.atan2(c[i].y, c[i].x), K, R, C: c[i], F: foot };
    }
  }
  return null;
}

/** Thigh and crank angles -> foot, built assembly mode, verified through IK (legFK in leg_model.h). */
export function legFK(qt: number, qc: number): V2 | null {
  const K = v(L1 * Math.cos(qt), L1 * Math.sin(qt)), C = v(CR * Math.cos(qc), CR * Math.sin(qc));
  const r = circles(K, BA, C, PR);
  for (const ri of r) {
    if (vcross(vsub(C, K), vsub(ri, K)) >= 0) continue;
    const us = vrot(vmul(vsub(ri, K), 1 / BA), -OFF);
    const F = vadd(K, vmul(us, L2));
    const p = legIK(F);
    if (p && Math.abs(p.qt - qt) < 0.01 && Math.abs(p.qc - qc) < 0.01) return F;
  }
  return null;
}

export const hipTurns = (qt: number) => (qt / DEG - HIP.zero_deg) / HIP.deg_per_turn;
export const kneeTurns = (qc: number) => (qc / DEG - KNEE.zero_deg) / KNEE.deg_per_turn;
export const thighRad = (hip: number) => (HIP.zero_deg + HIP.deg_per_turn * hip) * DEG;
export const crankRad = (knee: number) => (KNEE.zero_deg + KNEE.deg_per_turn * knee) * DEG;

export const HIP_LIM = HIP.soft_limits, KNEE_LIM = KNEE.soft_limits;
export const STAND: V2 = v(PARAMS.stand.foot[0], PARAMS.stand.foot[1]);

/** Crank angle past the thigh, degrees. It depends only on how long the leg is, and at 145.2 the linkage is at
 *  its dead point, where no torque holds the leg up. Same as opening() in firmware/argos_leg/path.h. */
export const opening = (hip: number, knee: number) => (crankRad(knee) - thighRad(hip)) / DEG;

export type Reach = "ok" | "unreachable" | "limits" | "straight";
/** Can the foot go here: reachable in the model, inside both soft limits and clear of the dead point. */
export function reach(foot: V2): { status: Reach; pose: Pose | null; hip: number; knee: number } {
  const p = legIK(foot);
  if (!p) return { status: "unreachable", pose: null, hip: NaN, knee: NaN };
  const h = hipTurns(p.qt), k = kneeTurns(p.qc);
  const inside = h >= HIP_LIM[0] && h <= HIP_LIM[1] && k >= KNEE_LIM[0] && k <= KNEE_LIM[1];
  return { status: !inside ? "limits" : opening(h, k) > L.open_angle_max_deg ? "straight" : "ok", pose: p, hip: h, knee: k };
}
