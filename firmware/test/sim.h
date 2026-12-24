// Compile the actual sketch against a fake clock, USB and CAN. No real ports.
#include "argos_leg.ino"
#include <cassert>
#include <iostream>
#include <fstream>
void frame(int i, int cmd, float a, float b) {
  CAN_message_t m;
  m.id = ((i + 1) << 5) | cmd;
  memcpy(m.buf, &a, 4);
  memcpy(m.buf + 4, &b, 4);
  can1.rx.push_back(m);
}
struct Drive {
  int state = 8, control = 3;
  float pos = 0, target = 0, speed = 0, stop = 0, amps = 8;
  Gain gain;
  bool ignoreIdle = false, stuck = false, online = true, measure = true;
  void apply(int i, const CAN_message_t &m) {
    if (!online)
      return;
    float a, b;
    memcpy(&a, m.buf, 4);
    memcpy(&b, m.buf + 4, 4);
    switch (m.id & 31) {
    case CMD_SET_AXIS_STATE:
      if (!(ignoreIdle && m.buf[0] == 1))
        state = m.buf[0];
      break;
    case CMD_SET_CONTROLLER_MODE:
      control = m.buf[0];
      break;
    case CMD_SET_LIMITS:
      amps = b;
      break;
    case CMD_SET_INPUT_POS:
      target = a;
      break;
    case CMD_SET_INPUT_VEL:
      speed = a;
      break;
    case CMD_SET_ABSOLUTE_POSITION:
      stop += a - pos;
      pos = a;
      break;
    case CMD_POS_GAIN:
      gain.pos = a;
      break;
    case CMD_VEL_GAINS:
      gain.vel = a;
      gain.integ = b;
      break;
    case CMD_IQ:
      if (measure)
        frame(i, CMD_IQ, 0, 0);
      break;
    case CMD_BUS:
      frame(i, CMD_BUS, 24, 0);
      break;
    }
  }
  void tick() {
    if (!online || state != 8 || stuck)
      return;
    if (control == 2)
      pos = min(stop, pos + speed * .001f);
    else
      pos = target;
  }
  void feedback(int i) {
    if (!online)
      return;
    frame(i, CMD_HEARTBEAT, 0, 0);
    can1.rx.back().buf[4] = state;
    frame(i, CMD_ENCODER_ESTIMATES, pos, 0);
  }
} drive[2];

void run(int ms, bool link = true, int interval = 10) {
  for (int i = 0; i < ms; i++) {
    clockMs++;
    if (link && session && heartbeat.seen && clockMs % 200 == 0)
      heartbeat.beat(millis());
    can1.status();
    for (int j = 0; j < 2; j++) {
      drive[j].tick();
      if (interval && clockMs % interval == 0)
        drive[j].feedback(j);
    }
    for (int j = 0; j < 5; j++)
      loop();
  }
}
void send(const std::string &line) {
  Serial.rx = line + (line == "!" ? "" : "\n");
  for (int j = 0; j < 20; j++)
    loop();
}
void stand(bool cold = false) {
  clockMs += 10;
  mode = cold ? Idle : Standing;
  releasing = false;
  disarm[0] = disarm[1] = Disarm{};
  zeroFence[0] = zeroFence[1] = FeedbackFence{};
  wholeLeg = !cold;
  gainWrite = GainWrite{};
  gainsKnown = false;
  diagnosticDone = nullptr;
  trial = Trial{};
  session = true;
  heartbeat.beat(millis());
  cancelPending();
  busOut = CanOut{};
  can1 = decltype(can1){};
  can1.receive = [](const CAN_message_t &m) {
    int i = (m.id >> 5) - 1;
    drive[i].apply(i, m);
  };
  for (int i = 0; i < 2; i++) {
    nodes[i] = Node{};
    drive[i] = Drive{};
    joints[i].restPos = i ? -1.044f : -1.5101f;
    drive[i].state = cold ? 1 : 8;
    drive[i].target = drive[i].pos = cold ? joints[i].restPos : standQ[i];
    if (!cold)
      nodes[i].cmd = standQ[i];
    joints[i].homed = !cold;
    drive[i].feedback(i);
    frame(i, CMD_IQ, 0, 0);
  }
  pollCan();
  Serial.tx.clear();
}
bool saw(const std::string &s) { return Serial.tx.find(s) != std::string::npos; }
int states(int id, int state) {
  int count = 0;
  for (auto &m : can1.tx)
    count += int(m.id >> 5) == id && (m.id & 31) == 7 && m.buf[0] == state;
  return count;
}
