// Generates src/robot/params.gen.ts and generated/argos_params.h from robot/argos.yaml.
// Run: npm run codegen
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(root, "robot/argos.yaml"), "utf8");
const d = parse(src);

const banner = "AUTO-GENERATED from robot/argos.yaml by scripts/codegen.ts. Do not edit; run `npm run codegen`.";

const ts = `// ${banner}
export const PARAMS = ${JSON.stringify(d, null, 2)} as const;
`;
writeFileSync(resolve(root, "src/robot/params.gen.ts"), ts);

const f = (x: number) => `${Number.isInteger(x) ? x.toFixed(1) : x}f`; // 15 -> 15.0f (15f is not valid C++)
const L = d.leg, H = d.joints.hip, K = d.joints.knee, G = d.gait_limits;
const h = `// ${banner}
// Same names as bringup/leg_bench/leg_model.h and leg_bench.ino, so the sketch can switch to this
// header later. Not included by the sketch yet.
#pragma once
const float L1 = ${f(L.thigh)}, L2 = ${f(L.shin)};
const float CR = ${f(L.crank)}, BA = ${f(L.back_arm)}, PR = ${f(L.pushrod)};
const float OFF = ${f(L.back_arm_offset_deg)} * DEG_TO_RAD;
const float OPENING_MAX = ${f(L.open_angle_max_deg)};
const float HIP_DEG_PER_TURN = ${f(H.deg_per_turn)}, QT0_DEG = ${f(H.zero_deg)};
const float KNEE_DEG_PER_TURN = ${f(K.deg_per_turn)}, QC0_DEG = ${f(K.zero_deg)};
const float HIP_LO = ${f(H.soft_limits[0])}, HIP_HI = ${f(H.soft_limits[1])};
const float KNEE_LO = ${f(K.soft_limits[0])}, KNEE_HI = ${f(K.soft_limits[1])};
const float STAND_X = ${f(d.stand.foot[0])}, STAND_Y = ${f(d.stand.foot[1])};
const float V_VEL_LIM = ${f(G.vel_limit)};
const float G_T_MIN = ${f(G.step_time[0])}, G_T_MAX = ${f(G.step_time[1])};
const float G_LEN_MAX = ${f(G.step_length_max)}, G_HEIGHT_MAX = ${f(G.step_height_max)};
`;
writeFileSync(resolve(root, "generated/argos_params.h"), h);
console.log("codegen: wrote src/robot/params.gen.ts and generated/argos_params.h");

// The desktop MuJoCo folder's model and numbers.
const { setup } = await import("../src/sim/bundle"); // after params.gen.ts is written
const { DEFAULTS } = await import("../src/sim/settings");
const { defaultPath } = await import("../src/gait/path");
const gait = defaultPath();
gait.anchors.forEach((a, i) => (a.id = `a${i}`)); // the same file every time
writeFileSync(resolve(root, "mujoco/argos.json"), setup(DEFAULTS, gait));
console.log("codegen: wrote mujoco/argos.json");

// Python for the program window, served with the app so it works offline.
mkdirSync(resolve(root, "public/pyodide"), { recursive: true });
for (const f of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"])
  cpSync(resolve(root, "node_modules/pyodide", f), resolve(root, "public/pyodide", f));
