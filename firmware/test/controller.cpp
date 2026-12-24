#include "sim.h"
void path(bool update = false) {
  send(update ? "10 BEGIN 3 1000 1964383324" : "10 BEGIN 3 1000 3416088654");
  send("11 P 0 0 0");
  send(update ? "12 P 1 -10 10" : "12 P 1 10 10");
  send("13 P 2 0 0");
  send("14 COMMIT");
  run(30);
  assert(upload.ready);
  send(update ? "15 UPDATE" : "15 START");
  assert(mode == Walk);
}
int main() {
  setup();
  Serial.room = 0;
  for (Mode m : {Idle, Home, Stand, Lower, Walk, Stroke, Test, Watch, Holding, Standing, Move}) {
    stand();
    mode = m;
    Serial.rx = std::string(4095, 'a') + "!";
    loop();
    assert(mode == Idle && !session);
    for (int i = 0; i < 10; i++)
      loop();
    assert(can1.idled[1] && can1.idled[2]);
    can1.idled[1] = can1.idled[2] = false;
  }
  assert(Serial.tx.empty());
  std::cout << "Stop with full USB TX and 4096 bytes pending passed\n";

  Serial.room = 6144;
  out.count = 0;
  stand();
  send("1 BEGIN 3 1000 0");
  send("2 P 0 0 0");
  send("3 P 1 NaN 1");
  send("4 COMMIT");
  assert(!upload.ready && upload.received == 1);
  send("5 P 1 1 1");
  send("6 P 2 0 0");
  send("7 COMMIT");
  assert(!upload.ready && Serial.tx.find("ERR 7 path checksum mismatch") != std::string::npos);
  path();
  run(2350);
  path(true);
  assert(stream.blending);
  send("16 BEGIN 3 1000 0");
  assert(!upload.open);
  for (int i = 0; i < 2100; i++) {
    float q = nodes[0].cmd;
    run(1);
    assert(mode == Walk && fabsf(q - nodes[0].cmd) < .01f);
  }
  run(3700, false);
  assert(mode == Standing && !session);
  std::cout << "Upload, live replacement, blend lock and watchdog passed\n";

  stand();
  send("99 BASELINE 20 .25 .5");
  send("1 GAIN 2 30 .5 .8");
  assert(mode == Watch);
  for (int i = 0; i < 20; i++) {
    frame(0, 0x14, 0, i % 2 ? 7 : -7);
    run(1);
  }
  assert(mode == Standing && nodes[1].gain.pos == 20);
  send("2 GAIN 1 25 .3 .6");
  assert(mode == Watch);
  for (int i = 0; i < 300; i++) {
    for (int j = 0; j < 2; j++) {
      frame(j, 9, standQ[j], 0);
      frame(j, 0x14, 0, 0);
    }
    run(10);
  }
  assert(mode == Standing && nodes[0].gain.pos == 25);
  send("3 STEP 1 .026");
  assert(mode == Standing);
  send("4 STEP 1 .02");
  assert(mode == Test);
  run(1200);
  run(30);
  assert(mode == Standing && trial.used == 120 && !trial.replay);
  assert(Serial.tx.find("END 4 120") != std::string::npos);
  std::cout << "Both-axis gain watch, rollback, keep and raw step data passed\n";

  stand();
  Serial.tx.clear();
  send("1 C");
  run(100);
  assert(mode == Walk);
  int frames = 0;
  for (size_t k = 0; (k = Serial.tx.find("T ", k)) != std::string::npos; k += 2)
    frames++;
  assert(frames >= 5);
  std::cout << "At least 50 Hz telemetry during simulated walking passed\n";
  nodes[1].pos += .2f;
  loop();
  assert(mode == Idle);
  stand();
  send("2 V");
  run(200);
  assert(mode == Stroke);
  nodes[0].vel = 16;
  loop();
  assert(mode == Idle);
  stand();
  nodes[1].encAt = millis() - 301;
  loop();
  assert(mode == Idle && !homed());
  stand();
  send("3 R");
  run(100);
  send("4 x");
  run(4000);
  assert(mode == Standing);
  stand();
  send("5 W 40 100 1");
  run(1600);
  assert(mode == Standing);
  send("6 Q 40 100 2 1");
  run(3000);
  assert(mode == Standing);
  send("7 G");
  run(300);
  assert(mode == Stroke);
  send("8 x");
  run(2700);
  assert(mode == Standing);
  std::cout << "Tracking, overspeed, stale feedback, strokes and lower cancellation passed\n";

  for (auto cmd : {"5 L", "5 B"}) {
    stand(true);
    send(cmd);
    run(20000);
    if (mode != Standing)
      std::cerr << cmd << " stage " << home.stage << " "
                << Serial.tx.substr(Serial.tx.rfind("EV ")).substr(0, 150) << "\n";
    assert(mode == Standing && homed());
  }
  stand();
  mode = Home;
  home.axis = 0;
  home.both = true;
  home.held = -1;
  home.next(Homing::Seek);
  home.duration = 5000;
  for (int i = 0; i < 2; i++)
    home.start[i] = nodes[i].pos;
  heartbeat.last = millis() - 1001;
  loop();
  assert(mode == Holding && !homed());
  assert(!can1.idled[1] && !can1.idled[2]);
  std::cout << "Simulated L and B, lost heartbeat while homing passed\n";
  stand();
  for (int i = 0; i < 8; i++) {
    Serial.rx = "!";
    loop();
  }
  assert(can1.idled[1] && can1.idled[2]);
  std::cout << "Repeated Stop cannot starve second axis\n";
  stand(true);
  send("10 H");
  assert(mode == Home);
  run(9000);
  assert(mode == Idle && joints[0].homed);
  send("11 h");
  assert(mode == Move);
  run(30);
  run(200);
  assert(nodes[0].cmd < -.2f);
  Serial.rx = "!";
  loop();
  run(3, false);
  assert(mode == Idle && can1.idled[1] && can1.idled[2]);
  stand();
  mailbox = -1;
  word(0, CMD_SET_AXIS_STATE, 8);
  Serial.rx = "!";
  loop();
  assert(!busOut.size && disarm[0].waiting() && disarm[1].waiting());
  mailbox = FLEXCAN_MB_CODE_TX_INACTIVE;
  run(2, false);
  assert(can1.idled[1] && can1.idled[2]);
  stand();
  Serial.rx = std::string(4096, '#');
  loop();
  Serial.rx = std::string(512, 'a');
  loop();
  assert(!session && !input.count);
  stand();
  send("99 BASELINE 20 .25 .5");
  Serial.rx = "1 GAIN 1 30 .5 .5\n";
  loop();
  Serial.rx = "!!!";
  loop();
  run(2, false);
  assert(nodes[0].gain.pos == 20 && mode == Idle);
  std::cout << "Single-axis home, move, busy CAN, RX overflow and watch interruption passed\n";
}
