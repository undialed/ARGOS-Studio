// Runs programs in real Python (Pyodide), away from the page so an endless loop can't freeze it.
import argos from "../../mujoco/argos.py?raw";
import harness from "./harness.py?raw";

const home = new URL("/pyodide/", self.location.origin).href;
const start = (async () => {
  const { loadPyodide } = await import(/* @vite-ignore */ `${home}pyodide.mjs`);
  const answer = (await loadPyodide({ indexURL: home })).runPython(harness) as (message: string) => string;
  answer(JSON.stringify({ original: argos }));
  return answer;
})();
start.then(() => postMessage({ ready: true }), (e) => postMessage({ broken: String(e?.message ?? e) }));
onmessage = async (e: MessageEvent<{ id: number; message: string }>) => {
  const answer = await start;
  postMessage({ id: e.data.id, json: answer(e.data.message) });
};
