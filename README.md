<div align="center">

<img src="docs/icon.png" width="112" alt="ARGOS Studio icon">

# ARGOS Studio

**Shape a step, tune the motors and push the robot over, all before it leaves the bench.**

A Mac app for ARGOS, a four-legged robot whose legs are driven by cables wound around drums.

[Download](https://github.com/undialed/ARGOS-Studio/releases/latest) · [Try it without a robot](#try-it) · [Build it yourself](#build-it-yourself)

<img src="docs/sim.gif" width="100%" alt="ARGOS trots in the simulator, takes an 80 newton push, tips 13 degrees and recovers">

<sub>In the simulator: a trot at 200 mm/s, then an 80 N push. ARGOS tips 13° and catches itself in 1.2 s.</sub>

</div>

## What it does

### Draw a step
Drag the curve and the leg follows. Every point is checked against the motors' speed and the joints' reach, so a step the leg can't make is refused before it's sent. The leg is drawn from the CAD of the real shoulder.

<img src="docs/motion.png" width="100%" alt="The Motion screen: the front left leg in side view, drawn from its CAD, with an editable foot path, a timeline and peak motor speeds">

### Test it in simulation
MuJoCo physics runs inside the app at 1,000 steps a second, with the real link lengths and the real knee linkage. Change the balance settings, the grip or the slope, and see how long ARGOS takes to recover from a push. Grab the robot and pull to push it any way you like, or use the four arrows.

### Program it in Python
Open **Sequence** in Sim and write a Python program: walk, trot, crouch, thrust, lift a foot, choose your own leg order, or drive the feet with your own function. Play it there, or press **MuJoCo** to run the same file in desktop MuJoCo with the same robot and balance (needs [uv](https://docs.astral.sh/uv/)). Programs only run in simulation for now.

Move the sliders while it plays to try other step times, balance, grip or slope, then press **Burn to code** to write the new numbers into your program.

<img src="docs/python.png" width="100%" alt="The Sim screen with a Python program below the robot. The line being played, a thrust, is highlighted in orange">

**Full code** opens the Python behind the moves. Edit `argos.py` to add your own moves, or `argos_mujoco.py` to change the leg math and balance in desktop MuJoCo. Reset puts the original back.

```python
from argos import *

def hop(up):
    body(0.5, height=25 - up)   # crouch
    thrust(0.12, up=up)         # push off
    body(0.12, height=-20)      # legs ready to land
    stand(1)

for up in (50, 65, 80):
    hop(up)
```

### Tune the motors
Run a small step test, compare it with the last one, and keep the better settings. If new settings make a joint shake, the old ones are built to come back on their own.

<img src="docs/tune.png" width="100%" alt="The Tune screen: a step test with target and measured position, plus overshoot, rise and settle times">

<table>
<tr>
<td width="50%"><img src="docs/wiring.png" alt="The Wiring screen: a Teensy wired to four CAN buses, twelve motors and an IMU"></td>
<td width="50%"><img src="docs/live.png" alt="The Live screen: the 3D robot with its front left leg following measured joint positions and a cable plugged into its back"></td>
</tr>
<tr>
<td valign="top"><b>Know every wire</b><br>The parts are drawn in the colours of the real ones. Pick one to see its pins. Swap it and the pin map, wire list and checks update with it.</td>
<td valign="top"><b>Watch it live</b><br>Drag the plug into the robot to connect. It then follows the joint positions it reads over USB. Stop is always in the corner.</td>
</tr>
</table>

### Pick a look
The icon at the foot of the sidebar swaps the original look and **Retro**. A ripple of small dots runs out from it, and each dot flips to the other look. With a robot or Demo connected the look changes at once, so what you click is always what you see.

<table>
<tr>
<td width="50%"><img src="docs/ripple.png" alt="The Sim screen halfway through the change: dots flip in rings from the original look to Retro"></td>
<td width="50%"><img src="docs/retro.png" alt="The Sim screen in Retro: black and white pixels with orange details"></td>
</tr>
</table>

## How it connects

<img src="docs/connections.svg" width="100%" alt="ARGOS Studio connects over USB to a Teensy 4.1 with an IMU, then 4 CAN buses to 12 ODrive S1 drivers, 12 motors and 4 cable-driven legs">

This is the full design. So far, one leg (hip and knee) has been measured and set up on the bench.

## Try it

1. Download the `.dmg` from [Releases](https://github.com/undialed/ARGOS-Studio/releases/latest). It needs a Mac with Apple silicon.
2. Drag ARGOS Studio to Applications and open it. macOS blocks the first launch because the app isn't notarized by Apple. Choose **Open Anyway** in System Settings > Privacy & Security.
3. Open **Sim**, click the arrow at the top right for the controls, and press **Trot**. Set the step time to 0.5 s, then grab the robot and pull.
4. To try the other screens, open **Live**, drag the plug into the robot and pick **Demo**, a pretend robot.

## Where it stands

> [!WARNING]
> The app and its firmware have not been run on the real robot yet. Read [SAFETY.md](firmware/SAFETY.md) before you power any motor. Releasing the joints drops the leg.

- Motion draws the newest shoulder, but the checks, Sim and the firmware still use the links of an earlier one: crank 90.2 and rod 120 mm, where the new ones are 100 and 125. Don't run the new shoulder on motors until those numbers are updated and measured.
- Balance runs in Sim and in `firmware/argos_robot`, which is watch only and tested in simulation only.
- Sim's body size and link masses are assumed until the STEP export and a weighed robot replace them.

## Build it yourself

- `npm install` first
- `npm run tauri dev` — desktop app with hot reload (needs Rust: `source ~/.cargo/env`)
- `npm run dev` — same UI in a browser at http://localhost:1420
- `npm run tauri build -- --bundles app` — builds `src-tauri/target/release/bundle/macos/ARGOS Studio.app`
- `npm test` — kinematics port + checks; also verifies `robot/argos.yaml` still matches
  `bringup/leg_bench/leg_model.h` and `leg_bench.ino` (read-only, not in this repository; those checks are skipped without them)
- `scripts/release.sh` — builds the installer into `release/` without your home folder's path in it

<details>
<summary><b>What's in each folder</b></summary>

- `mujoco/` — `argos.py` has the moves a program can use, and `argos_mujoco.py` plays one in desktop MuJoCo: `uv run argos_mujoco.py examples/walk.py`. `npm run codegen` writes `argos.json`
- `robot/argos.yaml` — robot description, the single source of truth. `npm run codegen` writes
  `src/robot/params.gen.ts` and `generated/argos_params.h` (same names as the sketch; not included by it yet).
- `src/robot/kinematics.ts` — line-for-line port of `leg_model.h` (legIK/legFK, turn mappings).
- `scripts/leg_from_cad.py` — draws the leg in Motion (`src/gait/leg.cad.ts`) from a STEP file of the shoulder, which is not in this repository.
- `src/gait/` — gait path model (Bézier loop, arc-length timing), path check mirroring `checkStep()`,
  and the gait path editor (workspace 2 · Motion in the main window).
- `src/wiring/` — workspace 5 · Wiring. `library.ts` is the parts list (each part marked verified or
  "check datasheet", with its source); `resolve.ts` turns a setup + parts into the Teensy pin map, wire
  list, CAN node table and checks; swapping a part re-derives everything and shows a diff first.
  Export writes a self-contained HTML sheet.
- `src/ui/Tip.tsx` — hover tips, "More" disclosures. UI rule: show the essentials, put explanations in a tip or
  behind a click; errors and STOP always stay visible.
- `src/shell/` — main window (status bar, workspace rail 1–5, workspace area) and the change of look.
- `src/themes/` — the two looks. `retro/` holds everything Retro draws its own way.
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

</details>

## License
[MIT](LICENSE)

The app also carries [Pyodide](https://pyodide.org) (MPL-2.0, with Python under the PSF license) and [MuJoCo](https://mujoco.org) (Apache-2.0), both unchanged. The app is set in [Victor Mono](https://rubjo.github.io/victor-mono/), and Retro in [Departure Mono](https://departuremono.com/) (both SIL Open Font License).
