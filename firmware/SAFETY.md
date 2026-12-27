# Before the first powered test

**Bench only. Release drops the leg.** Host tests and a Teensy compile cannot establish Stop latency or prove any physical response. A trained supervisor should check off each item on an isolated, restrained rig before allowing loaded motion. Stop if any answer is missing.

- [ ] With power isolated, secure the leg on its support, clear hands and cables, and arrange independent power isolation. Check the knee's open side, which has no mechanical stop. Do not rely on USB or software for emergency isolation.
- [ ] Record the exact firmware build of **each** S1. The [ODrive release notes](https://docs.odriverobotics.com/v/latest/CHANGE-LOG.html) describe silent CAN losses during bursts or competing traffic in 0.6.12, fixed in 0.6.12-1. Resolve an affected or unknown build before motion. Verify front-left IDs 1 and 2, 1 Mbit/s, termination, input scales, absolute position setup, drive limits and actual live and saved gains.
- [ ] Record each drive watchdog's enable setting, timeout, feed sources and actual response to missing commands. Check with independent restraint. A watchdog can drop a holding leg. The host's 1 s heartbeat cannot protect against a Teensy hang or broken CAN.
- [ ] With actuation prevented, measure heartbeat, encoder and measured Iq intervals on both nodes. Check voltage and Iq RTR replies, 50 Hz USB telemetry, 300 ms freshness, and zero feedback under 20 ms old. Look for lost frames, rising overrun counts and stale data during simultaneous CAN bursts. Check mailbox completion and drive response with a CAN analyser.
- [ ] Measure **worst-case Stop** from host action and separately from byte arrival to each completed IDLE frame and actual torque removal. Check the 20 ms goal on both axes in every stage, including queued enables, zeroing, gain writes, settling, repeated Stop, full USB input/output and CAN contention. Verify pending, failed and confirmed indications against the analyser. An idle heartbeat may arrive later. Do not proceed on a missed deadline.
- [ ] With power off, straighten the leg by hand and find where the crank, rod and knee pins line up. The model puts this dead point at 299 mm from the hip axis to the middle of the foot. If the real leg reaches it below about 292 mm, lower the 133° limit before powering.
- [ ] Set the support so the resting leg is at most 280 mm long, hip axis to the middle of the foot. On 2026-12-03 it had sunk to 287 mm, 3° short of the dead point. Homing now refuses that.
- [ ] Under restraint, verify the bench rest pose, homing direction, actual travel, support drift and back-off before loading. Check lower, loss of heartbeat, individual disarm retries, faults and rollback against independent measurements. A plausible stall can still be a collision. Never run knee-first whole-leg homing.

## Stop audit

Arduino loop calls service. Every pass starts with Input::pump. The Teensy 4 core re-enables the USB interrupt when requeuing a consumed packet. Each nonwaiting usb_serial_read therefore requests exactly **one byte**. At most 4096 calls cover the 8 × 512 byte receive capacity per pass. The entire batch is scanned for ! before parsing or overflow handling. Emergency input clears buffered input, output and unsent ordinary CAN work. It cannot recall a frame already submitted to MB8.

Disarm requests live outside the normal queue. A successful submission rotates priority to the other node. Congestion and repeated Stop preserve outstanding requests. The two restore frames, if needed, can follow both first IDLE attempts even on a slow bus. A fault after more than 5 ms of blocking invalidates gain knowledge and requests release. A wedged mailbox or disconnected bus can prevent any delivery. An inactive mailbox is only a transmission boundary. The sketch drains buffered RX, then requires a later heartbeat per IDLE or encoder reading per zero. Unconfirmed IDLEs retry at 10 ms intervals as capacity permits. At 600 ms the state becomes failed and retries continue. Lower requires both confirmations to remain fresh through 800 ms of settling.

Every timed stage returns to service. No delay, blocking serial read, wait for USB connection, blocking flush or loop waiting for motion is used. Setup, reset and a hardware hang are outside this scheduler. The following bounds cover the sketch's inner loops.

| Code | Work between input checks |
|---|---|
| controller.h Input | Scan and copy at most 4096 bytes, parse at most 256 buffered bytes or one ordinary line. |
| protocol.h and Upload | Numeric and token scans within 255 bytes and 24 fields, four CRC fragments per pair, eight bit iterations per byte. |
| controller.h pollCan, io.h StallWatch, protocol.h Window | At most 16 reads. Per new homing sample scan at most 512 millisecond bins with both extrema. Per watch sample evaluate at most 20 values. RX drain checks two fences per node. |
| controller.h gain writes, disarm, checks, telemetry, command gates and advance | Two nodes, at most three tracking targets and two watch streams each. One mailbox submission, one trace record and one USB output attempt per pass. |
| homing.h Travel, Homing and MoveTest | Two nodes per check or transition. Enable, clear, settle, hold, seek, zero, trap, back-off, swap, verify, test travel and rest use timestamps. |
| leg_model.h and path.h | Two geometric branches per loop, two motors, up to eight validation samples per pass. |
| stream.h | Up to 24 arguments, 20 half strokes, 19 pauses, two nodes, three targets each. At most eight preflight points per pass. The 100 Hz command tick, fades and settling never gate input. |

USB output has 64 lines. Telemetry and trace scheduling pause at eight queued lines. The sole writer requires availableForWrite ≥4096 before writing at most 383 bytes and calling send_now. In Teensy core 1.62.0 the count excludes the current transfer and counts other free 2048-byte transfers. This assumes ordered completion and a single writer. Re-audit any core or transport change. Congestion can delay replies or lose telemetry. Queue overflow ends the session and requests a graceful stop.

## Bench constants and CAN

- Hip −2.58..−0.05 and knee −2.40..−0.05 motor turns. Measured excursion margin 0.08, tracking tolerance 0.12 against three targets. Normal 8 A and 2 turns/s, trap 1 turn/s and 2 turns/s², normal speed abort 1.5 turns/s. Streamed 18 A and 15 turns/s, abort at max(1.5, 1.4 × peak), refuse above 90% of the velocity limit.
- Support 2 A with 0.05 turn drift limit. Seek 6 A, maximum travel 2.80 hip and 2.75 knee, wrong-way abort below −0.1 turns. L seeks at 0.4 turns/s with 1.0 abort, stall <0.01 turn excursion over 500 ms after 1000 ms arming. B seeks at 0.8 with 2.0 abort, 300 ms window after 500 ms arming. The 2026-12-03 rest measurements were −1.5101 and −1.0440 turns. Whole-leg travel must be within 0.30 of 1.51 and 1.04 respectively. Never clamp an invalid measurement. Known collisions stopped about 0.36 and 0.7 turns short.
- Standard 11-bit [CANSimple](https://docs.odriverobotics.com/v/latest/manual/can-protocol.html#messages) IDs use node shifted left five bits OR command. The supplied 0.6.11 and 0.6.12 DBCs agree on the lengths used. Multi-byte fields are little-endian. All outgoing frames use DLC 8 with unused bytes zero, except Clear_Errors (DLC 1). Iq and bus requests use RTR. No save or reboot is sent.

| Hex command | Payload used |
|---|---|
| 01 / 09 | u32 error bits and state byte 4 / f32 position and velocity |
| 07 / 0B | u32 state / u32 control and input mode |
| 0C / 0D | f32 position, i16 velocity feedforward ×1000, zero torque / f32 velocity and zero torque |
| 0F / 11 / 12 | f32 speed and current limits / trap speed / acceleration and deceleration |
| 14 / 17 | f32 Iq setpoint and measured Iq / voltage and bus current |
| 18 / 19 | u8 identify zero / f32 absolute position |
| 1A / 1B | f32 position gain / velocity and integrator gains |

See [PROTOCOL.md](PROTOCOL.md) for command gates, disarm supervision, interruption and tuning semantics. The fake drives react to completed CAN frames but do not model dynamics, mechanical loads, USB scheduling or real arbitration.
