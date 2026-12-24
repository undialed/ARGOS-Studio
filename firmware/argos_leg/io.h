#pragma once
#include "path.h"
#include <stdarg.h>
#include <stdio.h>
FlexCAN_T4<CAN1, RX_SIZE_256, TX_SIZE_16> can1;

enum : uint8_t {
  CMD_HEARTBEAT = 0x01,
  CMD_SET_AXIS_STATE = 0x07,
  CMD_ENCODER_ESTIMATES = 0x09,
  CMD_SET_CONTROLLER_MODE = 0x0B,
  CMD_SET_INPUT_POS = 0x0C,
  CMD_SET_INPUT_VEL = 0x0D,
  CMD_SET_LIMITS = 0x0F,
  CMD_SET_TRAJ_VEL_LIMIT = 0x11,
  CMD_SET_TRAJ_ACCEL_LIMITS = 0x12,
  CMD_SET_ABSOLUTE_POSITION = 0x19,
  CMD_CLEAR_ERRORS = 0x18,
};
const uint32_t AXIS_IDLE = 1, AXIS_CLOSED_LOOP = 8;
const uint32_t CONTROL_VELOCITY = 2, CONTROL_POSITION = 3;
const uint32_t INPUT_PASSTHROUGH = 1, INPUT_TRAP_TRAJ = 5;

// Normal running limits (runtime only, not saved on the S1)
const float CURRENT_LIM = 8.0f, VEL_LIM = 2.0f; // A, motor turns/s
const float TRAJ_VEL = 1.0f,
            TRAJ_ACC = 2.0f; // motor turns/s, turns/s^2 (was 0.5 / 1.0; S, R, B's move to stand)

// Homing
const float HOME_VEL = 0.4f;     // motor turns/s toward the + stop (was 0.2)
const float HOME_CURRENT = 6.0f; // A (was 4): ~4 Nm at the joint, ~65 N cable tension at the stop
// Stall = moved less than STALL_DIST over the last STALL_MS. (The S1's speed estimate jitters by
// about ±0.03 turns/s at rest, so a speed threshold can't tell "pressed on the stop" from
// "moving".)
const float STALL_DIST = 0.01f; // motor turns
const uint32_t STALL_MS = 500;
const float HOME_VEL_ABORT = 1.0f; // turns/s (was 0.6)

const uint32_t STALE_MS = 300;
const float ABORT_VEL = 1.5f;

struct Joint {
  const char *name;
  uint8_t id;
  float lo, hi;        // soft limits after homing, motor turns
  float maxHomeTravel; // more travel than this while homing = something is wrong
  bool homed;
  float restPos; // where the joint was before homing (resting on its support), in the homed frame
};
Joint joints[] = {
    {"hip", 1, LO[0], HI, 2.80f, false, 0},
    {"knee", 2, LO[1], HI, 2.75f, false, 0},
};

// While one joint homes or moves, the other can be held in closed loop and watched.
// Holding current is kept moderate so that if the moving joint pushes on the held one through the
// shared axis, the held joint visibly drifts (caught below) instead of silently overpowering it.
const float HOLD_CURRENT = 2.0f; // A, below HOME_CURRENT: a jam through the linkage must push the
                                 // held joint off (5 A let the hip false-stall)
const float HOLD_DRIFT = 0.05f; // motor turns the held joint may move before everything stops
enum : uint8_t { CMD_IQ = 0x14, CMD_BUS = 0x17, CMD_POS_GAIN = 0x1a, CMD_VEL_GAINS = 0x1b };
struct Node {
  uint32_t errors = 0, hbAt = 0, encAt = 0, iqAt = 0, busAt = 0;
  uint8_t state = 0;
  bool heartbeat = false, encoder = false;
  float pos = NAN, vel = NAN, iq = NAN, bus = NAN, cmd = NAN;
  Gain gain;
  Window velocity, current;
  const char *problem(bool closed = true) const {
    if (!heartbeat || millis() - hbAt > STALE_MS)
      return "heartbeat stale";
    if (!encoder || millis() - encAt > STALE_MS)
      return "encoder message stale";
    if (errors)
      return "axis error";
    if (!finiteFloat(pos) || !finiteFloat(vel))
      return "invalid position or speed";
    if (closed && state != AXIS_CLOSED_LOOP)
      return "left closed loop";
    return nullptr;
  }
} nodes[2];

// A mailbox becoming inactive is the earliest time we can know a request
// finished. Drain already buffered RX before trusting a later observation.
struct FeedbackFence {
  bool sent = false, drained = false;
  uint32_t at = 0;
  void finish() {
    sent = true;
    drained = false;
    at = millis();
  }
  bool accepts(uint32_t time) const { return drained && int32_t(time - at) > 0; }
} zeroFence[2];

struct Disarm {
  enum State { None, Pending, Confirmed, Failed } state = None;
  uint32_t since = 0, submitted = 0;
  bool attempted = false;
  FeedbackFence fence;
  bool waiting() const { return state == Pending || state == Failed; }
  bool due() const { return waiting() && (!attempted || millis() - submitted >= 10); }
  void request() {
    if (waiting())
      return;
    *this = Disarm{};
    state = Pending;
    since = millis();
  }
  const char *name() const {
    return state == None        ? "none"
           : state == Confirmed ? "confirmed"
           : state == Failed    ? "failed"
                                : "pending";
  }
} disarm[2];

bool gainsKnown = false;
// IDLE requests live outside the cancellable queue. A blocked write never
// advances priority. Only MB8 can be in flight, even across clear().
struct CanOut {
  CAN_message_t queue[32], active;
  unsigned head = 0, size = 0;
  bool fault = false, busy = false;
  uint32_t last = 0, issued = 0, completed = 0, activeTicket = 0;
  int firstIdle = 0;
  // Allow a bounded two-frame rollback behind the first IDLE on each
  // axis even if a very slow bus makes both retries continuously due.
  bool restoring() const {
    return size &&
           ((queue[head].id & 31) == CMD_POS_GAIN || (queue[head].id & 31) == CMD_VEL_GAINS);
  }
  void clear() {
    size = head = 0;
    fault = false;
  }
  void push(int i, uint8_t cmd, const void *p, int len, bool remote = false) {
    if (size == 32) {
      fault = true;
      return;
    }
    CAN_message_t m{};
    m.id = (joints[i].id << 5) | cmd;
    m.len = cmd == CMD_CLEAR_ERRORS ? 1 : 8;
    memset(m.buf, 0, 8);
    m.flags.remote = remote;
    if (p)
      memcpy(m.buf, p, len);
    if (!size && !busy)
      last = millis();
    queue[(head + size++) % 32] = m;
    issued++;
  }
  int nextIdle() const {
    const Disarm &a = disarm[firstIdle], &b = disarm[1 - firstIdle];
    if (!a.due())
      return b.due() ? 1 - firstIdle : -1;
    if (!b.due())
      return firstIdle;
    if (a.attempted != b.attempted)
      return a.attempted ? 1 - firstIdle : firstIdle;
    uint32_t now = millis();
    uint32_t ageA = now - (a.attempted ? a.submitted : a.since);
    uint32_t ageB = now - (b.attempted ? b.submitted : b.since);
    return ageA >= ageB ? firstIdle : 1 - firstIdle;
  }
  void flushOne() {
    int axis = nextIdle();
    if (axis >= 0 && restoring() && disarm[axis].attempted &&
        (!disarm[1 - axis].waiting() || disarm[1 - axis].attempted))
      axis = -1;
    if (!busy && !size && axis < 0)
      return;
    if (FLEXCAN_get_code(FLEXCANb_MBn_CS(CAN1, MB8)) != FLEXCAN_MB_CODE_TX_INACTIVE) {
      if (millis() - last > 5)
        fault = true;
      return;
    }
    if (busy) {
      busy = false;
      int i = (active.id >> 5) - 1;
      if ((active.id & 31) == CMD_SET_AXIS_STATE && active.buf[0] == AXIS_IDLE) {
        // A retry must not erase the first valid feedback boundary.
        if (!disarm[i].fence.sent)
          disarm[i].fence.finish();
      } else {
        completed = activeTicket;
        if ((active.id & 31) == CMD_SET_ABSOLUTE_POSITION)
          zeroFence[i].finish();
      }
    }
    if (axis < 0 && !size)
      return;
    if (axis >= 0) {
      active = CAN_message_t{};
      active.id = (joints[axis].id << 5) | CMD_SET_AXIS_STATE;
      active.len = 8;
      memset(active.buf, 0, 8);
      active.buf[0] = AXIS_IDLE;
    } else {
      active = queue[head];
      activeTicket = issued - size + 1;
    }
    if (can1.write(MB8, active) != 1) {
      fault = true;
      return;
    }
    if (axis >= 0) {
      disarm[axis].submitted = millis();
      disarm[axis].attempted = true;
      firstIdle = 1 - axis;
    } else {
      head = (head + 1) % 32;
      size--;
    }
    busy = true;
    last = millis();
  }
} busOut;

void word(int i, uint8_t cmd, uint32_t value) {
  if (cmd == CMD_SET_AXIS_STATE && value == AXIS_CLOSED_LOOP)
    disarm[i] = Disarm{};
  busOut.push(i, cmd, &value, 4);
}
void scalar(int i, uint8_t cmd, float value) {
  if (cmd == CMD_SET_ABSOLUTE_POSITION)
    zeroFence[i] = FeedbackFence{};
  busOut.push(i, cmd, &value, 4);
}
void pairF(int i, uint8_t cmd, float a, float b) {
  float d[2] = {a, b};
  busOut.push(i, cmd, d, 8);
}
void control(int i, uint32_t kind, uint32_t input) {
  uint32_t d[2] = {kind, input};
  busOut.push(i, CMD_SET_CONTROLLER_MODE, d, 8);
}
void limits(int i, float amps = CURRENT_LIM, float speed = VEL_LIM) {
  pairF(i, CMD_SET_LIMITS, speed, amps);
}
void position(int i, float q, float ff = 0) {
  if (!finiteFloat(q) || !finiteFloat(ff) || fabsf(ff) > 32) {
    busOut.fault = true;
    return;
  }
  uint8_t d[8] = {};
  int16_t speed = int16_t(ff * 1000);
  memcpy(d, &q, 4);
  memcpy(d + 4, &speed, 2);
  nodes[i].cmd = q;
  busOut.push(i, CMD_SET_INPUT_POS, d, 8);
}
void velocity(int i, float v) {
  nodes[i].cmd = NAN;
  pairF(i, CMD_SET_INPUT_VEL, v, 0);
}
void idle(int i) {
  nodes[i].cmd = NAN;
  disarm[i].request();
}
void gains(int i, Gain value) {
  scalar(i, CMD_POS_GAIN, value.pos);
  pairF(i, CMD_VEL_GAINS, value.vel, value.integ);
}
void trap(int i) {
  position(i, nodes[i].pos);
  scalar(i, CMD_SET_TRAJ_VEL_LIMIT, TRAJ_VEL);
  pairF(i, CMD_SET_TRAJ_ACCEL_LIMITS, TRAJ_ACC, TRAJ_ACC);
  control(i, CONTROL_POSITION, INPUT_TRAP_TRAJ);
  limits(i);
}
void hold(int i, float amps = CURRENT_LIM) {
  position(i, nodes[i].pos);
  control(i, CONTROL_POSITION, INPUT_PASSTHROUGH);
  limits(i, amps);
}

struct Output {
  char lines[64][384];
  unsigned head = 0, count = 0;
  bool overflow = false;
  void emit(const char *fmt, ...) {
    if (count == 64) {
      overflow = true;
      return;
    }
    char *s = lines[(head + count) % 64];
    va_list args;
    va_start(args, fmt);
    int n = vsnprintf(s, 383, fmt, args);
    va_end(args);
    if (n < 0 || n >= 383) {
      overflow = true;
      return;
    }
    s[n] = '\n';
    s[n + 1] = 0;
    count++;
  }
  void flushOne() {
    // Teensy 4 core 1.62 counts OTHER free 2048-byte transfers. Keep
    // two spare. We are the sole writer and send_now closes each transfer.
    if (!count || Serial.availableForWrite() < 4096)
      return;
    char *s = lines[head];
    size_t len = strlen(s);
    if (Serial.write((const uint8_t *)s, len) != len)
      return;
    Serial.send_now();
    head = (head + 1) % 64;
    count--;
  }
} out;
void ack(uint32_t seq, const char *why = nullptr) {
  if (why)
    out.emit("ERR %lu %s", (unsigned long)seq, why);
  else
    out.emit("OK %lu", (unsigned long)seq);
}
const float BOTH_HOME_VEL = 0.8f;   // motor turns/s (was 0.6; L uses HOME_VEL)
const uint32_t BOTH_STALL_MS = 300; // B only: still this long = at the stop (L keeps STALL_MS)
const uint32_t BOTH_ARM_MS = 500;   // B only: don't look for a stall before this (was 1000)

struct StallWatch {
  static const int N = 512;
  uint32_t t[N];
  float low[N], high[N];
  int head = 0, count = 0;
  uint32_t lastEnc = 0;
  bool still = false;
  void reset() {
    head = count = 0;
    lastEnc = 0;
    still = false;
  }
  // feed new encoder samples; `still` = moved less than STALL_DIST over the last STALL_MS
  uint32_t window = STALL_MS;
  void update(Node &n, bool armed) {
    if (count && n.encAt == lastEnc) {
      int idx = (head + N - 1) % N;
      low[idx] = fminf(low[idx], n.pos);
      high[idx] = fmaxf(high[idx], n.pos);
    } else {
      lastEnc = n.encAt;
      t[head] = n.encAt;
      low[head] = high[head] = n.pos;
      head = (head + 1) % N;
      if (count < N)
        count++;
    }
    still = false;
    if (!armed)
      return;
    float lo = n.pos, hi = n.pos;
    for (int k = 0; k < count; k++) {
      int idx = (head - 1 - k + N) % N;
      lo = fminf(lo, low[idx]);
      hi = fmaxf(hi, high[idx]);
      if (n.encAt - t[idx] >= window) {
        still = hi - lo < STALL_DIST;
        break;
      }
    }
  }
};
