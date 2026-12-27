#pragma once

// Timed stages replace leg_bench's polling waits. No stage owns the loop.
// Measured 2026-12-03 on the support: -1.5101 and -1.0440 turns.
// The known false stops were short by 0.36 and about 0.7 turns. The knee's was the leg's dead point.
constexpr float SUPPORT_TRAVEL[2] = {1.51f, 1.04f};
constexpr float SUPPORT_TOLERANCE = .30f;

// Both joints of a move leave together at one speed, so the opening angle is largest at one of its
// ends, within a degree. Checking the measured pose and the target covers the way between.
const char *poseProblem(float hip, float knee) {
  return opening(hip, knee) <= OPENING_MAX ? nullptr : STRAIGHT;
}
const char *poseProblem() { return poseProblem(nodes[0].pos, nodes[1].pos); }

struct Travel {
  enum Stage { Enable, Configure, Depart, Run, Rest } stage;
  int axis;
  uint32_t since, planned;
  float target[2];

  void next(Stage s) {
    stage = s;
    since = millis();
  }
  bool engagedOnly = false, settling = false, autoStand = false;
  void begin(bool lower, bool reversing = false, bool beforeStroke = false) {
    autoStand = beforeStroke;
    engagedOnly = lower || reversing;
    settling = false;
    mode = lower ? Lower : Stand;
    for (int i = 0; i < 2; i++)
      target[i] = lower ? joints[i].restPos : standQ[i];
    axis = 0;
    requested = false;
    next(Enable);
  }
  void tick() {
    uint32_t dt = millis() - since;
    if (stage == Rest) {
      if (releasing)
        settling = false;
      else if (!settling) {
        settling = true;
        since = millis();
      } else if (dt >= 800) {
        mode = Idle;
        event("done", "resting on support");
      }
      return;
    }
    for (int i = 0; i < 2; i++) {
      if (const char *why = check(i, ABORT_VEL, true, engagedOnly || i < axis))
        return release(why);
    }
    switch (stage) {
    case Enable:
      if (axis == 2) {
        for (int i = 0; i < 2; i++)
          trap(i);
        next(Depart);
      } else if (nodes[axis].state == AXIS_CLOSED_LOOP)
        axis++;
      else if (nodes[axis].state != AXIS_IDLE)
        release("joint not idle");
      else {
        position(axis, nodes[axis].pos);
        control(axis, CONTROL_POSITION, INPUT_TRAP_TRAJ);
        limits(axis);
        next(Configure);
      }
      break;
    case Configure:
      if (dt < 10)
        break;
      if (nodes[axis].state == AXIS_CLOSED_LOOP) {
        axis++;
        next(Enable);
      } else if (dt > 1010)
        release("did not enter closed loop");
      else if (!requested) {
        word(axis, CMD_SET_AXIS_STATE, AXIS_CLOSED_LOOP);
        requested = true;
      }
      break;
    case Depart:
      if (dt >= 20) {
        float dist = 0;
        for (int i = 0; i < 2; i++) {
          dist = fmaxf(dist, fabsf(nodes[i].pos - target[i]));
          position(i, target[i]);
        }
        planned = uint32_t(1000 * (dist / TRAJ_VEL + TRAJ_VEL / TRAJ_ACC));
        next(Run);
      }
      break;
    case Run:
      if (dt <= planned)
        break;
      if (fabsf(nodes[0].pos - target[0]) < .01f && fabsf(nodes[1].pos - target[1]) < .01f &&
          fabsf(nodes[0].vel) < .1f && fabsf(nodes[1].vel) < .1f) {
        if (mode == Stand)
          atStand(!autoStand);
        else {
          requestIdle();
          next(Rest);
        }
      } else if (dt >= planned + 1500) {
        for (int i = 0; i < 2; i++)
          hold(i);
        mode = Holding;
        event("abort", "target not reached, holding here");
      }
      break;
    case Rest:
      break;
    }
    if (stage != Configure)
      requested = false;
  }
  bool requested = false;
} travel;

struct Homing {
  enum Stage {
    Inspect,
    Clear,
    Relative,
    Support,
    Clamp,
    Settle,
    Prepare,
    Arm,
    Engage,
    Seek,
    Zero,
    Trap,
    Backoff,
    Swap,
    Verify
  } stage;
  uint32_t since = 0, duration = 0;
  int axis = 0, inspected = 0, engaging = 0, held = -1;
  float start[2], heldPos = 0;
  int supportAxis = -1;
  bool both = false, single = false;
  StallWatch stall[2];

  void next(Stage s) {
    stage = s;
    since = millis();
  }
  void begin(bool simultaneous, int one = -1) {
    mode = Home;
    wholeLeg = false;
    supportAxis = -1;
    zeroPending[0] = zeroPending[1] = false;
    single = one >= 0;
    axis = inspected = single ? one : 0;
    if (single)
      joints[one].homed = false;
    else
      joints[0].homed = joints[1].homed = false;
    both = simultaneous;
    held = -1;
    next(Inspect);
  }
  bool moving(int i) const { return both || i == axis; }
  // Unknown reference: never command stand. Do not change a held joint's
  // moderate current limit. Stop pending enables before they can run.
  uint32_t holdSince = 0;
  bool zeroPending[2] = {};
  void interrupt(const char *why) {
    busOut.clear();
    joints[0].homed = joints[1].homed = false;
    bool holding = false;
    for (int i = 0; i < 2; i++) {
      if (!nodes[i].problem()) {
        zeroPending[i] = stage == Zero && moving(i);
        if (zeroPending[i]) {
          velocity(i, 0);
          holdSince = millis();
        } else
          hold(i, i == supportAxis ? HOLD_CURRENT : CURRENT_LIM);
        holding = true;
      } else
        idle(i);
    }
    holdingSupport = held >= 0 && !nodes[held].problem() ? held : -1;
    mode = holding ? Holding : Idle;
    event("abort", why);
  }
  void model() {
    if (solve(v(0, 0), standQ))
      return interrupt("stand pose outside model or soft limits");
    V2 foot;
    if (!legFK(thighRad(joints[0].restPos), crankRad(joints[1].restPos), foot) ||
        !legFK(thighRad(both ? HI : nodes[0].pos), crankRad(both ? HI : nodes[1].pos), foot))
      return interrupt("model check failed, support leg and release");
    if (poseProblem() || poseProblem(joints[0].restPos, joints[1].restPos))
      return interrupt("leg too straight near its dead point, support leg and release");
    if (!both)
      for (int i = 0; i < 2; i++)
        if (nodes[i].pos < LO[i] - .02f || nodes[i].pos > HI + .02f)
          return interrupt("outside homed limits, support leg and release");
    wholeLeg = joints[0].homed = joints[1].homed = true;
    travel.begin(false);
  }
  void badTravel(int i, float measured, const char *reason, bool disarmAxis = false) {
    char why[160];
    snprintf(why, sizeof(why), "%s %s, measured %.4f turns, expected %.2f +/- %.2f", joints[i].name,
             reason, measured, SUPPORT_TRAVEL[i], SUPPORT_TOLERANCE);
    if (disarmAxis)
      failedAxis(why);
    else
      interrupt(why);
  }
  void failedAxis(const char *why) {
    if (held < 0 || nodes[held].problem())
      return release(why);
    // Keep the sound support axis at its existing moderate hold as in L.
    busOut.clear();
    idle(axis);
    releasing = true;
    holdingSupport = held;
    mode = Holding;
    event("abort", why);
  }
  void tick() {
    uint32_t dt = millis() - since;
    float speed = both ? BOTH_HOME_VEL : HOME_VEL;
    if (held >= 0) {
      if (const char *why = nodes[held].problem())
        return release(why);
      if (fabsf(nodes[held].pos - heldPos) > HOLD_DRIFT)
        return release("held joint pushed off position");
    }
    if (stage >= Prepare)
      for (int i = 0; i < 2; i++) {
        bool closed = stage >= Seek || (stage == Engage && i < engaging);
        bool bounds = stage == Trap || stage == Backoff || stage == Verify || stage == Swap;
        if (stage == Swap && i == 1) {
          closed = false;
          bounds = false;
        }
        if (!moving(i) && stage != Verify && stage != Swap)
          continue;
        if (const char *why = check(i, bounds ? ABORT_VEL : (both ? 2.5f * speed : HOME_VEL_ABORT),
                                    bounds, closed))
          return failedAxis(why);
      }
    switch (stage) {
    case Inspect:
    case Clear:
    case Relative: {
      Node &n = nodes[inspected];
      if (!n.heartbeat || millis() - n.hbAt > STALE_MS || n.state != AXIS_IDLE)
        return release("need fresh idle heartbeat");
      if (stage == Inspect && n.errors) {
        uint8_t ident = 0;
        busOut.push(inspected, CMD_CLEAR_ERRORS, &ident, 1);
        next(Clear);
        break;
      }
      if (stage == Clear && dt < 300)
        break;
      if (!n.errors && n.encoder && millis() - n.encAt <= STALE_MS && isnan(n.pos) &&
          stage != Relative) {
        scalar(inspected, CMD_SET_ABSOLUTE_POSITION, 0);
        next(Relative);
        break;
      }
      if (stage == Relative && (!zeroFence[inspected].accepts(n.encAt) || !finiteFloat(n.pos) ||
                                fabsf(n.pos) >= .02f || millis() - n.encAt >= 20)) {
        if (dt >= 500)
          release("relative position did not reset to zero");
        break;
      }
      if (const char *why = n.problem(false))
        return release(why);
      if (single)
        next(Prepare);
      else if (++inspected < 2)
        next(Inspect);
      else
        next(both ? Prepare : Support);
      break;
    }
    case Support: {
      int other = 1 - axis;
      if (const char *why = nodes[other].problem(false))
        return release(why);
      supportAxis = other;
      hold(other, HOLD_CURRENT);
      next(Clamp);
      break;
    }
    case Clamp:
      if (dt >= 10) {
        if (nodes[1 - axis].state != AXIS_CLOSED_LOOP)
          word(1 - axis, CMD_SET_AXIS_STATE, AXIS_CLOSED_LOOP);
        next(Settle);
        clamped = false;
      }
      break;
    case Settle:
      if (!clamped) {
        if (nodes[1 - axis].state == AXIS_CLOSED_LOOP) {
          clamped = true;
          since = millis();
        } else if (dt > 1000 || nodes[1 - axis].errors)
          release("could not hold other joint");
      } else if (const char *why = nodes[1 - axis].problem())
        return release(why);
      else if (dt >= 300) {
        held = 1 - axis;
        heldPos = nodes[held].pos;
        next(Prepare);
      }
      break;
    case Prepare:
      for (int i = 0; i < 2; i++)
        if (moving(i)) {
          if (nodes[i].state != AXIS_IDLE)
            return release("homing joint not idle");
          control(i, CONTROL_VELOCITY, INPUT_PASSTHROUGH);
          limits(i, HOME_CURRENT, 2 * speed);
          velocity(i, 0);
        }
      next(Arm);
      break;
    case Arm:
      if (dt >= 20) {
        engaging = axis;
        for (int i = 0; i < 2; i++)
          start[i] = nodes[i].pos;
        word(engaging, CMD_SET_AXIS_STATE, AXIS_CLOSED_LOOP);
        next(Engage);
      }
      break;
    case Engage:
      if (dt > 1000)
        return failedAxis("did not enter closed loop");
      if (nodes[engaging].state == AXIS_CLOSED_LOOP) {
        if (both && engaging == 0) {
          word(++engaging, CMD_SET_AXIS_STATE, AXIS_CLOSED_LOOP);
          next(Engage);
          break;
        }
        for (int i = 0; i < 2; i++)
          if (moving(i)) {
            velocity(i, speed);
            stall[i].reset();
            stall[i].window = both ? BOTH_STALL_MS : STALL_MS;
          }
        float travelMax = both ? fmaxf(joints[0].maxHomeTravel, joints[1].maxHomeTravel)
                               : joints[axis].maxHomeTravel;
        duration = uint32_t(1000 * (travelMax / speed)) + (both ? 4000 : 3000);
        next(Seek);
      }
      break;
    case Seek: {
      bool stopped = true;
      if (dt >= duration)
        return interrupt("timed out before reaching stop");
      for (int i = 0; i < 2; i++)
        if (moving(i)) {
          Node &n = nodes[i];
          float distance = n.pos - start[i];
          if (distance < -.1f) {
            if (single)
              return failedAxis("moving the wrong way");
            return badTravel(i, distance, "moving the wrong way", true);
          }
          if (distance > joints[i].maxHomeTravel) {
            if (single)
              return interrupt("no stop within expected travel");
            return badTravel(i, distance, "no stop within expected travel");
          }
          stopped &= stall[i].still;
        }
      if (!stopped)
        break;
      for (int i = 0; i < 2; i++)
        if (moving(i)) {
          float measured = nodes[i].pos - start[i];
          if (!single && fabsf(measured - SUPPORT_TRAVEL[i]) > SUPPORT_TOLERANCE)
            return badTravel(i, measured, "support travel rejected");
          joints[i].restPos = -measured;
        }
      for (int i = 0; i < 2; i++)
        if (moving(i)) {
          velocity(i, 0);
          scalar(i, CMD_SET_ABSOLUTE_POSITION, 0);
        }
      next(Zero);
      break;
    }
    case Zero: {
      bool reset = true;
      for (int i = 0; i < 2; i++)
        if (moving(i))
          reset &= zeroFence[i].accepts(nodes[i].encAt) && millis() - nodes[i].encAt < 20 &&
                   fabsf(nodes[i].pos) < .02f;
      if (!reset) {
        if (dt >= 500) {
          if (both)
            interrupt("position did not reset to zero");
          else
            failedAxis("position did not reset to zero");
        }
      } else if (both)
        model();
      else {
        trap(axis);
        next(Trap);
      }
      break;
    }
    case Trap:
      if (dt >= 20) {
        position(axis, HI);
        duration =
            uint32_t(1000 * (fabsf(HI - nodes[axis].pos) / TRAJ_VEL + TRAJ_VEL / TRAJ_ACC)) + 1500;
        next(Backoff);
      }
      break;
    case Backoff:
      if (dt >= duration) {
        if (fabsf(nodes[axis].pos - HI) >= .01f || fabsf(nodes[axis].vel) >= .1f)
          return failedAxis("back-off target not reached");
        held = -1;
        if (single) {
          endDiagnostic(axis, "joint homed");
        } else if (axis == 0) {
          idle(1);
          next(Swap);
        } else
          next(Verify);
      }
      break;
    case Swap:
      if (disarm[1].state == Disarm::Confirmed) {
        axis = 1;
        next(Support);
      } else if (dt >= 600)
        release("knee did not return to idle");
      break;
    case Verify:
      if (dt >= 1000)
        model();
      break;
    }
  }
  bool clamped = false;
} home;

// Original single-joint move test. Its first and return legs use the
// moveTo deadline and guard; an interruption holds the measured position.
struct MoveTest {
  int axis = 0, stage = 0;
  uint32_t since = 0, duration = 0;
  float origin = 0;
  void begin(int i) {
    mode = Move;
    axis = i;
    stage = 0;
    since = millis();
    trap(i);
  }
  void tick() {
    if (const char *why = check(axis, ABORT_VEL, true, stage >= 2))
      return release(why);
    uint32_t dt = millis() - since;
    Node &n = nodes[axis];
    if (stage == 0) {
      if (dt < 20)
        return;
      origin = n.pos;
      position(axis, origin);
      word(axis, CMD_SET_AXIS_STATE, AXIS_CLOSED_LOOP);
    } else if (stage == 1 && n.state != AXIS_CLOSED_LOOP) {
      if (dt > 1000)
        release("did not enter closed loop");
      return;
    } else {
      if (stage >= 2 && dt < duration)
        return;
      if (stage == 3) {
        endDiagnostic(axis, "move test complete");
        return;
      }
      float q = constrain(stage == 1 ? origin - .25f : origin, LO[axis], HI);
      position(axis, q);
      duration = uint32_t(1000 * (fabsf(q - n.pos) / TRAJ_VEL + TRAJ_VEL / TRAJ_ACC)) + 1500;
    }
    stage++;
    since = millis();
  }
} moveTest;
