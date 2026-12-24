// MuJoCo model of the whole robot, generated from robot/argos.yaml.
// App frame: x toward the REAR, y up, z toward the robot's LEFT. MuJoCo has z up:
// app (x, y, z) = MuJoCo (x, z, -y). Rotation about app z is rotation about -y there.
import { PARAMS } from "../robot/params.gen";
import { BA, CR, L1, L2, OFF, PR } from "../robot/kinematics";

const S = PARAMS.sim;
export const LEGS = ["FL", "FR", "RL", "RR"] as const;
export type Robot = { mass: number; length: number; width: number; torque: number };
export type World = { friction: number; slope: number }; // degrees, uphill is forward
export const STEP = 0.001;
export const RATIO = [PARAMS.joints.hip, PARAMS.joints.hip, PARAMS.joints.knee].map((j) => 360 / j.deg_per_turn); // ab/ad assumed like the hip
/** Hip positions in the app frame, FL FR RL RR. */
export const hips = (r: Robot) =>
  [-1, -1, 1, 1].map((end, i) => [(end * r.length) / 2, 0, ((i % 2 ? -1 : 1) * r.width) / 2] as const);

const n = (...v: number[]) => v.map((x) => +x.toFixed(9)).join(" ");
export function xml(r: Robot, w: World) {
  const legMass = S.thigh_mass + S.shin_mass + S.foot_mass + S.crank_mass + S.rod_mass;
  const arm = RATIO.map((k) => S.rotor_inertia * k * k);
  // The stops the real leg has. The knee has none on its open side, so nothing holds it there.
  const stops = [PARAMS.joints.hip, PARAMS.joints.hip, PARAMS.joints.knee].map((j) => n(j.zero_deg + (j.stops[0] === null ? -360 : j.deg_per_turn * j.stops[0]), j.zero_deg));
  const solid = 'contype="2" conaffinity="1"', ghost = 'contype="0" conaffinity="0"';
  const joint = (name: string, a: number) => `<joint name="${name}" axis="0 -1 0" armature="${n(arm[a])}" damping="${S.joint_damping}" range="${stops[a]}"/>`;
  const pin = 'axis="0 -1 0" damping="0.001"';
  const Rx = BA * Math.cos(OFF), Rz = BA * Math.sin(OFF); // rod pin on the shin, shin along +x
  const legs = hips(r).map(([x, y, z], i) => {
    const L = LEGS[i];
    return `
    <body name="${L}" pos="${n(x, -z, y)}">
      <joint name="${L}0" axis="1 0 0" armature="${n(arm[0])}" damping="${S.joint_damping}" range="-${S.abduction_range_deg} ${S.abduction_range_deg}" limited="true"/>
      <geom type="sphere" size="0.02" mass="0.001" rgba="1 0.353 0.122 1" ${ghost}/>
      <body name="${L}thigh">
        ${joint(L + "1", 1)}
        <geom type="capsule" fromto="0 0 0 ${n(L1, 0, 0)}" size="0.012" mass="${S.thigh_mass}" ${solid}/>
        <body name="${L}shin" pos="${n(L1, 0, 0)}">
          <joint name="${L}k" ${pin}/>
          <geom type="capsule" fromto="${n(Rx, 0, Rz)} ${n(L2 - 0.02, 0, 0)}" size="0.008" mass="${S.shin_mass}" ${solid}/>
          <geom name="${L}foot" type="sphere" pos="${n(L2, 0, 0)}" size="${S.foot_radius}" mass="${S.foot_mass}" rgba="0.15 0.15 0.15 1" ${solid}/>
          <site name="${L}foot" pos="${n(L2, 0, 0)}" size="${n(S.foot_radius * 1.3)}"/>
          <site name="${L}R" pos="${n(Rx, 0, Rz)}"/>
        </body>
      </body>
      <body name="${L}crank">
        ${joint(L + "2", 2)}
        <geom type="capsule" fromto="0 0 0 ${n(CR, 0, 0)}" size="0.008" mass="${S.crank_mass}" ${solid}/>
        <body name="${L}rod" pos="${n(CR, 0, 0)}">
          <joint name="${L}p" ${pin}/>
          <geom type="capsule" fromto="0 0 0 ${n(PR, 0, 0)}" size="0.004" mass="${S.rod_mass}" ${solid}/>
          <site name="${L}C" pos="${n(PR, 0, 0)}"/>
        </body>
      </body>
    </body>`;
  });
  const trunk = r.mass - 4 * (legMass + 0.001);
  return `<mujoco model="argos">
  <compiler angle="degree" autolimits="true"/>
  <option timestep="${STEP}" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <visual><headlight ambient="0.3 0.3 0.3" diffuse="0.25 0.25 0.25" specular="0 0 0"/></visual>
  <asset>
    <texture name="sky" type="skybox" builtin="flat" rgb1="0.96 0.96 0.95" rgb2="0.96 0.96 0.95" width="8" height="48"/>
    <texture name="tiles" type="2d" builtin="checker" rgb1="0.86 0.86 0.83" rgb2="0.81 0.81 0.78" width="64" height="64"/>
    <material name="tiles" texture="tiles" texrepeat="5 5" texuniform="true"/>
  </asset>
  <default><geom rgba="0.98 0.98 0.97 1"/></default>
  <statistic center="0 0 0.2" extent="0.8"/>
  <worldbody>
    <light pos="0 0 3" dir="-0.2 0.2 -1" directional="true" diffuse="0.4 0.4 0.4"/>
    <geom name="floor" type="plane" material="tiles" rgba="1 1 1 1" size="0 0 1" euler="0 ${n(w.slope)} 0" friction="${n(w.friction)} 0.005 0.0001" priority="1" contype="1" conaffinity="2"/>
    <body name="trunk" pos="0 0 0.3">
      <freejoint name="root"/>
      <geom type="box" size="${n(r.length / 2 + 0.03, r.width / 2 - 0.04, 0.03)}" mass="${n(trunk)}" ${solid}/>${legs.join("")}
    </body>
  </worldbody>
  <contact>${LEGS.map((l) => `<exclude body1="${l}thigh" body2="${l}crank"/>`).join("")}</contact>
  <equality>${LEGS.map((l) => `<connect site1="${l}C" site2="${l}R" solref="0.002 1" solimp="0.99 0.999 0.0001"/>`).join("")}</equality>
  <actuator>${LEGS.map((l) => [0, 1, 2].map((a) => `<motor joint="${l}${a}" ctrlrange="-${r.torque} ${r.torque}"/>`).join("")).join("")}</actuator>
  <sensor>${LEGS.map((l) => `<touch site="${l}foot"/><framepos objtype="site" objname="${l}foot"/><framelinvel objtype="site" objname="${l}foot"/><framepos objtype="site" objname="${l}C"/><framepos objtype="site" objname="${l}R"/>`).join("")}</sensor>
</mujoco>`;
}
