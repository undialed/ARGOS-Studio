# ARGOS bench USB protocol v2

**Release drops the leg.** Require physical support, a clear mechanism and independent power isolation. Show Stop, stale data, errors and failed disarms even when disconnected. Only the front-left hip (1) and knee (2) are commissioned. The knee lacks an open-side mechanical stop. See [SAFETY.md](SAFETY.md) before power-on.

## Wire format and session

Use USB CDC, nominal 115200. All ordinary input is case-sensitive printable ASCII terminated by LF or CRLF, at most 255 bytes before the terminator. Separate tokens with one or more spaces. Empty lines are ignored. Commands take up to 24 arguments. Integers are unsigned decimal uint32. Request floats allow an optional sign, one optional decimal point and 1–12 digits total, no exponent. Replies may use exponents and lowercase nan. Device lines end in LF and are at most 383 bytes including LF.

```text
seq verb [args...]
OK seq [payload...]
ERR seq plain text reason
EV actionSeq kind detail
```

Use distinct nonzero sequences across reconnects. There is no deduplication or replay protection. Sequence 0 covers unidentifiable input, emergency acknowledgement, link events and actions with no assigned sequence. An OK accepts the command. See completion rules below. Read continuously and route replies by sequence. Telemetry, events and step data interleave with replies. Send one command at a time, allowing HB, x, i and ! during validation. Never retry motion automatically. On missing replies or transport loss discard partial results, reconnect and inspect fresh telemetry.

- Start with `1 HELLO`. Expect `OK 1 HELLO 2 2 1 2` (version, joint count, then that many IDs). Reject unsupported versions. Every HELLO replaces the session, discards staged and ready paths, cancels pending validation and step replay, and requests the graceful stop described below. It preserves established references and gain estimates unless an interruption makes them uncertain. Prior action events can still arrive. Never auto-resume.
- Send `2 HB` immediately and a numbered HB every 200 ms. Only HB refreshes the lease. More than 1000 ms after HELLO without a first HB, or after the last HB, expires the session, requests graceful stop and emits `EV 0 link heartbeat lost`. Reconnect with HELLO and a fresh HB.
- **Send raw byte `!` immediately, without a sequence or newline, even mid-line.** Cancel host writes. The sketch discards the scanned batch, buffered input and unsent replies, resets the session and requests both drives IDLE. It queues `OK 0`. Already submitted frames may finish. Numbered `i` requests the same release through the line parser, preserving the session. Both interrupt motion and discard transfers. Verify both disarms independently below. An acknowledgement alone cannot prove torque removal.
- Numbered `x` requests graceful stop without expiring the session. Walk and strokes fade toward stand. Stand travel continues, including a cancelled bench cycle's initial stand. Lower reverses only if both axes are already healthy and engaged, otherwise both release. Once rest release starts it continues. Incomplete homing and diagnostic moves hold healthy engaged joints locally where possible, disarming others. Interrupted homing loses its reference. Stand and healthy holds persist. A step aborts at stand, a gain watch rolls back, and an interrupted baseline becomes unknown. Fault aborts retain priority. No stop command automatically re-engages a released axis.
- Bad lines yield ERR through the next LF. Input or output queue overflow discards traffic, expires the session and requests graceful stop with ERR 0. Expect missing replies during congestion, emergency or reset. A disconnected host cannot send Stop.

## Telemetry

```text
T ms mode homed standing actionSeq steadyWalk gainsValid overruns [id state errors cmd pos vel iq busV heartbeatFresh encoderFresh disarm]...
```

Brackets indicate one group per HELLO node in order, without literal brackets. Nominal period 20 ms with a draining host, including outside sessions. Time and cumulative CAN RX overrun count are unsigned 32-bit values since boot and wrap. One flagged receive increments the count. A flag alone does not release the leg. All booleans are 0 or 1.

- Modes are idle, home, stand (travelling), lower, standing, walk, stroke, watch, test, move and holding (interrupted hold). Mode idle can still have outstanding IDLEs. Standing is true in standing and watch, independent of settling. Homed means a whole-leg reference established by L or B. Never infer it from two diagnostic flags.
- actionSeq identifies the current or last action, including auto-stand during validation. Queries, Stop, HELLO and HB do not take ownership. steadyWalk is 1 only during walk outside startup, blend, stopping and settling. It permits staging an update subject to the common gates. UPDATE additionally requires a successful COMMIT. gainsValid applies to both nodes.
- State and error bitmask are decimal last heartbeat values. State 1 means idle and 8 means closed loop. Require heartbeatFresh to interpret them. cmd is the last requested position target in motor turns, including a trap's final target. pos is raw position in turns, vel turns/s, iq measured A, busV volts. nan means missing, stale or inapplicable, including cmd during velocity control or disarm. Ignore all nonfinite values. CAN samples expire after 300 ms. Fresh flags report message age and presence, independent of numeric validity. Mark the link stale separately if telemetry stops.
- disarm is `none` (no monitored request), `pending`, `failed` (600 ms unconfirmed, **show a persistent fault**) or `confirmed`. Each request needs a state-1 heartbeat after its own IDLE mailbox completion and receive drain. A fresh confirmation emits `EV actionSeq confirmed id`. Timeout emits `EV actionSeq disarm_failed id IDLE unconfirmed, still retrying`. Retries continue, normally at 10 ms intervals. Stale or non-idle heartbeat after confirmation reopens disarm until intentional enable. A single confirmation can be an intermediate homing swap or diagnostic release. For a full release require both groups confirmed, heartbeatFresh and state 1. Never rely on an old event or a mode alone.

## Command gates and completion

HELLO, !, i and x are always available. HB and queries require HELLO. All other commands require a live HB, no outstanding disarm, no step replay, no pending gain write and no pending path or stroke validation. A healthy joint has fresh heartbeat and encoder, zero errors, finite position and speed, and when engaged, state 8. Normal checks also require speed ≤1.5 turns/s in magnitude and measured position within the soft limits plus 0.08 turns. Soft limits are hip −2.58..−0.05 and knee −2.40..−0.05 turns. The crank may open at most 140° past the thigh (about 290 mm of leg length). At 145.2° the linkage is at its dead point and no torque holds the leg. Paths, strokes, S, R, h, k and the stand after homing are refused past 140° with `leg too straight, near its dead point`. Apply these gates on the host and handle firmware refusals verbatim.

| Verb | Preconditions and result |
|---|---|
| s or ? | Returns `OK seq STATUS mode homed hipReferenced kneeReferenced`. |
| f | Whole-leg reference, both healthy, valid FK. Returns `OK seq FOOT x y` in absolute leg-frame mm. |
| GAINS | Returns estimates with validity bits as specified below, even when unknown. |
| L / B | Idle on the bench support, both state 1 with fresh heartbeat and encoder. L homes hip then knee with a 2 A support hold. B is experimental simultaneous homing. Both automatically travel to stand. |
| H / K | Same admission as L. Diagnostic home of hip / knee only, back off and disarm. Clears whole-leg status even if the other joint was referenced. M is disabled. |
| h / k | Idle, selected joint referenced, healthy, state 1 and normal checks. Move −0.25 turns clamped to limits, return and disarm that joint. |
| S | Whole-leg homed, idle or standing, both healthy with normal checks. Travel to stand and hold. |
| R | Whole-leg homed and standing, both engaged and healthy. Lower to recorded rest, disarm both, wait for 800 ms of continuously confirmed idle. |
| BEGIN n ms crc | Whole-leg homed and standing or steadyWalk. Discard previous staging and open a new transfer. |
| P index x y | Same mode gate, open transfer and next index, zero-based. A refused point does not advance the index. |
| COMMIT | Same mode gate. All points required. Incomplete stays open. A complete transfer closes for CRC and sliced validation. Only OK means ready. Restart with BEGIN after CRC or validation failure. |
| START / UPDATE | Whole-leg homed with ready path. START only from standing, UPDATE only with steadyWalk. Consume staged path. |
| BASELINE pos vel vel_int | Settled stand. Explicitly write the same complete triple to both nodes. |
| GAIN id pos vel vel_int | Settled stand, valid gains and fresh finite Iq on both. Change one node under watch. |
| STEP id delta | Settled stand. Record one signed step. No gain change. |

Homing may clear a leftover idle error once and set a temporary relative zero for an unknown position. L and B require measured travel to the positive stop within ±0.30 turns of 1.51 hip and 1.04 knee. A mismatch reports measured and expected values in an abort event without granting a reference. Checks include full stall-window excursion, post-transmission zero feedback and model plausibility. L and H/K must reach the −0.05 back-off. B moves straight from verified zero to stand. Loss of reference requires rehoming.

- Completion for L, B, S, V, W, Q, G and gracefully ended walking is `EV actionSeq done holding stand`. For R it is `done resting on support`. For H/K and h/k it is `done joint homed` and `done move test complete` respectively after selected-axis confirmation. A done event means the controller finished its sequence. Check telemetry before another action.
- START, UPDATE and C keep running. Wait for steadyWalk on the new action before another upload. The latest accepted replacement owns future motion events. x and i have no separate done. A `stop` event announces a transition. `abort` or `release` indicates interruption or failure, even after a previous completion. A failed disarm can still confirm later. Show the entire detail text. Events for a previous action may precede an interrupting command's OK. Successful completion never precedes the action's own OK.
- Bench V/W/Q/G/C require whole-leg homing, standing or normal healthy idle (automatic travel to stand first). C also replaces steady walking. They discard staged uploads. OK is deferred until validation finishes, possibly **after initial travel**. Cancellation or failure can yield ERR after that travel. Continue HB. No motion starts from a refused uploaded path.

| Bench form | Units and bounds |
|---|---|
| V lift seconds cycles | lift (0,100] mm, period ≥0.25 s, 1..10 integer cycles. Bare defaults 40 4 3. |
| W lift speed cycles [bottom [top]] | Same limits, positive mm/s, period = 2 × lift / speed. Pauses 0..10 s, default zero. Bare defaults 40 20 3. |
| Q lift speed moves pause1 … pauseN−1 | Same lift, speed and period limits, even integer 2..20 half strokes, exactly one pause of 0..10 s between each pair. No bare form. |
| G length height seconds steps [stance] | 0..120 mm, 0..60 mm, 0.4..5 s, 1..10 integer steps, 40..80% stance, default 60%. Bare defaults 40 30 2 3 60. Includes a ramp step at each end. |
| C length height seconds [stance] | G bounds without count. Bare defaults 60 40 1 60. Continuous. |

All bench cycles must pass reach, limits and speed checks. Finite programs are limited to one hour.

## One equal-time step

Send 3..2501 points **including a repeated endpoint**, 400..5000 integer milliseconds. Time at index i is i × ms / (n−1). Interpolate linearly in foot space. Supply millimetres relative to stand, x toward the rear and y up. Studio timing returns absolute leg-frame mm. Subtract (−16.8, −259.5) mm. Sample the actual timing curve, for example with n = ceil(ms / 2) + 1, and copy point 0 verbatim as the last point.

CRC-32/ISO-HDLC, reflected polynomial 0xEDB88320, initial and final XOR 0xFFFFFFFF, unsigned decimal on wire. Hash ASCII n, one space, ms, LF, then each x, one space, y, LF. Preserve field spellings including trailing zeros. Exclude sequences, verbs, indices, CRC and CR. The bytes below give **3416088654** including the final LF.

```text
3 1000
0 0
10 10
0 0
```

Validation checks closure, four-bar IK, both soft limits, the 140° opening limit, and peak motor speed every 2 ms through ceil((T + 0.002) / 0.002) inclusive by sample index. Refuse if 1.4 × peak exceeds 0.9 × 15 turns/s. Also check every vertex and segment speed, and cap the bounding box including stand at 120 × 60 mm. Studio's length and height warnings alone do not imply firmware acceptance. The polyline may differ slightly from the Bézier path. Invalid transfers cannot change a running path.

A 2 s smoothstep brings in the initial path. UPDATE aligns normalized phase and crossfades old and new foot positions for 2 s while both clocks run at their own speed. No buffer reuse during transitions. Wait for steady walking before another upload, retry after a transition refusal. Stopping scales the moving target down over 2 s, then settles for 500 ms. The loop checks actual intermediate targets, feedforward speed, measured speed, tracking and limits. A transition can still fault even if both individual loops passed.

## Tune

Settled stand means whole-leg homed in mode standing, both axes healthy and engaged with normal checks, each within 0.01 turns of stand and absolute speed ≤0.1 turns/s. IDs are 1 or 2. Gains are volatile. pos uses (turn/s)/turn, vel uses N·m/(turn/s), vel_int uses N·m/turn. Bounds are 0 < pos ≤ 100, 0 < vel ≤ 1, 0 ≤ vel_int ≤ 10 × vel.

```text
OK seq GAINS [id valid pos vel vel_int]...
```

Both groups are unknown (valid 0, three nan fields) at Teensy boot, after either drive loses feedback, startup or invalid encoder evidence, uncertain transmission, and while writing. No CAN gain readback is available here. Valid means an estimate from transmitted frames, never proof of application or persistence. Unobserved resets, missed frames or external writes can invalidate the estimate without detection.

1. Require an explicit operator decision to set a baseline. Use `BASELINE 20 .25 .5` for the documented saved defaults. All three fields are required. No automatic write on connection. This operation has no prior guaranteed rollback and no watch. Wait for `EV seq baseline both live only` after all four frames transmit. It establishes the two initial rollback triples. Interrupted writes can be partial. Query GAINS again.
2. GAIN requires a baseline. After both candidate frames transmit, watch both joints for 3000 ms. On each received sample, check the most recent 20 velocity samples for RMS >0.3 turns/s and 20 measured Iq samples for population standard deviation >6 A. Violations latch. Each stream needs at least 20 samples, no gap over 300 ms including start and end, and finite data. Keep HB active.
3. `EV seq kept live only` makes this node's candidate its next rollback value. A violation, missing samples, interrupted watch or safety fault requests restoration of the previous node triple. `EV seq revert reason` follows transmission of both restore frames. Release takes priority. On uncertain delivery or outage validity stays false even after a revert event. Without completion, assume unknown. Nothing saves to flash.

STEP accepts a signed magnitude 0.001..0.025 motor turns with target inside soft limits. Hold baseline for 200 ms, offset until 700 ms, return and record through 1200 ms. One record per received selected encoder frame. Receive timestamps are local uint32 microseconds since start, cmd and pos in turns. Equal timestamps are possible. After capture, hold stand and send records in order.

```text
D seq id elapsedMicroseconds cmd pos
END seq recordCount
EV seq done holding stand
```

Only accept a complete matching count and done event. On sample 2049 the test aborts with `EV seq abort step recording overflow` and holds stand. Graceful interruption during capture or replay aborts without successful completion. Release, fault, emergency, disconnect and session replacement invalidate partial data. A separate safety fault may release the leg.

## Executable transcripts

[Session and emergency](fixtures/session.txt), [replacement](fixtures/replacement.txt), [lost link](fixtures/watchdog.txt), [failed disarm and recovery](fixtures/release.txt), [diagnostics](fixtures/diagnostic.txt), [home and lower](fixtures/home.txt), [walk and update](fixtures/path.txt), [refusals](fixtures/refusal.txt) and [tune](fixtures/tune.txt) are simulated excerpts from the sketch. Strip the two-character direction marker. `> ` is host input and `< ` device output. Only ! omits LF. Maintenance HB and intermediate telemetry are omitted. The test runner compares every listed line, including telemetry and all step records.
