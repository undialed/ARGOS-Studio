// Thin adapter over the desktop shell. Everything also works in a plain browser (npm run dev),
// which is how the UI is tested: events go over BroadcastChannel, files use download / file input.
import { validateGait, type GaitPath } from "../gait/path";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const CHANNEL = "argos-gait";
const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;

/** Desktop commands reject with a plain string; callers show `.message`. */
const asError = (e: unknown): never => { throw e instanceof Error ? e : new Error(String(e)); };

/** Tell other windows the gait changed. */
export async function publishGait(path: GaitPath) {
  localStorage.setItem("argos.gait.current", JSON.stringify(path));
  if (isTauri) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(CHANNEL, path);
  } else bc?.postMessage(path);
}

export function subscribeGait(fn: (p: GaitPath) => void): () => void {
  if (isTauri) {
    let un: (() => void) | null = null, dead = false;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<GaitPath>(CHANNEL, (e) => safe(e.payload, fn)).then((u) => (dead ? u() : (un = u))));
    return () => { dead = true; un?.(); };
  }
  const h = (e: MessageEvent) => safe(e.data, fn);
  bc?.addEventListener("message", h);
  return () => bc?.removeEventListener("message", h);
}

function safe(o: unknown, fn: (p: GaitPath) => void) {
  try { fn(validateGait(o)); } catch { /* ignore malformed payloads */ }
}

/** Last gait edited in any window, validated; null if missing or malformed. */
export function lastGait(): GaitPath | null {
  try {
    const g = validateGait(JSON.parse(localStorage.getItem("argos.gait.current") ?? "null"));
    return g.name === "default step (C)" ? { ...g, name: "default step" } : g; // its name before 0.2.0
  } catch { return null; }
}

/** Save a gait to a file the user picks. Returns the file name, or null if cancelled. */
export async function saveGaitFile(path: GaitPath): Promise<string | null> {
  const text = JSON.stringify(path, null, 2);
  const suggested = `${path.name.replace(/[^\w-]+/g, "_") || "gait"}.gait.json`;
  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const file = await save({ defaultPath: suggested, filters: [{ name: "ARGOS gait", extensions: ["json"] }] }).catch(asError);
    if (!file) return null;
    await invoke("save_text", { path: file, contents: text }).catch(asError);
    return file.split("/").pop() ?? file;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = suggested;
  a.click();
  URL.revokeObjectURL(a.href);
  return suggested;
}

/** Open and check a gait file. Null if cancelled; throws if it can't be read or isn't a gait. */
export async function openGaitFile(): Promise<GaitPath | null> {
  if (isTauri) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const file = await open({ multiple: false, filters: [{ name: "ARGOS gait", extensions: ["json"] }] }).catch(asError);
    if (!file || Array.isArray(file)) return null;
    return validateGait(JSON.parse(await invoke<string>("read_text", { path: file }).catch(asError)));
  }
  return new Promise((res, rej) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".json,application/json";
    inp.onchange = () => {
      const f = inp.files?.[0];
      if (f) f.text().then((t) => validateGait(JSON.parse(t))).then(res, rej); else res(null);
    };
    inp.click();
  });
}

/** Open a text file the user picks. Null if cancelled. */
export async function openTextFile(ext: string, label: string): Promise<{ name: string; text: string } | null> {
  if (isTauri) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const file = await open({ multiple: false, filters: [{ name: label, extensions: [ext] }] }).catch(asError);
    if (!file || Array.isArray(file)) return null;
    return { name: file.split("/").pop() ?? file, text: await invoke<string>("read_text", { path: file }).catch(asError) };
  }
  return new Promise((res, rej) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = `.${ext}`;
    inp.onchange = () => { const f = inp.files?.[0]; if (f) f.text().then((text) => ({ name: f.name, text })).then(res, rej); else res(null); };
    inp.oncancel = () => res(null);
    inp.click();
  });
}

/** Write these files to the ARGOS MuJoCo folder and open MuJoCo on them. */
export async function openMujoco(files: [name: string, text: string][]): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("mujoco_open", { files }).catch(asError);
}
export async function mujocoStatus(): Promise<{ running: boolean; ready: boolean; log: string }> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<{ running: boolean; ready: boolean; log: string }>("mujoco_status").catch(asError);
}

/** Save any text file the user picks a place for. Returns the file name, or null if cancelled. */
export async function saveTextFile(suggested: string, text: string, ext: string, label: string): Promise<string | null> {
  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const file = await save({ defaultPath: suggested, filters: [{ name: label, extensions: [ext] }] }).catch(asError);
    if (!file) return null;
    await invoke("save_text", { path: file, contents: text }).catch(asError);
    return file.split("/").pop() ?? file;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: ext === "html" ? "text/html" : "text/plain" }));
  a.download = suggested;
  a.click();
  URL.revokeObjectURL(a.href);
  return suggested;
}
