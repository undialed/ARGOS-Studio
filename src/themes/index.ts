// Two looks for the whole app: the original, and Retro. The icon at the foot of the sidebar swaps them on the spot. Nothing is
// reloaded, so a connected robot and unsaved work stay as they are, and the choice is remembered.
// CSS dresses itself by data-theme on .app; code asks `useLook()`. `?theme=` picks a look at start, for tests.
import { createContext, useContext, useSyncExternalStore } from "react";
import { art, leg, view3d } from "./retro/palette";

export type Look = "original" | "retro";
const KEY = "argos.look", known = (x: string | null): x is Look => x === "original" || x === "retro";

function first(): Look {
  if (typeof document === "undefined") return "original"; // unit tests
  const asked = new URLSearchParams(location.search).get("theme"), kept = localStorage.getItem(KEY);
  return known(asked) ? asked : known(kept) ? kept : "original";
}
let look = first();
const listeners = new Set<() => void>();
const wear = () => { document.getElementById("root")!.dataset.theme = look; };
if (typeof document !== "undefined") wear();

export const getLook = () => look;
export function setLook(next: Look) {
  if (next === look) return;
  look = next;
  try { localStorage.setItem(KEY, look); } catch { /* remembered until the app closes */ }
  wear();
  listeners.forEach((f) => f());
}
const listen = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Runs once, the first time a look is worn: right away, or at the switch and before anything is drawn in it. */
export function whenWorn(l: Look, run: () => void) {
  if (look === l) return run();
  const stop = listen(() => { if (look === l) { stop(); run(); } });
}

const Only = createContext<Look | null>(null);
/** Draws what is inside it in one look, whatever the window wears. */
export const InLook = Only.Provider;
export function useLook(): Look {
  const worn = useSyncExternalStore(listen, getLook, getLook);
  return useContext(Only) ?? worn;
}

/** How a look draws the 3D view, when it has its own way. */
export type Ink3d = typeof view3d;
type Skin = { art: Partial<typeof art>; leg: Partial<typeof leg>; view3d: Ink3d | null };
/** Something each look has its own version of, made once: `const PAINT = perLook(…)`, then `PAINT[useLook()]`. */
export const perLook = <V>(make: (skin: Skin) => V): Record<Look, V> => ({ original: make({ art: {}, leg: {}, view3d: null }), retro: make({ art, leg, view3d }) });

const CORNER = { original: (r: number) => r, retro: () => 0 };
/** A rectangle's corner radius in the drawings. CSS can't set it in WebKit, so the components ask. */
export const useCorner = (): ((r: number) => number) => CORNER[useLook()];
