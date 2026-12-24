// Path check, mirroring checkStep() in bringup/leg_bench/leg_bench.ino:
// sample every check_dt over one full step (t = 0 .. T + dt), refuse if the foot leaves the model's
// reach or a soft limit, if the leg gets too straight (close to its dead point), or if vel_safety * peak motor speed > vel_margin * vel_limit.
import { PARAMS } from "../robot/params.gen";
import { reach } from "../robot/kinematics";
import { GaitPath, P, timing, Timing } from "./path";

export type SampleStatus = "ok" | "unreachable" | "limits" | "straight" | "speed";
export type Sample = {
  t: number; p: P; phase: "stance" | "swing"; status: SampleStatus;
  hip: number; knee: number; hipVel: number; kneeVel: number;
};
export type CheckResult = {
  ok: boolean;
  samples: Sample[];
  peakHip: number; peakKnee: number;   // motor turns/s
  allowedPeak: number;                 // turns/s a joint may reach before the plan is refused
  reason: string | null;               // first failure, worded like the sketch
  timing: Timing;
  warnings: string[];
  overCaps: boolean;   // longer or higher than today's G/C commands accept (setWalkTargets would refuse)
};

const G = PARAMS.gait_limits;
export const ALLOWED_PEAK = (G.vel_margin * G.vel_limit) / G.vel_safety;

export function checkPath(path: GaitPath): CheckResult {
  const tm = timing(path);
  const T = path.stepTime, dt = G.check_dt;
  const samples: Sample[] = [];
  let peakH = 0, peakK = 0, reason: string | null = null;
  let hp = NaN, kp = NaN;
  const n = Math.ceil((T + dt) / dt);
  for (let i = 0; i <= n; i++) {
    const t = i * dt;
    const r0 = tm.at(t);
    const f = { x: r0.p.x / 1000, y: r0.p.y / 1000 };
    const r = reach(f);
    let status: SampleStatus = r.status;
    let hv = NaN, kv = NaN;
    if (status === "ok" && !isNaN(hp)) {
      hv = (r.hip - hp) / dt; kv = (r.knee - kp) / dt;
      peakH = Math.max(peakH, Math.abs(hv)); peakK = Math.max(peakK, Math.abs(kv));
      if (Math.max(Math.abs(hv), Math.abs(kv)) > ALLOWED_PEAK) status = "speed";
    }
    if (!reason) {
      if (r.status === "unreachable")
        reason = `foot (${r0.p.x.toFixed(1)}, ${r0.p.y.toFixed(1)}) mm out of reach`;
      else if (r.status === "limits")
        reason = `leaves the soft limits at foot (${r0.p.x.toFixed(1)}, ${r0.p.y.toFixed(1)}) mm (hip ${fmt(r.hip)}, knee ${fmt(r.knee)})`;
      else if (r.status === "straight")
        reason = `leg too straight to hold weight at foot (${r0.p.x.toFixed(1)}, ${r0.p.y.toFixed(1)}) mm. Raise the path`;
    }
    hp = r.status === "ok" ? r.hip : NaN;
    kp = r.status === "ok" ? r.knee : NaN;
    if (t < T) samples.push({ t, p: r0.p, phase: r0.phase, status, hip: r.hip, knee: r.knee, hipVel: hv, kneeVel: kv });
  }
  if (!reason && G.vel_safety * Math.max(peakH, peakK) > G.vel_margin * G.vel_limit)
    reason = `needs hip ${peakH.toFixed(2)} / knee ${peakK.toFixed(2)} turns/s, too close to the ${G.vel_limit.toFixed(1)} limit`;

  const warnings: string[] = [];
  let overCaps = false;
  if (tm.swingTangentClamped)
    warnings.push("Swing is too short to leave and land at the stance speed; speed jumps at lift-off and touch-down.");
  const a = path.anchors;
  const stepLen = Math.abs(a[0].x - a[a.length - 1].x);
  if (stepLen > G.step_length_max * 1000) overCaps = true;
  if (stepLen > G.step_length_max * 1000)
    warnings.push(`Step length ${stepLen.toFixed(0)} mm is over the cap today's G/C commands accept: ${(G.step_length_max * 1000).toFixed(0)} mm.`);
  const ground = Math.min(a[0].y, a[a.length - 1].y);
  const top = Math.max(...samples.map((s) => s.p.y));
  if (top - ground > G.step_height_max * 1000) overCaps = true;
  if (top - ground > G.step_height_max * 1000)
    warnings.push(`Step height ${(top - ground).toFixed(0)} mm is over the cap today's G/C commands accept: ${(G.step_height_max * 1000).toFixed(0)} mm.`);

  return { ok: reason === null, samples, peakHip: peakH, peakKnee: peakK, allowedPeak: ALLOWED_PEAK, reason, timing: tm, warnings, overCaps };
}

const fmt = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(3);
