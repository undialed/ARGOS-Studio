// The same Python the app runs, without the worker around it.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadPyodide } from "pyodide";
import type { GaitPath } from "../gait/path";
import type { Told } from "./program";
import type { Change } from "./python";
import { build, Problem, Raw } from "./sequence";

const dir = resolve(import.meta.dirname, "../../mujoco"), load = (f: string) => readFileSync(resolve(dir, f), "utf8");
export const FILES = { argos: load("argos.py"), player: load("argos_mujoco.py") };
export const EXAMPLES = readdirSync(resolve(dir, "examples")).map((f) => ({ name: f.replace(".py", ""), text: load(`examples/${f}`) }));
let answer: (message: string) => string, py: Awaited<ReturnType<typeof loadPyodide>>;
export async function python() {
  py = await loadPyodide();
  answer = py.runPython(readFileSync(resolve(import.meta.dirname, "harness.py"), "utf8"));
  answer(JSON.stringify({ original: FILES.argos }));
}
export const ask = (source: string, more: { argos?: string; player?: string; changes?: Change[] } = {}) => JSON.parse(answer(JSON.stringify({ source, ...FILES, ...more })));
export function program(text: string, gait: GaitPath) {
  const r = ask(text);
  return { printed: r.printed as string, settings: r.settings as Told, raw: r.moves as Raw[], ...(r.problem ? { moves: [], problem: r.problem as Problem } : build(r.moves, gait)) };
}
export const burn = (text: string, changes: Change[]) => { const r = ask(text, { changes }); return { text: r.text as string, skipped: r.skipped as Problem[], result: r }; };
export const limits = () => JSON.parse(py.runPython("import json, argos\njson.dumps(argos.SETTINGS)"));
