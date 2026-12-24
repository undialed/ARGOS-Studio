import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPath } from "../gait/path";

// The desktop commands (src-tauri/src/lib.rs) return Result<_, String>, so they reject with a plain string.
async function desktop(cmd: (name: string) => unknown) {
  vi.resetModules();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.doMock("@tauri-apps/plugin-dialog", () => ({ save: async () => "/tmp/a.json", open: async () => "/tmp/a.json" }));
  vi.doMock("@tauri-apps/api/core", () => ({ invoke: async (name: string) => cmd(name) }));
  return import("./host");
}
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("@tauri-apps/plugin-dialog"); vi.doUnmock("@tauri-apps/api/core"); });

describe("desktop files", () => {
  const denied = () => { throw "Permission denied (os error 13)"; };
  it("a failed save or read rejects with an Error the UI can show", async () => {
    const h = await desktop(denied);
    for (const p of [() => h.saveGaitFile(defaultPath()), () => h.saveTextFile("a.html", "", "html", "x"), () => h.openGaitFile()])
      await expect(p()).rejects.toMatchObject({ message: "Permission denied (os error 13)" });
  });
  it("opens a valid gait and refuses malformed or wrong-shape files", async () => {
    const { name: _, ...unnamed } = defaultPath();
    expect((await (await desktop(() => JSON.stringify(unnamed))).openGaitFile())!.name).toBe("gait");
    for (const bad of ["{nope", "", "null", "[]", '{"version":1,"anchors":[1,2]}'])
      await expect((await desktop(() => bad)).openGaitFile()).rejects.toBeInstanceOf(Error);
  });
});
