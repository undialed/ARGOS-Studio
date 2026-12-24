// Whole-robot balance on the Teensy 4.1. WATCH ONLY: it reads the IMU and the front-left drives and
// prints what balance would command. The CAN port is listen-only and nothing here writes to it, so
// this sketch cannot move a motor. Why, and what is left to do: README.md.
#include <FlexCAN_T4.h>
#include "imu.h"
#include "robot.h"

FlexCAN_T4<CAN1, RX_SIZE_256, TX_SIZE_16> can1;
Bno bno(0x4A, 2, 3); // address, INT, RST. SparkFun's BNO086 board is 0x4B
Robot robot;
Step gait;
constexpr uint32_t PERIOD_US = 2000; // 500 Hz: two frames per joint fill 40 % of a leg's CAN bus
uint32_t worst = 0, late = 0; // us, longest trip round loop(); control passes missed

void setup() {
  Serial.begin(115200);
  // Measured so far: front-left hip and knee (bringup/JOINT_LIMITS.md). `known` stays false for the
  // rest until each has its own zero, direction and limits.
  for (Axis &a : robot.axis)
    a = {false, 0, 0, 1, HIP_DEG_PER_TURN, 0, 0, 0};
  robot.axis[1] = {true, 1, 1, 1, HIP_DEG_PER_TURN, QT0_DEG, LO[0], HI};
  robot.axis[2] = {true, 1, 2, 1, KNEE_DEG_PER_TURN, QC0_DEG, LO[1], HI};
  gait.shape(.060f, .040f, .6f, .6f);
  can1.begin();
  can1.setBaudRate(1000000, LISTEN_ONLY);
  bno.begin();
}

void readDrives() {
  CAN_message_t m;
  for (int k = 0; k < 16 && can1.read(m); k++)
    for (int j = 0; j < 12; j++)
      if (robot.axis[j].bus == 1 && m.id == uint32_t(robot.axis[j].node << 5 | 0x09) && m.len == 8 &&
          !m.flags.extended && !m.flags.remote) {
        float f[2];
        memcpy(f, m.buf, 8);
        robot.hearJoint(j, f[0], f[1], micros());
      }
}

void readImu() {
  bno.tick();
  Reports &r = bno.reports;
  if (r.turned)
    robot.hearGyro(r.gyro, micros());
  if (r.rotated)
    robot.hearRotation(r.quat, micros());
  r.turned = r.rotated = false;
}

void command(char *line) {
  Tuning t;
  int on;
  char extra;
  if (sscanf(line, "tune %d %f %f %f %f %f %c", &on, &t.support, &t.level, &t.damping, &t.step, &t.height, &extra) == 6 &&
      (on == 0 || on == 1) && t.valid()) {
    t.on = on;
    robot.balance.tuning = t;
    Serial.println("OK tune");
  } else if (!strcmp(line, "trot") || !strcmp(line, "walk")) {
    const char *why = robot.walk(gait, *line == 't' ? TROT : WALK, micros());
    Serial.println(why ? why : "OK");
  } else if (!strcmp(line, "stand")) {
    robot.balance.stop();
    Serial.println("OK");
  } else if (!strcmp(line, "reset")) {
    const Tuning keep = robot.balance.tuning;
    robot.balance = Balance{};
    robot.balance.tuning = keep;
    robot.imu.face();
    Serial.println("OK");
  } else
    Serial.println("commands: stand, trot, walk, reset, tune on support level damping step height");
}

void readUsb() {
  static char line[96];
  static unsigned used = 0;
  for (int k = 0; k < 64 && Serial.available(); k++) {
    const char c = Serial.read();
    if (c == '\r')
      continue;
    if (c != '\n') {
      if (used < sizeof(line) - 1)
        line[used] = c;
      used++;
      continue;
    }
    const bool fits = used < sizeof(line);
    line[fits ? used : 0] = 0;
    if (used)
      command(line);
    used = 0;
  }
}

void report() {
  static uint32_t sent = 0;
  if (millis() - sent < 50 || Serial.availableForWrite() < 1024)
    return;
  sent = millis();
  const uint32_t now = micros();
  const float *u = robot.imu.up, *h = robot.balance.lean;
  const char *why = robot.notReady(now);
  // Positive roll: left side high. Positive pitch: rear high. Legs in mm, shorter is positive.
  Serial.printf("roll %6.1f pitch %6.1f turned %6.1f imu %s accuracy %u restarts %lu errors %lu | legs FL %5.1f FR %5.1f "
                "RL %5.1f RR %5.1f | slowest %lu us late %lu | motors off: %s\n",
                atan2f(u[2], u[1]) * RAD_TO_DEG, atan2f(u[0], u[1]) * RAD_TO_DEG, robot.imu.yaw * RAD_TO_DEG,
                robot.imuFresh(now) ? "ok" : "MISSING", bno.reports.accuracy, bno.resets - 1, bno.errors, h[0] * 1000,
                h[1] * 1000, h[2] * 1000, h[3] * 1000, worst, late, why ? why : "watch only");
  worst = 0;
}

void loop() {
  static uint32_t next = micros();
  const uint32_t start = micros();
  readUsb();
  readDrives();
  readImu();
  const uint32_t now = micros();
  if (int32_t(now - next) >= 0) {
    if (now - next >= PERIOD_US) { // missed whole passes: count them and start again from here
      late += (now - next) / PERIOD_US;
      next = now;
    }
    next += PERIOD_US;
    robot.tick(now, PERIOD_US * 1e-6f);
  }
  report();
  worst = max(worst, micros() - start); // everything, bus waits included
}
