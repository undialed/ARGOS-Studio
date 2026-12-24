import { useEffect, useState } from "react";
import type { Told } from "./program";
import type { Problem, Raw } from "./sequence";

/** What a program came to, with these files. `mujoco` is a mistake in argos_mujoco.py. Line 0 is a problem with no line of its own. */
export type Result = { text: string; moves: Raw[]; problem: Problem | null; settings: Told; printed: string; argos: string; player: string; mujoco: Problem | null };
/** argos.py and argos_mujoco.py as they are in the editor. */
export type Files = { argos: string; player: string };
/** Set these in the call on this line, or in a new call at the top. */
export type Change = { name: string; line: number | null; set: Record<string, number | boolean> };
const PATIENCE = 5000; // ms a program gets to list its moves
const PAUSE = 400; // ms after the last key

let worker: Worker | null = null, ready: Promise<void>, last = 0, drop: (() => void) | null = null;
function python() {
  if (worker) return worker;
  const w = (worker = new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" }));
  ready = new Promise((ok, no) => {
    w.addEventListener("message", (e) => { if (e.data.ready) ok(); if (e.data.broken) no(new Error(e.data.broken)); });
    w.addEventListener("error", (e) => no(new Error(e.message || "Python did not start")));
  });
  ready.catch(() => quit(w));
  return w;
}
function quit(w: Worker) {
  w.terminate();
  if (worker === w) worker = null;
}

/** Ask Python. A question still open when the next arrives is dropped, and Python starts over.
 *  Null if `signal` ended before Python was ready. */
function ask(message: Files & { source: string; changes?: Change[] }, signal?: AbortSignal): Promise<any> {
  drop?.();
  const w = python(), id = ++last;
  return new Promise((done, no) => {
    ready.then(() => {
      if (signal?.aborted) return done(null);
      const heard = (e: MessageEvent) => {
        if (e.data.id !== id) return;
        end();
        done(JSON.parse(e.data.json));
      };
      const end = () => { clearTimeout(timer); w.removeEventListener("message", heard); drop = null; };
      const timer = setTimeout(() => { no(new Error("This program never ends. Check its loops")); drop?.(); }, PATIENCE);
      drop = () => { end(); quit(w); done(null); };
      w.addEventListener("message", heard);
      w.postMessage({ id, message: JSON.stringify(message) });
    }, (e) => no(new Error(`Python did not start: ${e.message}`)));
  });
}

export async function rewrite(text: string, changes: Change[], files: Files): Promise<{ text: string; skipped: Problem[]; result: Result | null }> {
  const r = await ask({ source: text, changes, ...files });
  return r ? { text: r.text, skipped: r.skipped, result: { ...r, ...files } } : { text, skipped: [{ line: 0, text: "Try again" }], result: null };
}

/** The program's moves, a moment after typing stops. Null until the first answer. */
export function usePython(text: string, { argos, player }: Files, on: boolean) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    if (!on || (result?.text === text && result.argos === argos && result.player === player)) return;
    const stop = new AbortController(), files = { argos, player };
    const timer = setTimeout(() => ask({ source: text, ...files }, stop.signal)
      .then((r) => r && { ...r, ...files }, (e) => ({ text, moves: [], problem: { line: 0, text: e.message }, settings: {}, printed: "", mujoco: null, ...files }))
      .then((r) => { if (r && !stop.signal.aborted) setResult(r); }), result ? PAUSE : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [text, argos, player, on]);
  return [result, setResult] as const;
}
