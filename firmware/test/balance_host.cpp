// The robot firmware's balance code behind a pipe, driven by balance.ts.
// Request: u32 op, u32 count, floats. Reply: floats.
#include <cstdio>
#include <cstdlib>
#include <vector>
#include "robot.h"
#include "imu.h"
static Balance law;
static Robot robot;
static Step gait;
static Pattern pending = STAND; // robot gait waiting for robot.walk() to accept it
static const char *refusal = nullptr;
static FILE *in, *out;
static void reply(const std::vector<float> &v) {
  fwrite(v.data(), 4, v.size(), out);
  fflush(out);
}
int main(int, char **a) {
  in = fopen(a[1], "rb");
  out = fopen(a[2], "wb");
  uint32_t head[2];
  while (fread(head, 4, 2, in) == 2) {
    std::vector<float> f(head[1]);
    if (head[1] && fread(f.data(), 4, head[1], in) != head[1])
      return 2;
    switch (head[0]) {
    case 0: { // reset: tuning 6, mass, length, width. Every joint known, geared like front left
      law = Balance{};
      robot = Robot{};
      pending = STAND;
      law.tuning = {f[0] != 0, f[1], f[2], f[3], f[4], f[5]};
      law.frame = {f[6], f[7], f[8]};
      robot.balance = law;
      for (int j = 0; j < 12; j++) {
        const int k = j % 3;
        // Alternate the motor direction to exercise the signs. Abduction limits exist only here.
        robot.axis[j] = k == 0   ? Axis{true, 0, 0, j % 2 ? -1.f : 1.f, HIP_DEG_PER_TURN, 0, -.8f, .8f}
                        : k == 1 ? Axis{true, 0, 0, 1, HIP_DEG_PER_TURN, QT0_DEG, LO[0], HI}
                                 : Axis{true, 0, 0, 1, KNEE_DEG_PER_TURN, QC0_DEG, LO[1], HI};
        if (f.size() > 9 && f[9] && k && j >= 6) { // mirrored mounting on the rear legs
          Axis &x = robot.axis[j];
          x.sign = -1;
          x.zeroDeg = -x.zeroDeg;
          const float lo = x.lo;
          x.lo = -x.hi;
          x.hi = -lo;
        }
      }
      reply({1});
      break;
    }
    case 1: { // gait: pattern, period, stance, points
      gait.n = int(f.size() - 3) / 2;
      gait.period = f[1];
      gait.stance = f[2];
      for (int i = 0; i < gait.n; i++)
        gait.foot[i] = v(f[3 + 2 * i], f[4 + 2 * i]);
      gait.measure();
      const bool ok = law.walk(gait, Pattern(int(f[0])));
      pending = Pattern(int(f[0]));
      reply({float(ok)});
      break;
    }
    case 2: { // the law alone: dt, up 3, up rate 2, yaw, vx, vz
      Sense s;
      for (int i = 0; i < 3; i++)
        s.up[i] = f[1 + i];
      s.upRate[0] = f[4];
      s.upRate[1] = f[5];
      s.yaw = f[6];
      s.vx = f[7];
      s.vz = f[8];
      Targets t{};
      const bool ok = law.tick(s, f[0], t);
      std::vector<float> r{float(ok), float(law.blocked)};
      r.insert(r.end(), t.q, t.q + 12);
      r.insert(r.end(), t.rate, t.rate + 12);
      r.insert(r.end(), t.torque, t.torque + 12);
      reply(r);
      break;
    }
    case 3: { // everything: time ms, dt, imu heard (1 gyro, 2 rotation), joints heard (bits), quaternion 4, gyro 3 (as BNO reports), turns and speeds
      const uint32_t now = uint32_t(uint64_t(double(f[0]) * 1000) + 4294967296u - 5000000u); // wraps 5 s in
      const int imu = int(f[2]), joints = int(f[3]);
      if (imu) {
        uint8_t p[27] = {0xFB, 0, 0, 0, 0, 0x02, 0, 3, 0};
        p[15] = 0x08;
        auto put = [&](int at, float x) {
          const int16_t n = int16_t(lroundf(x));
          memcpy(p + at, &n, 2);
        };
        for (int i = 0; i < 3; i++)
          put(9 + 2 * i, f[8 + i] * 512);
        for (int i = 0; i < 4; i++)
          put(19 + 2 * i, f[4 + i] * 16384);
        if (imu == 2) // the rotation alone
          memmove(p + 5, p + 15, 12);
        Reports r;
        r.read(p, imu == 1 ? 15 : imu == 2 ? 17 : 27);
        if (r.turned != bool(imu & 1) || r.rotated != bool(imu & 2))
          return 3;
        if (r.turned)
          robot.hearGyro(r.gyro, now);
        if (r.rotated)
          robot.hearRotation(r.quat, now);
      }
      for (int j = 0; j < 12; j++)
        if (joints >> j & 1)
          robot.hearJoint(j, f[11 + 2 * j], f[12 + 2 * j], now);
      if (pending != STAND) {
        refusal = robot.walk(gait, pending, now);
        if (!refusal)
          pending = STAND;
      }
      const bool ok = robot.tick(now, f[1]);
      std::vector<float> r{float(ok), robot.vx, robot.vz, float(robot.balance.standing()), float(robot.speedKnown), float(robot.balance.blocked)};
      for (auto &m : robot.frames) { // decoded the way an S1 reads it
        float pos;
        int16_t vel, torque;
        memcpy(&pos, m, 4);
        memcpy(&vel, m + 4, 2);
        memcpy(&torque, m + 6, 2);
        r.insert(r.end(), {pos, vel * .001f, torque * .001f});
      }
      reply(r);
      break;
    }
    case 5: { // the sketch's own defaults
      const Tuning t;
      const Frame b;
      reply({float(t.on), t.support, t.level, t.damping, t.step, t.height, b.mass, b.length, b.width, USABLE_TORQUE, DRIVE_SPEED});
      break;
    }
    case 6: // the sketch's own default step instead of Studio's
      gait.shape(.060f, .040f, f[1], .6f);
      pending = Pattern(int(f[0]));
      reply({1});
      break;
    case 4: // stop walking
      law.stop();
      robot.balance.stop();
      reply({1});
      break;
    }
  }
}
