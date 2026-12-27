#pragma once
// Leg model for leg_bench.ino (kept in a header so Arduino's prototype generator sees V2 first).
#include <math.h>
#ifndef DEG_TO_RAD
constexpr float DEG_TO_RAD = 0.017453292519943295f, RAD_TO_DEG = 57.29577951308232f;
#endif

// ---------- leg model (maths from LEG OPTIM/leg_sweep.py, sizes from the CAD of the front left shoulder, 2026-12-24) ----------
// Side plane, hip at the origin, y up. +x points toward the robot's REAR on this leg (the model's
// "knee side"). Lengths in m.
const float L1 = 0.1400f, L2 = 0.1800f;          // thigh (hip->knee), shin (knee->middle of the foot)
const float CR = 0.1000f, BA = 0.1000f, PR = 0.1250f;   // crank, shin back arm, pushrod
const float OFF = -155.0f * DEG_TO_RAD;          // back arm angle from the shin
// Motor turns -> joint angles (homed frame), fitted 2026-12-03 to hand-placed poses measured with a
// phone level (see bringup/JOINT_LIMITS.md). Hip from 2 poses (the rest-pose thigh reading didn't
// agree and was left out); knee crank from 3 poses, fitted again 2026-12-27 with these sizes, residuals 0.1 deg. Both turn + with the motor.
// Design drum ratio 128.8/17 = 7.58 would be 47.52 deg/turn; the fits give 7.98 (hip) and 7.89 (knee).
const float HIP_DEG_PER_TURN = 45.12f, QT0_DEG = 10.27f;    // thigh = QT0 + HIP_DEG_PER_TURN * hip
const float KNEE_DEG_PER_TURN = 45.60f, QC0_DEG = 111.47f;  // crank = QC0 + KNEE_DEG_PER_TURN * knee

struct V2 { float x, y; };
static V2 v(float x, float y) { return {x, y}; }
static V2 vadd(V2 a, V2 b) { return {a.x + b.x, a.y + b.y}; }
static V2 vsub(V2 a, V2 b) { return {a.x - b.x, a.y - b.y}; }
static V2 vmul(V2 a, float k) { return {a.x * k, a.y * k}; }
static float vcross(V2 a, V2 b) { return a.x * b.y - a.y * b.x; }
static float vnorm(V2 a) { return sqrtf(a.x * a.x + a.y * a.y); }
static V2 vrot(V2 a, float t) { float c = cosf(t), s = sinf(t); return {a.x * c - a.y * s, a.x * s + a.y * c}; }

// Intersections of circle (p0, r0) and (p1, r1). Returns the count (0 or 2).
int circles(V2 p0, float r0, V2 p1, float r1, V2 out[2]) {
  V2 d = vsub(p1, p0);
  float D = vnorm(d);
  if (D < 1e-9f || D > r0 + r1 || D < fabsf(r0 - r1)) return 0;
  float a = (r0 * r0 - r1 * r1 + D * D) / (2 * D);
  float h = sqrtf(fmaxf(r0 * r0 - a * a, 0));
  V2 m = vadd(p0, vmul(d, a / D));
  V2 perp = {-d.y / D, d.x / D};
  out[0] = vadd(m, vmul(perp, h));
  out[1] = vsub(m, vmul(perp, h));
  return 2;
}

// Foot -> thigh and crank angles (rad), same branches as leg_sweep.py (knee_branch +1, crank_branch +1).
bool legIK(V2 foot, float &qt, float &qc) {
  float d = vnorm(foot);
  if (d > L1 + L2 - 1e-4f || d < fabsf(L1 - L2) + 1e-4f) return false;
  float a = atan2f(foot.y, foot.x);
  float beta = acosf(fminf(1.0f, fmaxf((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1.0f)));
  V2 K; bool found = false;
  for (int s = 1; s >= -1; s -= 2) {
    V2 k = v(L1 * cosf(a + s * beta), L1 * sinf(a + s * beta));
    if (vcross(foot, k) > 0) { K = k; found = true; break; }
  }
  if (!found) return false;
  V2 us = vmul(vsub(foot, K), 1.0f / L2);
  V2 R = vadd(K, vmul(vrot(us, OFF), BA));
  V2 c[2];
  if (circles(v(0, 0), CR, R, PR, c) == 0) return false;
  for (int i = 0; i < 2; i++) {
    if (vcross(R, c[i]) > 0) {
      // the built linkage has the rod pin on the negative side of the knee -> crank pin line
      // (true in the CAD pose and the measured rest pose); the other assembly mode isn't reachable
      if (vcross(vsub(c[i], K), vsub(R, K)) >= 0) return false;
      qt = atan2f(K.y, K.x); qc = atan2f(c[i].y, c[i].x); return true;
    }
  }
  return false;
}

// Thigh and crank angles (rad) -> foot, in the built assembly mode (rod pin on the negative side
// of the knee -> crank pin line), then checked by mapping it back through IK.
bool legFK(float qt, float qc, V2 &foot) {
  V2 K = v(L1 * cosf(qt), L1 * sinf(qt)), C = v(CR * cosf(qc), CR * sinf(qc));
  V2 r[2];
  if (circles(K, BA, C, PR, r) == 0) return false;
  for (int i = 0; i < 2; i++) {
    if (vcross(vsub(C, K), vsub(r[i], K)) >= 0) continue;
    V2 us = vrot(vmul(vsub(r[i], K), 1.0f / BA), -OFF);
    V2 F = vadd(K, vmul(us, L2));
    float t2, c2;
    if (legIK(F, t2, c2) && fabsf(t2 - qt) < 0.01f && fabsf(c2 - qc) < 0.01f) { foot = F; return true; }
  }
  return false;
}

float hipTurns(float qt) { return (qt * RAD_TO_DEG - QT0_DEG) / HIP_DEG_PER_TURN; }
float kneeTurns(float qc) { return (qc * RAD_TO_DEG - QC0_DEG) / KNEE_DEG_PER_TURN; }
float thighRad(float hip) { return (QT0_DEG + HIP_DEG_PER_TURN * hip) * DEG_TO_RAD; }
float crankRad(float knee) { return (QC0_DEG + KNEE_DEG_PER_TURN * knee) * DEG_TO_RAD; }

