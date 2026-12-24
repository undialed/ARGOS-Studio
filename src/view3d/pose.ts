import { crankRad, legFK, legIK, STAND, thighRad } from "../robot/kinematics";
export type LegAngles = readonly [abduction: number, thigh: number, crank: number];
export type Angles = readonly [LegAngles, LegAngles, LegAngles, LegAngles]; // FL, FR, RL, RR in radians
const q = legIK(STAND)!;
export const neutral: LegAngles = [0, q.qt, q.qc];
export function bench(hip: number, knee: number): Angles {
  return [[0, thighRad(hip), crankRad(knee)], neutral, neutral, neutral];
}
export function forward(thigh: number, crank: number) {
  const f = legFK(thigh, crank);
  return f ? legIK(f) : null;
}
