#pragma once
#include "protocol.h"
#include "leg_model.h"

constexpr float STAND_X = -.0168f, STAND_Y = -.2595f;
constexpr float V_VEL_LIM = 15, V_CURRENT_LIM = 18, TRACK_ERR_MAX = .12f;
constexpr float LO[] = {-2.58f, -2.40f}, HI = -.05f;
constexpr int MAX_POINTS = 2501;
// Crank angle past the thigh, degrees. It depends only on how long the leg is. At 145.2 (302 mm) the
// linkage is at its dead point, where no torque holds the leg up. 140 is about 290 mm, stand is 122.7.
constexpr float OPENING_MAX = 140;
constexpr const char *STRAIGHT = "leg too straight, near its dead point";
inline float opening(float hip, float knee) {
  return QC0_DEG + KNEE_DEG_PER_TURN * knee - QT0_DEG - HIP_DEG_PER_TURN * hip;
}

inline const char *solve(V2 mm, float q[2], float open = OPENING_MAX) {
  float qt, qc;
  if (!finiteFloat(mm.x) || !finiteFloat(mm.y) ||
      !legIK(v(STAND_X + mm.x * .001f, STAND_Y + mm.y * .001f), qt, qc))
    return "foot out of reach";
  q[0] = hipTurns(qt);
  q[1] = kneeTurns(qc);
  for (int i = 0; i < 2; i++)
    if (!finiteFloat(q[i]) || q[i] < LO[i] || q[i] > HI)
      return "foot leaves the soft limits";
  return opening(q[0], q[1]) > open ? STRAIGHT : nullptr;
}

struct Path {
  int n = 0, ms = 0;
  V2 mm[MAX_POINTS];
  float abortVel = 1.5f;
  V2 at(float timeMs) const {
    float u = fmodf(timeMs, float(ms)) * (n - 1) / ms;
    int i = int(u);
    if (i >= n - 1)
      return mm[0];
    return vadd(mm[i], vmul(vsub(mm[i + 1], mm[i]), u - i));
  }
};

struct Peak {
  float peak[2] = {}, prev[2] = {};
  bool first = true;
  const char *sample(V2 mm, float dt) {
    float q[2];
    if (const char *why = solve(mm, q))
      return why;
    for (int i = 0; i < 2; i++) {
      if (!first)
        peak[i] = fmaxf(peak[i], fabsf(q[i] - prev[i]) / dt);
      prev[i] = q[i];
    }
    first = false;
    return nullptr;
  }
  float limit() const { return fmaxf(1.5f, 1.4f * fmaxf(peak[0], peak[1])); }
};

// Work is sliced across passes of loop(), including while the old path plays.
// Also check every vertex so a narrow spike cannot hide between 2 ms samples.
struct Checker : Peak {
  Path *path = nullptr;
  const char *status = "ok", *reason = nullptr;
  int vertex = 0, index = 0;
  Peak corners;
  float xmin = 0, xmax = 0, ymin = 0, ymax = 0;
  bool fail(const char *code, const char *why) {
    status = code;
    reason = why;
    return true;
  }
  void begin(Path &p) {
    *this = Checker{};
    path = &p;
    if (p.n < 3 || p.n > MAX_POINTS || p.ms < 400 || p.ms > 5000)
      fail("format", "need 3..2501 points and 400..5000 ms");
    else if (p.mm[0].x != p.mm[p.n - 1].x || p.mm[0].y != p.mm[p.n - 1].y)
      fail("format", "path must end at its first point");
  }
  bool tick() {
    if (reason)
      return true;
    Path &p = *path;
    for (int k = 0; k < 8; k++) {
      const char *why;
      if (vertex < p.n) {
        V2 m = p.mm[vertex++];
        xmin = fminf(xmin, m.x);
        xmax = fmaxf(xmax, m.x);
        ymin = fminf(ymin, m.y);
        ymax = fmaxf(ymax, m.y);
        why = corners.sample(m, .001f * p.ms / (p.n - 1));
      } else if (index <= (p.ms + 3) / 2) {
        why = sample(p.at(2 * index++), .002f);
      } else {
        p.abortVel = fmaxf(limit(), corners.limit());
        if (p.abortVel > .9f * V_VEL_LIM)
          return fail("speed", "motor speed too close to 15 turns/s");
        if (xmax - xmin > 120 || ymax - ymin > 60)
          return fail("caps", "path including stand exceeds 120 mm length or 60 mm height");
        return true;
      }
      if (why)
        return fail(why == STRAIGHT ? "straight" : strstr(why, "reach") ? "reach" : "limits", why);
    }
    return false;
  }
};
