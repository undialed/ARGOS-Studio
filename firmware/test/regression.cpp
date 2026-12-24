#include "sim.h"
using namespace std;
int main(int argc, char **argv) {
  assert(argc == 2);
  string c = argv[1];
  setup();
  stand();
  if (c == "usb") {
    char bulk[4096];
    Serial.rx = string(512, 'a') + string(60, 'b');
    Serial.inject = 520;
    int n = usb_serial_read(bulk, sizeof(bulk));
    assert(Serial.injected && n == 572 && !memchr(bulk, '!', n) && Serial.rx.empty());
    Serial = USB{};
    Serial.rx = "1 R\n" + string(568, 'b');
    Serial.inject = 520;
    loop();
    assert(Serial.injected && Serial.largestRead == 1 && !session && mode == Idle && !saw("OK 1"));
  } else if (c == "fair") {
    can1.latency = 7;
    drive[0].ignoreIdle = drive[1].ignoreIdle = true;
    send("!");
    for (int j = 0; j < 8; j++) {
      run(7, false);
      send("!");
    }
    assert(states(1, 1) && states(2, 1));
  } else if (c == "partial" || c == "interrupt" || c == "support") {
    stand(true);
    send("1 L");
    if (c == "support") {
      run(40);
      send("2 x");
      assert(drive[1].amps == 2);
    } else {
      run(500);
      assert(home.stage == Homing::Seek);
      drive[0].ignoreIdle = true;
      if (c == "partial")
        frame(0, 9, nodes[0].pos, 1.1f);
      else {
        nodes[0].errors = 1;
        send("2 x");
      }
      run(1501);
      assert(mode == Holding && drive[1].state == 8 && drive[1].amps == 2);
      assert(states(1, 1) > 2 && !states(2, 1) && saw("disarm_failed 1"));
      drive[0].ignoreIdle = false;
      run(50);
      assert(saw("confirmed 1") && mode == Holding);
    }
  } else if (c == "L" || c == "B" || c == "shortHip" || c == "shortKnee") {
    stand(true);
    if (c.size() == 1)
      for (auto &d : drive)
        d.stop = d.pos;
    else if (c == "shortHip")
      drive[0].stop = -.36f;
    else
      drive[1].stop = -.7f;
    send(c == "L" || c == "shortHip" ? "1 L" : "1 B");
    run(15000);
    assert(!homed() && saw("measured") && saw("expected"));
  } else if (c == "diagnostic") {
    stand(true);
    send("1 H");
    run(8000);
    send("2 K");
    run(8000);
    send("3 S");
    assert(joints[0].homed && joints[1].homed && !homed() && saw("ERR 3"));
  } else if (c == "straight") {
    // Homed and idle, but someone moved the leg by hand.
    auto place = [](float h, float k) {
      stand();
      mode = Idle;
      for (int i = 0; i < 2; i++) {
        drive[i].state = nodes[i].state = 1;
        nodes[i].pos = drive[i].pos = drive[i].target = i ? k : h;
      }
    };
    for (auto cmd : {"1 S", "1 V", "1 h", "1 k"}) {
      place(-1.4f, -.45f); // 143 degrees, inside both soft limits
      send(cmd);
      assert(saw("ERR 1 leg too straight") && mode == Idle && !states(1, 8) && !states(2, 8));
    }
    place(-1.4f, -.60f); // 137 degrees: fine to stand from, but the hip test would add 11
    send("1 h");
    assert(saw("ERR 1 leg too straight") && mode == Idle);
    send("2 S");
    run(3000);
    assert(saw("OK 2") && mode == Standing);
    // Every stroke stays above stand, so walking is unaffected.
    send("3 C");
    run(4500);
    assert(mode == Walk);
    float q[2];
    assert(!solve(v(0, -28), q) && solve(v(0, -32), q) == STRAIGHT);
    assert(!solve(v(0, -32), q, OPENING_MAX + 5));
    joints[0].restPos = -1.8f;
    joints[1].restPos = -.75f;
    send("4 x");
    run(3000);
    send("5 R");
    assert(saw("ERR 5 leg too straight") && mode == Standing);
  } else if (c == "excursion") {
    StallWatch w;
    for (int i = 1; i <= 501; i++) {
      nodes[0].encAt = i;
      nodes[0].pos = i == 200 ? .03f : 0;
      w.update(nodes[0], true);
    }
    assert(!w.still);
  } else if (c == "backoff" || c == "zero") {
    stand(true);
    send("1 H");
    for (int i = 0; i < 7000 && home.stage != Homing::Zero; i++) {
      if (c == "zero" && drive[0].pos == 0)
        can1.latency = 4;
      run(1);
    }
    assert(home.stage == Homing::Zero);
    if (c == "zero") {
      clockMs++;
      drive[0].feedback(0);
      loop();
      assert(home.stage == Homing::Zero);
    } else {
      drive[0].stuck = true;
      run(3000);
      assert(!joints[0].homed && !saw("done"));
    }
  } else if (c == "x" || c == "watchdog") {
    send("1 R");
    run(100);
    drive[0].state = nodes[0].state = 1;
    if (c == "x")
      send("2 x");
    else {
      heartbeat.last = millis() - 1001;
      loop();
    }
    run(100, false);
    assert(!states(1, 8) && mode == Idle);
  } else if (c == "earlyIdle") {
    can1.latency = 2;
    send("!");
    clockMs++;
    for (int i : {0, 1}) {
      drive[i].state = 1;
      drive[i].feedback(i);
    }
    run(5, false, 0);
    assert(releasing && !saw("confirmed"));
    run(40, false);
    assert(!releasing && saw("confirmed 1") && saw("confirmed 2"));
  } else if (c == "rest") {
    send("1 R");
    for (int i = 0; i < 6000 && travel.stage != Travel::Rest; i++)
      run(1);
    run(50);
    drive[1].ignoreIdle = true;
    drive[1].state = 8;
    run(800);
    assert(!saw("done resting") && releasing);
  } else if (c == "H" || c == "K" || c == "h" || c == "k") {
    stand(true);
    int i = c == "K" || c == "k";
    joints[i].homed = islower(c[0]);
    drive[i].ignoreIdle = true;
    send("1 " + c);
    run(9000);
    assert(!saw("done") && states(i + 1, 1) > 2);
    drive[i].ignoreIdle = false;
    run(50);
    assert(saw("confirmed") && saw("done"));
  } else if (c == "slowRollback") {
    send("1 BASELINE 24 .4 .8");
    send("2 GAIN 1 31 .5 .8");
    can1.latency = 7;
    drive[0].ignoreIdle = drive[1].ignoreIdle = true;
    send("!");
    run(56, false);
    assert(states(1, 1) && states(2, 1) && saw("revert") && drive[0].gain.pos == 24);
    assert(!validGains());
  } else if (c == "supportLost") {
    stand(true);
    send("1 L");
    run(500);
    drive[0].online = false;
    run(1000);
    assert(mode == Holding && drive[1].state == 8);
    drive[1].pos += .06f;
    drive[1].stuck = true;
    run(20);
    assert(mode == Idle);
  } else if (c == "lateSample") {
    send("1 BASELINE 20 .25 .5");
    can1.latency = 2;
    send("2 GAIN 1 31 .5 .8");
    run(3);
    clockMs++;
    for (int i = 0; i < 21; i++)
      frame(0, 9, standQ[0], i ? 0 : 1.4f);
    run(20);
    assert(saw("revert"));
  } else if (c == "expiredDiagnostic") {
    stand(true);
    send("1 H");
    drive[0].ignoreIdle = true;
    run(7500);
    drive[0].online = false;
    run(400);
    drive[0].online = true;
    drive[0].ignoreIdle = false;
    run(100);
    assert(!joints[0].homed && !saw("done"));
  } else if (c == "stepReplay") {
    send("1 STEP 1 .02");
    run(1201);
    assert(trial.replay);
    send("2 x");
    run(100);
    assert(!saw("END 1") && saw("EV 1 abort"));
  } else if (c == "watchCancel") {
    send("1 BASELINE 20 .25 .5");
    can1.latency = 3;
    send("2 GAIN 1 31 .5 .8");
    send("3 x");
    run(20);
    for (const auto &m : can1.tx)
      if ((m.id & 31) == CMD_VEL_GAINS) {
        float vel;
        memcpy(&vel, m.buf, 4);
        assert(vel != .5f);
      }
  } else if (c == "cancelAuto") {
    for (int i : {0, 1})
      drive[i].state = nodes[i].state = 1;
    mode = Idle;
    send("1 V");
    run(50);
    send("2 x");
    run(3000);
    assert(saw("ERR 1") && !saw("EV 1 done"));
  } else if (c == "baselineCancel") {
    can1.latency = 2;
    send("1 BASELINE 24 .4 .8");
    assert(!saw("EV 1 baseline"));
    send("2 HELLO");
    run(30);
    assert(!validGains() && saw("EV 1 abort") && !saw("EV 1 baseline"));
  } else if (c == "freshQuery") {
    send("1 BASELINE 24 .4 .8");
    nodes[0].hbAt = millis() - 301;
    send("2 GAINS");
    assert(saw("OK 2 GAINS 1 0 nan"));
  } else if (c == "watchGap") {
    send("1 BASELINE 24 .4 .8");
    send("2 GAIN 2 31 .5 .8");
    run(500);
    drive[0].measure = false;
    run(350);
    drive[0].measure = true;
    run(2500);
    assert(saw("revert") && !saw("kept") && drive[1].gain.pos == 24);
  } else if (c == "bootIdle") {
    stand(true);
    send("1 BASELINE 24 .4 .8");
    assert(saw("ERR 1"));
    send("2 B");
    run(6000);
    send("3 GAIN 1 31 .5 .8");
    assert(saw("ERR 3 gains unknown"));
  } else if (c == "rehome") {
    send("1 BASELINE 20 .25 .5");
    send("2 GAIN 1 31 .5 .8");
    run(3100);
    drive[0].online = false;
    run(400);
    drive[0].online = true;
    for (int i : {0, 1})
      drive[i].pos = joints[i].restPos;
    run(100);
    send("3 B");
    run(6000);
    assert(mode == Standing && homed());
    send("4 GAIN 1 50 .5 .6");
    assert(saw("ERR 4 gains unknown"));
  } else if (c == "reactivation") {
    send("1 R");
    run(100);
    send("2 x");
    drive[0].state = 1;
    run(100);
    assert(!states(1, 8) && mode == Idle);
  } else if (c == "overrunStale") {
    frame(0, 9, standQ[0], 0);
    can1.rx.back().flags.overrun = true;
    run(20);
    assert(overruns == 1 && saw("standing 1 1 0 0 0 1 "));
    drive[0].online = false;
    run(301);
    assert(mode == Idle);
  } else if (c == "currentLatch") {
    send("1 BASELINE 20 .25 .5");
    send("2 GAIN 1 31 .5 .8");
    for (int j = 0; j < 21; j++)
      frame(1, 20, 0, j ? 0 : 29);
    run(20);
    assert(saw("revert current deviation") && drive[0].gain.pos == 20);
  } else if (c == "oldest") {
    can1.blocked = true;
    busOut.firstIdle = 1;
    idle(0);
    clockMs++;
    send("!");
    can1.blocked = false;
    loop();
    assert(states(1, 1) && !states(2, 1));
  } else if (c == "travelMax") {
    stand(true);
    drive[0].stop = 2;
    send("1 B");
    run(5500);
    assert(!homed() && saw("no stop") && saw("measured") && saw("expected"));
  } else if (c == "lostIdle") {
    send("1 R");
    for (int i = 0; i < 6000 && travel.stage != Travel::Rest; i++)
      run(1);
    run(600);
    drive[1].state = 8;
    run(300);
    assert(!saw("done resting"));
    run(600);
    assert(saw("done resting"));
  } else if (c == "unknown") {
    send("1 GAIN 1 25 .3 .6");
    assert(mode == Standing && saw("ERR 1"));
  } else if (c == "session" || c == "hello" || c == "staged") {
    if (c == "session") {
      send("1 C");
      run(2300);
    }
    if (c == "staged")
      send("1 BEGIN 3 1000 0");
    send("2 HELLO");
    if (c == "session") {
      send("3 HB");
      run(2700);
      assert(mode == Standing);
    }
    if (c == "hello") {
      run(1200, false);
      send("3 HELLO");
      run(2000, false);
      assert(!session);
    }
    if (c == "staged")
      assert(!upload.open && !heartbeat.seen);
  } else if (c == "overflow" || c == "cancelStep") {
    send("1 STEP 1 .02");
    if (c == "overflow") {
      for (int i = 0; i < 2049; i++)
        frame(0, 9, standQ[0], 0);
      run(100);
    } else
      send("2 x");
    assert(mode == Standing && saw("EV 1 abort") && !saw("done") && !saw("END"));
  } else if (c == "overrun") {
    frame(0, 9, standQ[0], 0);
    can1.rx.back().flags.overrun = true;
    loop();
    assert(mode == Standing);
  } else if (c == "dbc") {
    idle(0);
    scalar(0, 17, 1);
    scalar(0, 25, 0);
    scalar(0, 26, 20);
    uint8_t clear = 0;
    busOut.push(0, CMD_CLEAR_ERRORS, &clear, 1);
    run(3);
    for (auto &m : can1.tx) {
      if ((m.id & 31) == CMD_CLEAR_ERRORS) {
        assert(m.len == 1);
        continue;
      }
      assert(m.len == 8);
      for (int i = 4; i < 8; i++)
        assert(!m.buf[i]);
    }
  } else if (c == "order") {
    for (int i : {0, 1})
      drive[i].state = nodes[i].state = 1;
    mode = Idle;
    send("1 V 10 1 1");
    run(5000);
    assert(saw("EV 1 done") && Serial.tx.find("OK 1") < Serial.tx.find("EV 1 done"));
  } else {
    send("1 BASELINE 20 .25 .5");
    if (c == "baseline") {
      assert(saw("EV 1 baseline"));
      send("2 BASELINE 24 .4 .8");
      assert(drive[0].gain.pos == 24 && drive[1].gain.pos == 24);
    } else {
      send("2 GAIN 1 31 .5 .8");
      assert(mode == Watch);
      if (c == "latch") {
        for (int i = 0; i < 21; i++)
          frame(0, 9, standQ[0], i ? 0 : 1.4f);
        run(2);
        assert(mode == Standing && saw("revert"));
      } else if (c == "coverage") {
        for (int i : {0, 1})
          for (int j = 0; j < 20; j++)
            frame(i, 20, 0, 0);
        for (auto &d : drive)
          d.measure = false;
        for (int i = 0; i < 300; i++) {
          for (auto &n : nodes)
            n.iqAt = millis();
          run(10);
        }
        assert(saw("revert") && !saw("kept"));
      } else if (c == "rollback") {
        can1.latency = 3;
        send("!");
        assert(!saw("revert"));
        run(40, false);
        assert(saw("revert") && drive[0].gain.pos == 20);
      } else if (c == "hbRollback") {
        run(1010, false);
        assert(drive[0].gain.pos == 20 && saw("revert"));
      } else if (c == "outage" || c == "reboot" || c == "uncertain") {
        run(3100);
        assert(saw("kept"));
        if (c == "outage")
          nodes[0].encAt = millis() - 310;
        if (c == "reboot")
          frame(0, 9, NAN, 0);
        if (c == "uncertain") {
          can1.blocked = true;
          send("3 GAIN 1 50 .5 .6");
          run(20);
        }
        loop();
        can1.blocked = false;
        run(40);
        send("4 GAINS");
        assert(saw("OK 4 GAINS 1 0 nan"));
      } else
        assert(false);
    }
  }
}
