#pragma once
// Sensors in, motor commands out. No Arduino calls: test/balance.ts runs this exact code
// against the simulated robot.
#include <stdint.h>
#include "balance.h"

constexpr float USABLE_TORQUE = 16.f; // Nm at the joint, DESIGN REVIEW
constexpr uint32_t STALE_US = 50000;  // stop walking and stand
constexpr uint32_t LOST_US = 300000;  // joint feedback this old: release, as the bench firmware does.
                                      // Anything this old is forgotten until heard again

inline bool finite(float f) { // isfinite may be compiled away
  uint32_t bits;
  memcpy(&bits, &f, 4);
  return (bits & 0x7f800000u) != 0x7f800000u;
}

// ---------- IMU ----------
// Rows: where the body's rear, up and left point in the sensor's own axes.
// ASSUMED: chip X forward, Y left, Z up. Check with the sketch's tilt test before trusting it.
struct Mount {
  float m[3][3] = {{-1, 0, 0}, {0, 0, 1}, {0, 1, 0}};
  void turn(const float s[3], float b[3]) const {
    for (int i = 0; i < 3; i++)
      b[i] = m[i][0] * s[0] + m[i][1] * s[1] + m[i][2] * s[2];
  }
};
struct Attitude {
  Mount mount;
  float up[3] = {0, 1, 0}, gyro[3] = {}, yaw = 0;
  bool level = false;
  // Game rotation vector: sensor to a world with z up.
  bool rotation(float i, float j, float k, float r) {
    const float n = sqrtf(i * i + j * j + k * k + r * r);
    if (!(n > .9f && n < 1.1f))
      return false;
    i /= n; j /= n; k /= n; r /= n;
    const float s[3] = {2 * (i * k - j * r), 2 * (j * k + i * r), 1 - 2 * (i * i + j * j)};
    mount.turn(s, up);
    // The rear axis in the world, for the heading.
    const float *a = mount.m[0];
    const float x = (1 - 2 * (j * j + k * k)) * a[0] + 2 * (i * j - k * r) * a[1] + 2 * (i * k + j * r) * a[2];
    const float y = 2 * (i * j + k * r) * a[0] + (1 - 2 * (i * i + k * k)) * a[1] + 2 * (j * k - i * r) * a[2];
    raw = atan2f(-y, x);
    if (!level) {
      zero = raw;
      level = true;
    }
    yaw = remainderf(raw - zero, 2 * float(M_PI));
    return true;
  }
  void rate(const float s[3]) { mount.turn(s, gyro); }
  void face() { zero = raw; yaw = 0; } // this way is straight ahead
private:
  float raw = 0, zero = 0;
};

// ---------- joints ----------
struct Axis {
  bool known;           // measured on the real robot. Nothing may move until all twelve are.
  uint8_t bus, node;
  float sign;           // +1: motor and joint turn the same way
  float degPerTurn, zeroDeg, lo, hi;
  float turns(float rad) const { return (sign * rad * RAD_TO_DEG - zeroDeg) / degPerTurn; }
  float rad(float turns) const { return sign * (zeroDeg + degPerTurn * turns) * DEG_TO_RAD; }
  float gear() const { return 360 / degPerTurn; }
};
struct Joint {
  float turns = 0, speed = 0; // motor turns, turns/s
  uint32_t at = 0;
  bool seen = false;
};

// Speed over the ground from the feet that should be planted. It believes the gait's timing:
// there are no foot sensors, so a slipping or late foot reads as body speed.
enum Ground { AIRBORNE, KNOWN, BROKEN }; // broken: legs on the ground, but their readings make no pose
inline Ground groundSpeed(const Frame &f, const float q[12], const float dq[12], const Attitude &a, const float share[4],
                        float &vx, float &vz) {
  float sum[3] = {}, weight = 0, lost = 0;
  for (int i = 0; i < 4; i++) {
    V2 p;
    float m[4];
    if (share[i] <= 0)
      continue;
    if (!legFK(q[i * 3 + 1], q[i * 3 + 2], p) || !Balance::slope(p, m, 1)) {
      lost += share[i];
      continue;
    }
    const float det = m[0] * m[3] - m[1] * m[2], dt = dq[i * 3 + 1], dc = dq[i * 3 + 2], da = dq[i * 3];
    const V2 u = v((m[3] * dt - m[1] * dc) / det, (-m[2] * dt + m[0] * dc) / det);
    const float c = cosf(q[i * 3]), s = sinf(q[i * 3]);
    const float r[3] = {f.mx(i) + p.x, p.y * c, f.mz(i) + p.y * s};
    const float d[3] = {u.x, u.y * c - p.y * s * da, u.y * s + p.y * c * da};
    const float *w = a.gyro;
    sum[0] -= share[i] * (d[0] + w[1] * r[2] - w[2] * r[1]);
    sum[1] -= share[i] * (d[1] + w[2] * r[0] - w[0] * r[2]);
    sum[2] -= share[i] * (d[2] + w[0] * r[1] - w[1] * r[0]);
    weight += share[i];
  }
  if (weight < .05f)
    return lost < .05f ? AIRBORNE : BROKEN;
  for (float &x : sum)
    x /= weight;
  // Onto the level: rear axis without its vertical part, and the axis to its left.
  const float *up = a.up;
  const float h = sqrtf(fmaxf(1e-6f, 1 - up[0] * up[0]));
  const float ax[3] = {(1 - up[0] * up[0]) / h, -up[0] * up[1] / h, -up[0] * up[2] / h};
  const float az[3] = {ax[1] * up[2] - ax[2] * up[1], ax[2] * up[0] - ax[0] * up[2], ax[0] * up[1] - ax[1] * up[0]};
  vx = sum[0] * ax[0] + sum[1] * ax[1] + sum[2] * ax[2];
  vz = sum[0] * az[0] + sum[1] * az[1] + sum[2] * az[2];
  return KNOWN;
}

// ODrive Set_Input_Pos: position in turns, speed and torque feedforward in thousandths.
inline void packInput(const Axis &a, float q, float rate, float torque, uint8_t out[8]) {
  const float turns = fmaxf(a.lo, fminf(a.hi, a.turns(q)));
  const int16_t speed = lroundf(1000 * clampTo(a.sign * rate * RAD_TO_DEG / a.degPerTurn, DRIVE_SPEED));
  const int16_t push = lroundf(1000 * clampTo(a.sign * torque, USABLE_TORQUE) / a.gear());
  memcpy(out, &turns, 4);
  memcpy(out + 4, &speed, 2);
  memcpy(out + 6, &push, 2);
}

struct Robot {
  Axis axis[12];
  Joint joint[12];
  Attitude imu;
  Balance balance;
  Targets targets = {};
  uint8_t frames[12][8] = {};
  uint32_t imuAt = 0, gyroAt = 0;
  bool imuSeen = false, gyroSeen = false;
  bool speedKnown = false;
  float vx = 0, vz = 0;

  void hearRotation(const float q[4], uint32_t now) {
    if (imu.rotation(q[0], q[1], q[2], q[3])) {
      imuAt = now;
      imuSeen = true;
    }
  }
  void hearGyro(const float w[3], uint32_t now) {
    imu.rate(w);
    gyroAt = now;
    gyroSeen = true;
  }
  void hearJoint(int j, float turns, float speed, uint32_t now) {
    if (finite(turns) && finite(speed))
      joint[j] = {turns, speed, now, true};
  }
  bool levelFresh(uint32_t now) const { return imuSeen && now - imuAt <= STALE_US; }
  bool imuFresh(uint32_t now) const { return levelFresh(now) && gyroSeen && now - gyroAt <= STALE_US; }
  bool jointsFresh(uint32_t now, uint32_t age) const {
    for (const Joint &j : joint)
      if (!j.seen || now - j.at > age)
        return false;
    return true;
  }
  /** Why the motors may not be switched on, or nullptr. */
  const char *notReady(uint32_t now) const {
    for (const Axis &a : axis)
      if (!a.known)
        return "not every joint has been measured";
    if (!jointsFresh(now, STALE_US))
      return "joint feedback missing";
    if (!imuFresh(now))
      return "IMU missing";
    if (balance.tipped)
      return "tipped over";
    return nullptr;
  }
  const char *walk(const Step &s, Pattern p, uint32_t now) {
    if (const char *why = notReady(now))
      return why;
    if (!balance.walk(s, p))
      return "stand first";
    imu.face();
    return nullptr;
  }
  /** One control pass. False means release the motors; the frames are then not valid.
   *  Losing the IMU does not release: ARGOS stops walking and stands on the last lean. */
  bool tick(uint32_t now, float dt) {
    // micros() wraps every 71 minutes, and old readings would look new again.
    imuSeen = imuSeen && now - imuAt <= LOST_US;
    gyroSeen = gyroSeen && now - gyroAt <= LOST_US;
    for (Joint &j : joint)
      j.seen = j.seen && now - j.at <= LOST_US;
    Sense in;
    in.level = levelFresh(now);
    in.fresh = imuFresh(now);
    memcpy(in.up, imu.up, sizeof(in.up));
    // A fixed direction seen from a turning body.
    in.upRate[0] = imu.up[1] * imu.gyro[2] - imu.up[2] * imu.gyro[1];
    in.upRate[1] = imu.up[0] * imu.gyro[1] - imu.up[1] * imu.gyro[0];
    in.yaw = imu.yaw;
    float q[12], dq[12];
    speedKnown = in.fresh && jointsFresh(now, STALE_US);
    for (int j = 0; j < 12; j++) {
      const Axis &a = axis[j];
      speedKnown = speedKnown && a.known;
      q[j] = a.rad(joint[j].turns);
      dq[j] = a.sign * joint[j].speed * a.degPerTurn * DEG_TO_RAD;
    }
    // With every foot in the air the last speed stands.
    speedKnown = speedKnown && groundSpeed(balance.frame, q, dq, imu, balance.share, vx, vz) != BROKEN;
    if (!speedKnown)
      vx = vz = 0;
    in.ground = speedKnown;
    in.vx = vx;
    in.vz = vz;
    if (!speedKnown)
      balance.stop(); // no speed, no walking
    if (!balance.tick(in, dt, targets))
      return false;
    for (int j = 0; j < 12; j++)
      packInput(axis[j], targets.q[j], targets.rate[j], targets.torque[j], frames[j]);
    for (const Axis &a : axis)
      if (!a.known)
        return false;
    return jointsFresh(now, LOST_US);
  }
};
