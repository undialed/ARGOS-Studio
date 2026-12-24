#pragma once
#include "io.h"

enum Mode { Idle, Home, Stand, Lower, Walk, Stroke, Test, Watch, Holding, Standing, Move };
const char *names[] = {"idle", "home",  "stand",   "lower",    "walk", "stroke",
                       "test", "watch", "holding", "standing", "move"};
Mode mode = Idle;
uint32_t action = 0, started = 0;
Link heartbeat;
bool session = false, releasing = false;
bool wholeLeg = false;
uint32_t overruns = 0;
const char *diagnosticDone = nullptr;
int diagnosticAxis = 0, holdingSupport = -1;
float standQ[2], historyQ[2][3];
bool homed() { return wholeLeg && joints[0].homed && joints[1].homed; }
bool standing() { return mode == Standing || mode == Watch; }
void event(const char *what, const char *why) {
  out.emit("EV %lu %s %s", (unsigned long)action, what, why);
}
struct Trial {
  int index = 0;
  Gain old;
  float delta = 0;
  struct Record {
    uint32_t us;
    float cmd, pos;
  } data[2048];
  int used = 0, sent = 0;
  uint32_t zero = 0, seq = 0;
  bool replay = false, overflow = false;
  void sample(Node &n) {
    if (used < 2048)
      data[used++] = {micros() - zero, n.cmd, n.pos};
    else
      overflow = true;
  }
  void transmit() {
    if (!replay || out.count >= 8)
      return;
    if (sent < used) {
      const Record &r = data[sent++];
      out.emit("D %lu %d %lu %.8g %.8g", (unsigned long)seq, index + 1, (unsigned long)r.us, r.cmd,
               r.pos);
    } else {
      out.emit("END %lu %d", (unsigned long)seq, used);
      replay = false;
      event("done", "holding stand");
    }
  }
} trial;

struct Upload {
  Path buffers[2];
  int active = 0, received = 0;
  uint32_t crc = 0, expected = 0, checking = 0;
  bool open = false, ready = false;
  Checker checker;
  Path &stage() { return buffers[1 - active]; }
  void cancel() {
    if (checking)
      ack(checking, "path check cancelled");
    checking = 0;
    open = ready = false;
  }
  void append(const char *a, const char *b) {
    for (const char *s : {a, " ", b, "\n"})
      crc = crcUpdate(crc, s);
  }
} upload;

// No gain readback. Publish estimates only at the end of an ordered write.
// Losing either node invalidates the pair until a complete new BASELINE.
struct GainWrite {
  enum Kind { None, Baseline, Candidate, Restore } kind = None;
  uint32_t ticket = 0;
  Gain value;
  const char *reason = nullptr;
  bool uncertain = false;
  void start(Kind op, Gain g) {
    kind = op;
    value = g;
    if (op == Baseline) {
      gainsKnown = false;
      uncertain = false;
      gains(0, g);
      gains(1, g);
    } else
      gains(trial.index, g);
    ticket = busOut.issued;
  }
  void invalidate() {
    gainsKnown = false;
    uncertain = true;
  }
  void finish() {
    if (kind == None || int32_t(busOut.completed - ticket) < 0)
      return;
    if (kind == Baseline) {
      if (!uncertain) {
        for (Node &n : nodes)
          n.gain = value;
        gainsKnown = true;
        event("baseline", "both live only");
      } else
        event("abort", "baseline uncertain");
    } else {
      nodes[trial.index].gain = value;
      if (kind == Restore)
        event("revert", reason);
      else {
        started = millis();
        for (Node &n : nodes) {
          n.velocity = Window{};
          n.current = Window{};
        }
      }
    }
    kind = None;
  }
} gainWrite;

const char *watchViolation = nullptr;
void revert(const char *why) {
  if (gainWrite.kind == GainWrite::Candidate) {
    busOut.clear();
    gainWrite.invalidate();
  }
  gainWrite.reason = why;
  gainWrite.start(GainWrite::Restore, trial.old);
  mode = Standing;
}
void requestIdle() {
  for (int i = 0; i < 2; i++)
    idle(i);
  releasing = true;
}
void cancelPending();
void release(const char *why) {
  // Repeated Stop and slow arbitration preserve the outstanding disarms
  // and any already queued rollback behind them.
  if (mode == Idle && (releasing || gainWrite.kind == GainWrite::Restore) && !diagnosticDone &&
      disarm[0].state != Disarm::None && disarm[1].state != Disarm::None) {
    busOut.fault = false;
    return;
  }
  busOut.clear();
  if (diagnosticDone)
    event("abort", why);
  diagnosticDone = nullptr;
  holdingSupport = -1;
  trial.replay = false;
  requestIdle();
  if (gainWrite.kind == GainWrite::Baseline) {
    gainWrite.invalidate();
    gainWrite.kind = GainWrite::None;
    event("abort", "baseline interrupted");
  } else if (mode == Watch) {
    revert("gain watch interrupted");
  } else if (gainWrite.kind == GainWrite::Restore)
    gainWrite.start(GainWrite::Restore, trial.old);
  if (mode == Home)
    joints[0].homed = joints[1].homed = false;
  if (mode != Idle)
    event("release", why);
  mode = Idle;
  cancelPending();
}
void endDiagnostic(int i, const char *detail) {
  idle(i);
  diagnosticAxis = i;
  diagnosticDone = detail;
  releasing = true;
  mode = Idle;
}
void retryRelease() {
  releasing = false;
  for (int i = 0; i < 2; i++) {
    Disarm &d = disarm[i];
    Node &n = nodes[i];
    if (d.state == Disarm::None)
      continue;
    bool idleNow = n.heartbeat && n.state == AXIS_IDLE && millis() - n.hbAt <= STALE_MS;
    if (d.state == Disarm::Confirmed && !idleNow)
      d.request();
    if (!d.waiting())
      continue;
    if (idleNow && d.fence.accepts(n.hbAt)) {
      d.state = Disarm::Confirmed;
      out.emit("EV %lu confirmed %d", (unsigned long)action, i + 1);
      continue;
    }
    releasing = true;
    if (d.state == Disarm::Pending && millis() - d.since >= 600) {
      d.state = Disarm::Failed;
      out.emit("EV %lu disarm_failed %d IDLE unconfirmed, still retrying", (unsigned long)action,
               i + 1);
    }
  }
  if (diagnosticDone && !releasing) {
    if (const char *why = nodes[diagnosticAxis].problem(false))
      event("abort", why);
    else {
      joints[diagnosticAxis].homed = true;
      event("done", diagnosticDone);
    }
    diagnosticDone = nullptr;
  }
}

const char *check(int i, float speed, bool bounds = true, bool closed = true) {
  Node &n = nodes[i];
  if (const char *why = n.problem(closed))
    return why;
  if (fabsf(n.vel) > speed)
    return "overspeed";
  if (bounds && (n.pos < joints[i].lo - .08f || n.pos > joints[i].hi + .08f))
    return "outside soft limits";
  return nullptr;
}
bool guard(float speed = ABORT_VEL, bool track = false) {
  for (int i = 0; i < 2; i++) {
    if (const char *why = check(i, speed)) {
      release(why);
      return false;
    }
    if (track) {
      float err = INFINITY;
      for (float q : historyQ[i])
        err = fminf(err, fabsf(nodes[i].pos - q));
      if (err > TRACK_ERR_MAX) {
        release("not following the command");
        return false;
      }
    }
  }
  return true;
}
void atStand(bool announce = true) {
  for (int i = 0; i < 2; i++) {
    position(i, standQ[i]);
    control(i, CONTROL_POSITION, INPUT_PASSTHROUGH);
    limits(i);
  }
  mode = Standing;
  if (announce)
    event("done", "holding stand");
}

#include "homing.h"
#include "stream.h"

void watchSample(Window &w, float value, bool iq) {
  if (watchViolation || gainWrite.kind == GainWrite::Candidate)
    return;
  if (!finiteFloat(value) || millis() - (w.count ? w.last : started) > STALE_MS)
    watchViolation = "invalid or missing watch samples";
  w.add(value);
  w.last = millis();
  if (w.high(iq ? 6.f : .3f, iq))
    watchViolation = iq ? "current deviation above 6 A" : "velocity RMS above 0.3 turns/s";
}
void loseReference(int i) {
  if (diagnosticDone && diagnosticAxis == i) {
    event("abort", "diagnostic feedback lost");
    diagnosticDone = nullptr;
  }
  joints[i].homed = false;
  wholeLeg = false;
  gainWrite.invalidate();
}
void pollCan() {
  for (int k = 0; k < 16; k++) {
    CAN_message_t m;
    if (!can1.read(m)) {
      for (int i = 0; i < 2; i++)
        for (auto *f : {&zeroFence[i], &disarm[i].fence})
          if (f->sent && !f->drained) {
            f->at = millis();
            f->drained = true;
          }
      break;
    }
    if (m.flags.overrun)
      overruns++;
    if (m.flags.extended || m.flags.remote)
      continue;
    int i = (m.id >> 5) - 1;
    if (i < 0 || i >= 2)
      continue;
    Node &n = nodes[i];
    uint32_t now = millis();
    switch (m.id & 31) {
    case CMD_HEARTBEAT:
      if (m.len >= 6) {
        memcpy(&n.errors, m.buf, 4);
        if (n.heartbeat && now - n.hbAt > STALE_MS)
          loseReference(i);
        n.state = m.buf[4];
        if (n.state == 0 || n.state == 2)
          loseReference(i);
        if (n.state != AXIS_IDLE && disarm[i].state == Disarm::Confirmed)
          disarm[i].request();
        n.hbAt = now;
        n.heartbeat = true;
      }
      break;
    case CMD_ENCODER_ESTIMATES:
      if (m.len == 8) {
        memcpy(&n.pos, m.buf, 4);
        memcpy(&n.vel, m.buf + 4, 4);
        if (n.encoder && now - n.encAt > STALE_MS)
          loseReference(i);
        n.encAt = now;
        n.encoder = true;
        if (!finiteFloat(n.pos) || !finiteFloat(n.vel)) {
          loseReference(i);
          if (mode != Home && mode != Idle)
            release("invalid encoder estimate");
        } else if (mode == Watch)
          watchSample(n.velocity, n.vel, false);
        else if (mode == Test && i == trial.index)
          trial.sample(n);
        else if (mode == Home && home.stage == Homing::Seek && home.moving(i))
          home.stall[i].update(n, now - home.since > (home.both ? BOTH_ARM_MS : 1000));
      }
      break;
    case CMD_IQ:
      if (m.len == 8) {
        memcpy(&n.iq, m.buf + 4, 4);
        n.iqAt = now;
        if (mode == Watch)
          watchSample(n.current, n.iq, true);
      }
      break;
    case CMD_BUS:
      if (m.len == 8) {
        memcpy(&n.bus, m.buf, 4);
        n.busAt = now;
      }
      break;
    }
  }
}

bool steadyWalk() {
  return mode == Walk && !stream.stopping && !stream.settling && !stream.blending &&
         !stream.starting;
}
bool validGains() {
  for (Node &n : nodes)
    if (!n.heartbeat || !n.encoder || millis() - n.hbAt > STALE_MS || millis() - n.encAt > STALE_MS)
      return false;
  return gainsKnown && gainWrite.kind == GainWrite::None;
}
void readouts() {
  static uint32_t iqAt = 0, busAt = 0, sent = 0;
  uint32_t now = millis();
  if (!releasing && busOut.size < 4) {
    if (now - iqAt >= 10) {
      iqAt = now;
      for (int i = 0; i < 2; i++)
        busOut.push(i, CMD_IQ, nullptr, 8, true);
    }
    if (now - busAt >= 100) {
      busAt = now;
      for (int i = 0; i < 2; i++)
        busOut.push(i, CMD_BUS, nullptr, 8, true);
    }
  }
  if (now - sent < 20 || out.count >= 8)
    return;
  sent = now;
  char row[2][144];
  for (int i = 0; i < 2; i++) {
    Node &n = nodes[i];
    bool h = n.heartbeat && now - n.hbAt <= STALE_MS, e = n.encoder && now - n.encAt <= STALE_MS;
    auto raw = [](float value) { return finiteFloat(value) ? value : NAN; };
    snprintf(row[i], sizeof(row[i]), "%d %d %lu %.8g %.8g %.8g %.8g %.8g %d %d %s", joints[i].id,
             n.state, (unsigned long)n.errors, raw(n.cmd), e ? raw(n.pos) : NAN,
             e ? raw(n.vel) : NAN, now - n.iqAt <= STALE_MS ? raw(n.iq) : NAN,
             now - n.busAt <= STALE_MS ? raw(n.bus) : NAN, h, e, disarm[i].name());
  }
  out.emit("T %lu %s %d %d %lu %d %d %lu %s %s", (unsigned long)now, names[mode], homed(),
           standing(), (unsigned long)action, steadyWalk(), validGains(), (unsigned long)overruns,
           row[0], row[1]);
}

const char *gainFault() {
  if (watchViolation)
    return watchViolation;
  for (Node &n : nodes) {
    if (!finiteFloat(n.iq) || millis() - n.iqAt > STALE_MS)
      return "measured current unavailable";
    if (mode == Watch && gainWrite.kind == GainWrite::None)
      for (Window *w : {&n.velocity, &n.current})
        if (millis() - (w->count ? w->last : started) > STALE_MS)
          return "watch sample gap";
  }
  return nullptr;
}

void ease(const char *why) {
  cancelPending();
  if (gainWrite.kind == GainWrite::Baseline) {
    busOut.clear();
    gainWrite.invalidate();
    gainWrite.kind = GainWrite::None;
    event("abort", "baseline interrupted");
  }
  if (trial.replay) {
    trial.replay = false;
    event("abort", why);
  }
  switch (mode) {
  case Home:
    home.interrupt(why);
    break;
  case Move:
    if (nodes[moveTest.axis].problem())
      release(why);
    else {
      busOut.clear();
      hold(moveTest.axis);
      mode = Holding;
      event("abort", why);
    }
    break;
  case Walk:
  case Stroke:
    stream.stop();
    break;
  case Lower:
    if (travel.stage != Travel::Rest) {
      if (check(0, ABORT_VEL) || check(1, ABORT_VEL))
        return release(why);
      event("stop", why);
      travel.begin(false, true);
    }
    break;
  case Test:
    event("abort", why);
    atStand(false);
    break;
  case Watch:
    revert(why);
    break;
  default:
    break; // stand is already the destination
  }
}

void advance() {
  for (int i = 0; i < 2; i++) {
    Node &n = nodes[i];
    if (!n.heartbeat || !n.encoder || millis() - n.hbAt > STALE_MS ||
        millis() - n.encAt > STALE_MS) {
      loseReference(i);
    }
  }
  if (session && millis() - heartbeat.last > 1000) {
    heartbeat.seen = false;
    session = false;
    ease("heartbeat lost");
    out.emit("EV 0 link heartbeat lost");
  }
  if (busOut.fault) {
    gainWrite.invalidate();
    release("CAN transmit failed");
  }
  gainWrite.finish();
  retryRelease();
  switch (mode) {
  case Home:
    home.tick();
    break;
  case Move:
    moveTest.tick();
    break;
  case Stand:
  case Lower:
    travel.tick();
    break;
  case Walk:
  case Stroke:
    stream.tick();
    break;
  case Standing:
    guard();
    break;
  case Holding:
    if (holdingSupport >= 0 && (nodes[holdingSupport].problem() ||
                                fabsf(nodes[holdingSupport].pos - home.heldPos) > HOLD_DRIFT))
      return release("support hold lost");
    for (int i = 0; i < 2; i++)
      if (disarm[i].state == Disarm::None && nodes[i].state != AXIS_IDLE) {
        if (const char *why = check(i, ABORT_VEL, joints[i].homed)) {
          release(why);
          break;
        }
        if (home.zeroPending[i] && !busOut.busy && int32_t(nodes[i].encAt - home.holdSince) > 20 &&
            (!zeroFence[i].sent || zeroFence[i].accepts(nodes[i].encAt))) {
          home.zeroPending[i] = false;
          hold(i);
        }
      }
    break;
  case Watch:
    if (!guard())
      break;
    if (const char *why = gainFault())
      revert(why);
    else if (!gainsKnown)
      revert("gain reference lost");
    else if (gainWrite.kind == GainWrite::None && millis() - started >= 3000) {
      for (Node &n : nodes)
        if (n.velocity.count < 20 || n.current.count < 20)
          return revert("insufficient samples");
      mode = Standing;
      event("kept", "live only");
    }
    break;
  case Test: {
    if (!guard())
      break;
    uint32_t elapsed = millis() - started;
    int i = trial.index;
    float target = standQ[i] + (elapsed >= 200 && elapsed < 700 ? trial.delta : 0);
    if (nodes[i].cmd != target)
      position(i, target);
    for (Node &n : nodes)
      if (fabsf(n.pos - n.cmd) > TRACK_ERR_MAX)
        return release("not following the command");
    if (trial.overflow) {
      event("abort", "step recording overflow");
      atStand(false);
    } else if (elapsed >= 1200) {
      trial.replay = true;
      atStand(false);
    }
    break;
  }
  default:
    break;
  }
  preflight();
}

void dispatch(Args &a) {
  uint32_t s = a.seq;
  if (a.is("HELLO", 0)) {
    ease("session replaced");
    heartbeat.seen = false;
    heartbeat.last = millis();
    session = true;
    out.emit("OK %lu HELLO 2 2 1 2", (unsigned long)s);
    return;
  }
  if (a.is("i", 0)) {
    release("operator release");
    return ack(s);
  }
  if (a.is("x", 0)) {
    ease("operator stop");
    return ack(s);
  }
  if (!session)
    return ack(s, "send HELLO first");
  if (a.is("HB", 0)) {
    if (millis() - heartbeat.last > 1000)
      return ack(s, "heartbeat expired, reconnect");
    heartbeat.beat(millis());
    return ack(s);
  }
  if (a.is("s", 0) || a.is("?", 0)) {
    out.emit("OK %lu STATUS %s %d %d %d", (unsigned long)s, names[mode], homed(), joints[0].homed,
             joints[1].homed);
    return;
  }
  if (a.is("f", 0)) {
    V2 foot;
    for (Node &n : nodes)
      if (const char *why = n.problem(false))
        return ack(s, why);
    if (!homed() || !legFK(thighRad(nodes[0].pos), crankRad(nodes[1].pos), foot))
      return ack(s, "foot position unknown, check homing");
    out.emit("OK %lu FOOT %.6g %.6g", (unsigned long)s, foot.x * 1000, foot.y * 1000);
    return;
  }
  if (a.is("GAINS", 0)) {
    if (!validGains()) {
      out.emit("OK %lu GAINS 1 0 nan nan nan 2 0 nan nan nan", (unsigned long)s);
      return;
    }
    Gain h = nodes[0].gain, k = nodes[1].gain;
    out.emit("OK %lu GAINS 1 1 %.9g %.9g %.9g 2 1 %.9g %.9g %.9g", (unsigned long)s, h.pos, h.vel,
             h.integ, k.pos, k.vel, k.integ);
    return;
  }
  if (heartbeat.lost(millis()))
    return ack(s, "send HB first");
  if (releasing)
    return ack(s, "waiting for idle confirmation");
  if (trial.replay)
    return ack(s, "still sending step data");
  if (gainWrite.kind != GainWrite::None)
    return ack(s, "gain write pending");
  if (strokes.pending || upload.checking)
    return ack(s, "still checking motion");
  if (a.is("M", 0))
    return ack(s, "knee first disabled, use L on support");
  if (a.is("h", 0) || a.is("k", 0)) {
    int i = a.is("h", 0) ? 0 : 1;
    if (mode != Idle || nodes[i].state != AXIS_IDLE || !joints[i].homed)
      return ack(s, "need homed idle joint");
    if (const char *why = check(i, ABORT_VEL, true, false))
      return ack(s, why);
    if (joints[0].homed && joints[1].homed) {
      float q[] = {nodes[0].pos, nodes[1].pos};
      q[i] = constrain(q[i] - .25f, LO[i], HI);
      if (poseProblem() || poseProblem(q[0], q[1]))
        return ack(s, STRAIGHT);
    }
    action = s;
    moveTest.begin(i);
    return ack(s);
  }
  if (a.is("L", 0) || a.is("B", 0) || a.is("H", 0) || a.is("K", 0)) {
    if (mode != Idle)
      return ack(s, "support leg and release before homing");
    for (Node &n : nodes)
      if (!n.heartbeat || n.state != AXIS_IDLE || millis() - n.hbAt > STALE_MS || !n.encoder ||
          millis() - n.encAt > STALE_MS)
        return ack(s, "need idle joints with fresh CAN data");
    cancelPending();
    action = s;
    home.begin(a.is("B", 0), a.is("H", 0) ? 0 : a.is("K", 0) ? 1 : -1);
    return ack(s);
  }
  if (!homed())
    return ack(s, "home the leg first");
  if (solve(v(0, 0), standQ))
    return ack(s, "stand pose outside model or soft limits");
  if (a.is("S", 0)) {
    if (mode != Idle && mode != Standing)
      return ack(s, "finish motion first");
    for (int i = 0; i < 2; i++)
      if (const char *why = check(i, ABORT_VEL, true, false))
        return ack(s, why);
    if (const char *why = poseProblem())
      return ack(s, why);
    action = s;
    travel.begin(false);
    return ack(s);
  }
  // Preserve automatic travel to stand for bench cycles only. The uploaded
  // path protocol always requires a separate, explicit START from stand.
  if (mode == Idle && strlen(a.verb) == 1 && strchr("VWQGC", a.verb[0])) {
    for (int i = 0; i < 2; i++)
      if (const char *why = check(i, ABORT_VEL, true, false))
        return ack(s, why);
    if (const char *why = poseProblem())
      return ack(s, why);
    upload.cancel();
    if (const char *why = strokes.configure(a))
      return ack(s, why);
    action = s;
    travel.begin(false, false, true);
    return;
  }
  if (mode != Standing && mode != Walk)
    return ack(s, "stand the leg first");
  if (mode == Walk && !steadyWalk())
    return ack(s, "wait for the transition to finish");
  if (a.is("BEGIN", 3)) {
    uint32_t n, ms, crc;
    upload.cancel();
    if (!a.number(0, n) || n < 3 || n > MAX_POINTS || !a.number(1, ms) || ms < 400 || ms > 5000 ||
        !a.number(2, crc))
      return ack(s, "need 3..2501 points, 400..5000 ms and decimal CRC32");
    upload.stage().n = n;
    upload.stage().ms = ms;
    upload.received = 0;
    upload.open = true;
    upload.expected = crc;
    upload.crc = ~0u;
    upload.append(a.field[0], a.field[1]);
    return ack(s);
  }
  if (a.is("P", 3)) {
    uint32_t index;
    V2 p;
    if (!upload.open || !a.number(0, index) || index != uint32_t(upload.received) ||
        index >= uint32_t(upload.stage().n))
      return ack(s, "expected next point in order");
    if (!a.real(1, p.x) || !a.real(2, p.y))
      return ack(s, "need finite decimal coordinates");
    upload.stage().mm[upload.received++] = p;
    upload.append(a.field[1], a.field[2]);
    return ack(s);
  }
  if (a.is("COMMIT", 0)) {
    if (!upload.open || upload.received != upload.stage().n)
      return ack(s, "incomplete path");
    upload.open = false;
    if ((upload.crc ^ ~0u) != upload.expected)
      return ack(s, "path checksum mismatch");
    upload.checker.begin(upload.stage());
    upload.checking = s;
    return;
  }
  if (a.is("START", 0) || a.is("UPDATE", 0)) {
    if ((mode == Walk) != a.is("UPDATE", 0))
      return ack(s, "START from stand, UPDATE during walk");
    if (!upload.ready)
      return ack(s, "commit a valid path first");
    action = s;
    stream.startOrReplace();
    return ack(s);
  }
  if (mode == Walk && strcmp(a.verb, "C"))
    return ack(s, "end the walk first");
  if (a.is("R", 0)) {
    if (const char *why = poseProblem(joints[0].restPos, joints[1].restPos))
      return ack(s, why);
    cancelPending();
    action = s;
    travel.begin(true);
    return ack(s);
  }
  bool baseline = a.is("BASELINE", 3);
  if (baseline || a.is("GAIN", 4) || a.is("STEP", 2)) {
    uint32_t id = 1;
    if (!baseline && (!a.number(0, id) || id < 1 || id > 2))
      return ack(s, "unknown joint");
    int i = id - 1;
    for (int j = 0; j < 2; j++) {
      if (const char *why = check(j, ABORT_VEL))
        return ack(s, why);
      if (fabsf(nodes[j].pos - standQ[j]) > .01f || fabsf(nodes[j].vel) > .1f)
        return ack(s, "wait for stand to settle");
    }
    if (baseline || a.is("GAIN", 4)) {
      int f = baseline ? 0 : 1;
      Gain g;
      if (!a.real(f, g.pos) || !a.real(f + 1, g.vel) || !a.real(f + 2, g.integ) || !g.valid())
        return ack(s, "need 0 < pos <= 100, 0 < vel <= 1 and 0 <= vel_int <= 10 times vel");
      if (baseline) {
        action = s;
        gainWrite.start(GainWrite::Baseline, g);
        return ack(s);
      }
      if (!gainsKnown)
        return ack(s, "gains unknown, send BASELINE first");
      watchViolation = nullptr;
      if (const char *why = gainFault())
        return ack(s, why);
      trial.index = i;
      trial.old = nodes[i].gain;
      gainWrite.start(GainWrite::Candidate, g);
      mode = Watch;
    } else {
      float d;
      if (!a.real(1, d) || fabsf(d) > .025f || fabsf(d) < .001f || standQ[i] + d < LO[i] ||
          standQ[i] + d > HI)
        return ack(s, "need a step of 0.001..0.025 turns in either direction inside limits");
      trial.overflow = false;
      trial.delta = d;
      trial.used = trial.sent = 0;
      trial.zero = micros();
      trial.seq = s;
      mode = Test;
    }
    trial.index = i;
    started = millis();
    action = s;
    return ack(s);
  }
  if (strlen(a.verb) == 1 && strchr("VWQGC", a.verb[0])) {
    upload.cancel();
    if (const char *why = strokes.configure(a))
      return ack(s, why);
    return;
  }
  ack(s, "unknown command or wrong argument count");
}

struct Input {
  Line line;
  char bytes[4096];
  unsigned head = 0, count = 0;
  void reset(const char *why, bool emergency) {
    head = count = 0;
    line = Line{};
    session = false;
    heartbeat.seen = false;
    trial.replay = false;
    out.count = out.head = 0;
    out.overflow = false;
    if (emergency) {
      release(why);
      ack(0);
    } else {
      ease(why);
      ack(0, why);
    }
  }
  void pump() {
    // Scan the complete Teensy USB receive capacity before *any* parsing.
    static char chunk[4096];
    // The core re-enables USB IRQ when requeuing a packet. Never let
    // one read iterate into a second packet with IRQ already enabled.
    int n = 0;
    bool stop = false;
    for (; n < int(sizeof(chunk)); n++) {
      int got = usb_serial_read(chunk + n, 1);
      if (got <= 0) {
        if (got < 0)
          n = -1;
        break;
      }
      stop |= chunk[n] == '!';
    }
    if (stop)
      return reset("operator release", true);
    if (n < 0 || count + n > sizeof(bytes))
      return reset("input overrun, reconnect", false);
    if (out.overflow || out.count > 56)
      return reset("output overrun, reconnect", false);
    for (int i = 0; i < n; i++)
      bytes[(head + count++) % sizeof(bytes)] = chunk[i];
    for (int k = 0; k < 256 && count; k++) {
      char c = bytes[head];
      head = (head + 1) % sizeof(bytes);
      count--;
      Line::Result r = line.push(c);
      if (r == Line::More)
        continue;
      if (r == Line::Stop)
        return reset("operator release", true);
      Args a;
      if (!a.parse(line.text) || r == Line::Bad)
        ack(a.seq, "malformed or overlong line");
      else
        dispatch(a);
      break;
    }
  }
} input;

void service() {
  input.pump();
  busOut.flushOne();
  // Count the first RX burst after both candidate frames complete.
  if (gainWrite.kind == GainWrite::Candidate && !busOut.fault)
    gainWrite.finish();
  pollCan();
  advance();
  readouts();
  trial.transmit();
  out.flushOne();
}
