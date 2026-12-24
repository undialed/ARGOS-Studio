// What desktop MuJoCo needs besides argos_mujoco.py: the same model, numbers and foot path Sim uses.
import type { GaitPath } from "../gait/path";
import { PARAMS } from "../robot/params.gen";
import { xml } from "./model";
import type { Settings } from "./settings";

export const setup = (s: Pick<Settings, "robot" | "world" | "balance">, gait: GaitPath) =>
  JSON.stringify({ gait, balance: s.balance, robot: s.robot, world: s.world, params: PARAMS, xml: xml(s.robot, s.world) }, null, 1) + "\n";
