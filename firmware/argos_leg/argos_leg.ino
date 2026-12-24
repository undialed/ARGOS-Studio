// Bench leg only. A release drops the leg. Read PROTOCOL.md before use.
#include <FlexCAN_T4.h>
#include "controller.h"

void setup() {
  Serial.begin(115200);
  solve(v(0, 0), standQ);
  can1.begin();
  can1.setBaudRate(1000000);
  can1.setMB(MB8, TX);
}

void loop() {
  service();
}
