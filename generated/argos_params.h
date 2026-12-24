// AUTO-GENERATED from robot/argos.yaml by scripts/codegen.ts. Do not edit; run `npm run codegen`.
// Same names as bringup/leg_bench/leg_model.h and leg_bench.ino, so the sketch can switch to this
// header later. Not included by the sketch yet.
#pragma once
const float L1 = 0.1398f, L2 = 0.18f;
const float CR = 0.0902f, BA = 0.1f, PR = 0.12f;
const float OFF = -154.9f * DEG_TO_RAD;
const float OPENING_MAX = 140.0f;
const float HIP_DEG_PER_TURN = 45.12f, QT0_DEG = 10.27f;
const float KNEE_DEG_PER_TURN = 45.65f, QC0_DEG = 111.0f;
const float HIP_LO = -2.58f, HIP_HI = -0.05f;
const float KNEE_LO = -2.4f, KNEE_HI = -0.05f;
const float STAND_X = -0.0168f, STAND_Y = -0.2595f;
const float V_VEL_LIM = 15.0f;
const float G_T_MIN = 0.4f, G_T_MAX = 5.0f;
const float G_LEN_MAX = 0.12f, G_HEIGHT_MAX = 0.06f;
