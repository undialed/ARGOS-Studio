# argos_robot: whole-robot balance

Runs the balance controller tuned in Studio's Sim, on a Teensy 4.1 at 500 Hz. **Watch only for now.** It reads the
BNO085 and the front-left drives and prints what balance would do. The CAN port is listen-only and nothing writes to
it, so it cannot move a motor. It has never been uploaded.

`balance.h` is the controller, `robot.h` turns sensors into its inputs and its answers into ODrive messages, `imu.h`
reads the BNO085, `argos_robot.ino` is the loop. `argos_leg` stays the firmware for the one-leg bench.

## What the test shows, in simulation only
`bash ../test/run.sh` checks that this code commands the same as Sim, then lets it drive the MuJoCo robot through
IMU reports, encoder readings and ODrive messages, with the IMU 10 ms late, joints 3 ms late, and noise. It stands,
trots and walks, and takes pushes, slopes, 20 % wrong weight and a 20 ms IMU delay.
- Damping is limited by IMU delay. 0.07 is clean up to 20 ms; 0.2 shakes at 10 ms.
- If the IMU goes silent for 50 ms it stops walking and stands. If a joint goes silent for 300 ms, or the body leans
  past 45 degrees, it asks for release.
- Tipping is noticed from the IMU's rotation alone, so a dead gyro does not hide it.
- Near 300 mm of leg length the pushrod linkage has a dead point where no torque can hold the leg up, inside the
  soft limits. Balance treats it as out of reach.
- There are no foot sensors. Body speed comes from the legs that should be on the ground, so slipping reads as speed.

## Try it with only the IMU connected (no motor power)
Wire the BNO085 as in Studio's Wiring (SDA 18, SCL 19, INT 2, RST 3), upload, open the serial monitor.
1. `imu ok`, and `restarts` and `errors` stay at 0.
2. Lift the robot's left side: roll goes up. Lift the rear: pitch goes up. Turn it left (counter-clockwise from
   above): turned goes down. If any is wrong, fix `Mount` in `robot.h`; it assumes chip X forward, Y left, Z up.
3. The high side's legs show positive millimetres (shorter), the low side negative.
4. `slowest` (the longest trip round the loop, bus waits included) stays under 2000 us and `late` stops rising.

Commands: `stand`, `trot`, `walk`, `reset`, `tune on support level damping step height` (Sim's numbers, weight
support 100 % = 1). Trot and walk are refused until every joint is measured.

## Before it can drive the robot
1. For each of the other ten joints: CAN node, motor direction, zero and limits, measured as in
   `bringup/JOINT_LIMITS.md`. Abduction has never been powered. Fill in `axis` in the sketch.
2. Homing, enable, stop, release and drive-fault handling for twelve drives, as `argos_leg` has for two.
3. CAN2 and CAN3 for the front-right and rear-left legs, and an MCP2518FD driver for rear-right.
4. IMU reading that cannot hold up the loop. On a stuck I2C bus the Wire library waits up to 50 ms.
5. Encoder messages every 2 ms from every S1, and the real IMU delay.
6. The weighed mass and measured hip spacing in `robot/argos.yaml` and `Frame` (the test checks they match).
7. `../SAFETY.md`, with the robot hanging from a stand for the first run.
