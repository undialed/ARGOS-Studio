# ARGOS Studio

Desktop app (Tauri 2 + React) for controlling, tuning and simulating ARGOS, a capstan-driven quadruped robot.

## Install
Download the `.dmg` from Releases (Apple silicon Macs). The app is not notarized by Apple, so macOS blocks the first
launch: open it once, then choose **Open Anyway** in System Settings > Privacy & Security.
No robot is needed: connect to **Demo**, or use Sim.

## Run
- `npm install` first
- `npm run tauri dev` — desktop app with hot reload (needs Rust: `source ~/.cargo/env`)
- `npm run dev` — same UI in a browser at http://localhost:1420
- `npm run tauri build -- --bundles app` — builds `src-tauri/target/release/bundle/macos/ARGOS Studio.app`
- `npm test` — kinematics port + checks; also verifies `robot/argos.yaml` still matches
  `bringup/leg_bench/leg_model.h` and `leg_bench.ino` (read-only, not in this repository; those checks are skipped without them)
- `scripts/release.sh` — builds the installer into `release/` without your home folder's path in it

## Layout
- `robot/argos.yaml` — robot description, the single source of truth. `npm run codegen` writes
  `src/robot/params.gen.ts` and `generated/argos_params.h` (same names as the sketch; not included by it yet).
- `src/robot/kinematics.ts` — line-for-line port of `leg_model.h` (legIK/legFK, turn mappings).
- `src/gait/` — gait path model (Bézier loop, arc-length timing), path check mirroring `checkStep()`,
  and the gait path editor (workspace 2 · Motion in the main window).
- `src/wiring/` — workspace 5 · Wiring. `library.ts` is the parts list (each part marked verified or
  "check datasheet", with its source); `resolve.ts` turns a setup + parts into the Teensy pin map, wire
  list, CAN node table and checks; swapping a part re-derives everything and shows a diff first.
  Export writes a self-contained HTML sheet.
- `src/ui/Tip.tsx` — hover tips, "More" disclosures. UI rule: show the essentials, put explanations in a tip or
  behind a click; errors and STOP always stay visible.
- `src/shell/` — main window (status bar, workspace rail 1–5, workspace area).
- `firmware/argos_leg/` — Teensy firmware for one leg and its serial protocol (`PROTOCOL.md`). `bash firmware/test/run.sh`
  tests it on the Mac. Never uploaded; go through `SAFETY.md` first.
- `firmware/argos_robot/` — whole-robot balance for the Teensy, the same controller as Sim. Watch only: it cannot move a
  motor until every joint has been measured. See its README.
- `src/link/` — serial client, telemetry store, path sender and the Demo robot. `src-tauri/src/serial.rs` owns the USB port.
- `src/live/`, `src/view3d/` — workspace 1 · Live and the 3D robot (stand-in shapes until the STEP export).
- `src/tune/` — workspace 3 · Tune: step tests and drive gains for one joint.
- `src/sim/` — workspace 4 · Sim: MuJoCo (WASM) at 1 kHz. `model.ts` builds the robot, `sim.ts` runs the simulated
  drives and the balance controller. Its numbers come from the `sim:` block in `robot/argos.yaml`; several are assumed.
- `src/platform/host.ts` — desktop/browser adapter (windows, cross-window events, files).

## Limits
- Nothing here has run on the real robot or a real serial port.
- Balance runs in Sim and in `firmware/argos_robot`, which is watch only and tested in simulation only.
- Sim's body size and link masses are assumed until the STEP export and a weighed robot replace them.

## License
[MIT](LICENSE)
