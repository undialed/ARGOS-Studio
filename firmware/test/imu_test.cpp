// The sketch's own BNO085 reader against a pretend chip, and the safety edges of Robot.
#define ARDUINO 1
#include "Wire.h"
#include "imu.h"
#include "robot.h"
#include <cstdio>
#include <cstdlib>
static void check(bool ok, const char *what) {
  printf("%s %s\n", ok ? "ok  " : "FAIL", what);
  if (!ok)
    exit(1);
}
static int gyros, turns;
static void run(Bno &b, int ms) {
  gyros = turns = 0;
  for (int i = 0; i < ms; i++) {
    clockMs++;
    chip.step();
    Wire.spent = 0;
    b.tick();
    Wire.longest = std::max(Wire.longest, Wire.spent);
    gyros += b.reports.turned;
    turns += b.reports.rotated;
    b.reports.turned = b.reports.rotated = false;
  }
}
int main() {
  Bno b(0x4A, 2, 3);
  b.begin();
  run(b, 400);
  run(b, 300);
  check(gyros > 50 && turns > 50 && chip.resets == 1, "starts, reads past the announcements, gets both reports");
  check(b.reports.gyro[0] == 1 && b.reports.gyro[2] == -1 && b.reports.quat[3] == 1, "decodes the numbers");
  check(Wire.longest <= 68, "never moves more than 68 bytes in one call");
  chip.muteGyro = true;
  run(b, 1000);
  check(chip.resets == 2, "one silent report restarts the chip");
  chip.muteGyro = false;
  run(b, 1500);
  check(gyros > 50 && turns > 50, "and it recovers");
  chip.zeros = true;
  run(b, 1000);
  check(chip.resets >= 3 && turns < 200, "an all-zero rotation is not a rotation");
  chip.zeros = false;
  run(b, 1500);
  chip.power(false);
  chip.power(true); // brown-out: it forgets what was asked
  run(b, 600);
  chip.refuse = 5;
  run(b, 1500);
  run(b, 200);
  check(gyros > 30 && turns > 30, "failed requests are sent again");

  auto fresh = [] {
    Robot r;
    for (int j = 0; j < 12; j++)
      r.axis[j] = j % 3 == 2 ? Axis{true, 0, 0, 1, KNEE_DEG_PER_TURN, QC0_DEG, LO[1], HI}
                             : Axis{true, 0, 0, 1, HIP_DEG_PER_TURN, j % 3 ? QT0_DEG : 0, j % 3 ? LO[0] : -.8f, j % 3 ? HI : .8f};
    return r;
  };
  auto hear = [](Robot &r, uint32_t now, float roll, bool gyro = true) {
    const float q[4] = {sinf(roll / 2), 0, 0, cosf(roll / 2)}, w[3] = {};
    float a, c;
    legIK(v(STAND_X, STAND_Y), a, c);
    r.hearRotation(q, now);
    if (gyro)
      r.hearGyro(w, now);
    for (int j = 0; j < 12; j++)
      r.hearJoint(j, r.axis[j].turns(j % 3 == 0 ? 0 : j % 3 == 1 ? a : c), 0, now);
  };
  for (float deg : {-46.f, -44.f, 44.f, 46.f}) {
    Robot r = fresh();
    hear(r, 1000, deg * DEG_TO_RAD);
    if (r.tick(1000, .002f) != (fabsf(deg) < 45))
      check(false, "45 degree limit");
  }
  check(true, "releases at 46 degrees, holds at 44");
  Robot r = fresh();
  hear(r, 1000, 0);
  check(r.tick(1000, .002f) && !r.notReady(1000), "ready with fresh sensors");
  for (uint32_t t = 3000; t < 700000; t += 2000)
    r.tick(t, .002f);
  check(r.notReady(1000) != nullptr, "readings from one clock wrap ago are not fresh");
  hear(r, 2000, 0);
  check(!r.notReady(2000), "until they are heard again");
  static Step s;
  s.shape(.06f, .04f, .6f, .6f);
  check(!r.walk(s, TROT, 2000), "walks when ready");
  r.vx = .1f;
  r.tick(2000, .002f);
  for (int i = 0; i < 4; i++) { // inside both soft limits, yet no pose of the linkage
    r.hearJoint(i * 3 + 1, -2.f, 0, 4000);
    r.hearJoint(i * 3 + 2, -.5f, 0, 4000);
  }
  r.tick(4000, .002f);
  check(!r.speedKnown && r.vx == 0, "impossible leg readings do not leave an old speed behind");
  r.hearJoint(0, NAN, 0, 5000);
  check(r.joint[0].at != 5000, "ignores a reading that is not a number");
}
