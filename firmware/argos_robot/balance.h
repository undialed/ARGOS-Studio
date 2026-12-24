#pragma once
// Whole-robot balance. The same law as src/sim/sim.ts, so numbers tuned in Studio's Sim carry over;
// test/balance.ts holds the two together. No Arduino calls and no I/O in this file.
//
// Body frame: x toward the REAR, y up, z toward the robot's LEFT. Metres, radians, seconds.
// Legs FL FR RL RR. Joints per leg: abduction, thigh, crank.
#include <math.h>
#include <string.h>
#include "leg_model.h"

constexpr float STAND_X = -.0168f, STAND_Y = -.2595f;
constexpr float GRAVITY = 9.81f;
constexpr float DRIVE_SPEED = 15.f; // motor turns/s
constexpr float LO[] = {-2.58f, -2.40f}, HI = -.05f; // hip and knee soft limits, motor turns
enum Pattern { STAND, TROT, WALK };
// Share of a step each leg is ahead by.
constexpr float PHASE[3][4] = {{0, 0, 0, 0}, {0, .5f, .5f, 0}, {.75f, .25f, 0, .5f}};

inline float clampTo(float x, float m) { return fmaxf(-m, fminf(m, x)); }
inline float ramp(float x) {
  x = fmaxf(0, fminf(1, x));
  return x * x * (3 - 2 * x);
}

// Hip spacing and weight. ASSUMED, from robot/argos.yaml `sim:`. Measure the robot and replace.
struct Frame {
  float mass = 11.f, length = .34f, width = .23f;
  float mx(int leg) const { return (leg < 2 ? -.5f : .5f) * length; }
  float mz(int leg) const { return (leg % 2 ? -.5f : .5f) * width; }
};
// The sliders in Sim, same units and limits.
struct Tuning {
  bool on = true;
  float support = 1, level = .6f, damping = .07f, step = .1f, height = 0; // height: mm
  bool valid() const { // written so that nan fails
    return support >= 0 && support <= 1.2f && level >= 0 && level <= 1.5f && damping >= 0 && damping <= .3f &&
           step >= 0 && step <= .3f && height >= -40 && height <= 25;
  }
};
// One step of the foot, evenly spaced in time, absolute leg-frame metres. Starts at touch-down.
struct Step {
  static constexpr int MAX = 1001;
  int n = 0;
  float period = 1, stance = .6f, speed = 0; // s, share on the ground, ground speed m/s
  V2 foot[MAX];
  V2 at(float u) const {
    float x = u * (n - 1);
    int i = int(x);
    if (i >= n - 1)
      return foot[n - 1];
    return vadd(foot[i], vmul(vsub(foot[i + 1], foot[i]), x - i));
  }
  // The bench sketch's step (stepShape in argos_leg/stream.h), centred on the stand pose.
  void shape(float length, float height, float seconds, float duty) {
    n = 501;
    period = seconds;
    stance = duty;
    for (int i = 0; i < n; i++) {
      const float ph = float(i) / (n - 1);
      float fore = -1 + 2 * ph / duty, up = 0;
      if (ph >= duty) {
        const float s = (ph - duty) / (1 - duty), m = 2 / duty * (1 - duty), s2 = s * s, s3 = s2 * s;
        fore = 2 * s3 - 3 * s2 + 1 + (s3 - 2 * s2 + s) * m - (3 * s2 - 2 * s3) + (s3 - s2) * m;
        up = .5f * (1 - cosf(2 * float(M_PI) * s));
      }
      foot[i] = v(STAND_X + length / 2 * fore, STAND_Y + height * up);
    }
    measure();
  }
  void measure() { speed = (at(stance).x - at(0).x) / (stance * period); }
};
struct Sense {
  float up[3] = {0, 1, 0};  // world up seen from the body
  float upRate[2] = {0, 0}; // its x and z rate of change, 1/s
  float yaw = 0;            // rad from where it started
  float vx = 0, vz = 0;     // body speed over the ground, level with the ground, along rear and left
  bool level = true;        // up can be trusted. Enough to notice tipping
  bool fresh = true;        // up and its rate can. False while either half of the IMU is silent
  bool ground = true;       // false when the speed is not known
};
struct Targets {
  float q[12], rate[12], torque[12]; // rad, rad/s, Nm at the joint
};

struct Balance {
  Frame frame;
  Tuning tuning;
  float share[4] = {1, 1, 1, 1}; // of the weight each leg should be carrying
  float lean[4] = {};            // m, how much each leg is shortened to level the body
  bool blocked = false;          // a foot target was out of reach
  bool tipped = false;           // latched: past 45 degrees, stop holding and release

  // A new gait may only be chosen while standing. Stopping is always allowed.
  bool walk(const Step &s, Pattern p) {
    if (pattern != STAND || p == STAND || s.n < 3 || !(s.period > 0) || !(s.stance > 0 && s.stance < 1))
      return false;
    step = &s;
    pattern = p;
    phase = 0;
    walking = true;
    return true;
  }
  void stop() { walking = false; }
  bool standing() const { return pattern == STAND; }

  bool tick(const Sense &in, float dt, Targets &out) {
    const Tuning &b = tuning;
    if (in.level && !(in.up[1] >= .70710678f)) // nan counts as tipped
      tipped = true;
    if (tipped)
      return false;
    if (!in.fresh)
      walking = false; // finish on what is known and stand
    if (in.fresh)
      for (int i = 0; i < 2; i++) {
        up[i] = in.up[i * 2];
        rate[i] += dt / .02f * (in.upRate[i] - rate[i]);
        grade[i] = b.on ? clampTo(grade[i] + b.level * up[i] * dt * 1.5f, .27f) : 0;
      }
    else
      rate[0] = rate[1] = 0; // hold the last lean, do not chase it
    blend = fmaxf(0, fminf(1, blend + (walking ? dt : -dt)));
    if (!walking && blend <= 0)
      pattern = STAND;
    if (pattern != STAND)
      phase = fmodf(phase + dt / step->period, 1.f);
    height += clampTo(b.height - height, 30 * dt); // 30 mm/s
    const float amount = ramp(blend);
    // Drift from the speed the gait asks for.
    const float want = pattern == STAND ? 0 : -amount * step->speed;
    const bool moving = in.fresh && in.ground;
    const float vx = moving ? in.vx - want : 0, vz = moving ? in.vz : 0;
    drift[0] += dt / .03f * (vx - drift[0]);
    drift[1] += dt / .03f * (vz - drift[1]);
    blocked = false;
    // Hold the heading it started with: standing feet turn the body, swinging feet reset.
    const float turn = b.on && in.fresh ? clampTo(1.5f * in.yaw, .4f) * amount : 0; // rad/s
    float total = 0;
    for (int i = 0; i < 4; i++) {
      float w = 1;
      if (pattern != STAND) {
        const float u = legPhase(i), edge = fminf(.12f, step->stance / 3);
        w = u >= step->stance ? 0 : ramp(fminf(u, step->stance - u) / edge + .05f);
        w = 1 + amount * (w - 1);
      }
      share[i] = w;
      total += w;
    }
    if (total <= 0)
      total = 1;
    for (int i = 0; i < 4; i++) {
      const float mx = frame.mx(i), mz = frame.mz(i);
      V2 foot = v(STAND_X, STAND_Y), &off = offset[i]; // off.y is sideways, toward the left
      if (pattern != STAND) {
        const float u = legPhase(i);
        foot = vadd(foot, vmul(vsub(step->at(u), foot), amount));
        const bool swing = u >= step->stance;
        if (swing && !swinging[i])
          lift[i] = off;
        swinging[i] = swing;
        const float half = step->stance * step->period / 2;
        const V2 spin = v(-turn * (mz + off.y), turn * (mx + foot.x + off.x));
        if (!swing)
          off = v(clampTo(off.x + spin.x * dt, .08f), clampTo(off.y + spin.y * dt, .08f));
        else {
          const float done = (u - step->stance) / (1 - step->stance), gain = b.on ? b.step * amount : 0;
          // Commit to a landing spot before touchdown. Chasing it to the end makes the hip lunge.
          if (done < .65f)
            aim[i] = v(clampTo(gain * drift[0] - spin.x * half, .06f), clampTo(gain * drift[1] - spin.y * half, .06f));
          off = vadd(lift[i], vmul(vsub(aim[i], lift[i]), ramp(done)));
        }
      }
      const float x = foot.x + off.x, z = off.y;
      float want = 0;
      if (b.on) // shorten the legs on the high side, lengthen the low side
        want = clampTo((mx + x) * (b.level * up[0] + grade[0] + b.damping * rate[0]) +
                       (mz + z) * (b.level * up[1] + grade[1] + b.damping * rate[1]), .07f);
      lean[i] += dt / .02f * (want - lean[i]);
      const float y = foot.y - height / 1000 + lean[i];
      const V2 leg = v(x, -sqrtf(y * y + z * z));
      const float ab = atan2f(-z, -y);
      float qt, qc;
      float m[4];
      const bool ok = legIK(leg, qt, qc) && inside(qt, qc) && slope(leg, m, 10); // clear of the dead point
      float *q = out.q + i * 3, *t = out.torque + i * 3;
      if (ok) {
        q[0] = ab;
        q[1] = qt;
        q[2] = qc;
        held[i] = leg;
        heldAb[i] = ab;
      } else {
        blocked = true;
        if (started)
          memcpy(q, last + i * 3, 12);
        else {
          q[0] = 0;
          legIK(v(STAND_X, STAND_Y), q[1], q[2]);
        }
      }
      // A leg that cannot get there still carries, from where it stopped.
      carry(held[i], heldAb[i], b.on ? b.support * frame.mass * GRAVITY * share[i] / total : 0, t);
    }
    // Coming back into reach is a jump on paper. Ask for no more than the motor can do.
    if (started)
      for (int j = 0; j < 12; j++) {
        const float gear = j % 3 == 2 ? KNEE_DEG_PER_TURN : HIP_DEG_PER_TURN;
        out.q[j] = last[j] + clampTo(out.q[j] - last[j], DRIVE_SPEED * gear * DEG_TO_RAD * dt);
      }
    for (int j = 0; j < 12; j++)
      out.rate[j] = started ? (out.q[j] - last[j]) / dt : 0;
    memcpy(last, out.q, sizeof(last));
    started = true;
    return true;
  }

  // How the thigh and crank turn as the foot moves: rows are angles, columns are foot x and y.
  static bool slope(V2 foot, float m[4], float least) {
    const float e = 1e-3f; // float precision needs a wider step than the app's 1e-4
    float t1, c1, t2, c2, t3, c3, t4, c4;
    if (!legIK(v(foot.x + e, foot.y), t1, c1) || !legIK(v(foot.x - e, foot.y), t2, c2) ||
        !legIK(v(foot.x, foot.y + e), t3, c3) || !legIK(v(foot.x, foot.y - e), t4, c4))
      return false;
    m[0] = (t1 - t2) / (2 * e);
    m[1] = (t3 - t4) / (2 * e);
    m[2] = (c1 - c2) / (2 * e);
    m[3] = (c3 - c4) / (2 * e);
    return fabsf(m[0] * m[3] - m[1] * m[2]) >= least; // 0 is the dead point near 300 mm of leg length
  }

private:
  const Step *step = nullptr;
  Pattern pattern = STAND;
  bool walking = false, started = false, swinging[4] = {};
  float phase = 0, blend = 0, height = 0;
  float up[2] = {}, rate[2] = {}, grade[2] = {}, drift[2] = {}, last[12] = {};
  V2 held[4] = {{STAND_X, STAND_Y}, {STAND_X, STAND_Y}, {STAND_X, STAND_Y}, {STAND_X, STAND_Y}};
  float heldAb[4] = {};
  V2 offset[4] = {}, lift[4] = {}, aim[4] = {};

  float legPhase(int i) const { return fmodf(phase + PHASE[pattern][i], 1.f); }
  static bool inside(float qt, float qc) {
    const float h = hipTurns(qt), k = kneeTurns(qc);
    return h >= LO[0] && h <= HI && k >= LO[1] && k <= HI;
  }
  // Joint torques that press the foot down with W newtons.
  static void carry(V2 foot, float ab, float W, float t[3]) {
    float m[4];
    t[0] = t[1] = t[2] = 0;
    if (W <= 0 || !slope(foot, m, 1))
      return;
    const float det = m[0] * m[3] - m[1] * m[2], down = -W * cosf(ab);
    t[0] = W * foot.y * sinf(ab);
    t[1] = down * -m[2] / det;
    t[2] = down * m[0] / det;
  }
};
