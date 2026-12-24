// AUTO-GENERATED from robot/argos.yaml by scripts/codegen.ts. Do not edit; run `npm run codegen`.
export const PARAMS = {
  "leg": {
    "thigh": 0.1398,
    "shin": 0.18,
    "crank": 0.0902,
    "back_arm": 0.1,
    "pushrod": 0.12,
    "back_arm_offset_deg": -154.9,
    "open_angle_max_deg": 140
  },
  "joints": {
    "hip": {
      "node": 1,
      "deg_per_turn": 45.12,
      "zero_deg": 10.27,
      "soft_limits": [
        -2.58,
        -0.05
      ],
      "stops": [
        -2.63,
        0
      ]
    },
    "knee": {
      "node": 2,
      "deg_per_turn": 45.65,
      "zero_deg": 111,
      "soft_limits": [
        -2.4,
        -0.05
      ],
      "stops": [
        null,
        0
      ]
    }
  },
  "stand": {
    "foot": [
      -0.0168,
      -0.2595
    ]
  },
  "gait_limits": {
    "vel_limit": 15,
    "vel_safety": 1.4,
    "vel_margin": 0.9,
    "check_dt": 0.002,
    "step_time": [
      0.4,
      5
    ],
    "stance": [
      0.4,
      0.8
    ],
    "step_length_max": 0.12,
    "step_height_max": 0.06
  },
  "default_gait": {
    "length": 0.06,
    "height": 0.04,
    "step_time": 1,
    "stance": 0.6
  },
  "sim": {
    "mass": 11,
    "hip_length": 0.34,
    "hip_width": 0.23,
    "thigh_mass": 0.14,
    "shin_mass": 0.14,
    "foot_mass": 0.03,
    "crank_mass": 0.05,
    "rod_mass": 0.03,
    "foot_radius": 0.011,
    "rotor_inertia": 0.0001,
    "joint_damping": 0.05,
    "abduction_range_deg": 30,
    "peak_torque": 20,
    "usable_torque": 16,
    "imu_delay": 0.01,
    "drive_gains": {
      "pos": 20,
      "vel": 0.25,
      "vel_int": 0.5
    }
  },
  "known_gaps": [
    "Knee stalls ~0.7 motor turns short of its stop when the thigh is low. The dead point may be why (not confirmed). Reach near low-thigh poses is optimistic.",
    "Knee has no hard stop on its open side: software limits are the only protection."
  ]
} as const;
