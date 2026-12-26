import { expect, test } from "vitest";
import { aim, Cell, grows, spin, turn } from "./reel";

const still = (t: string): Cell[] => aim([], "", t).map((k) => ({ ...k, x: k.to, v: 0 }));
const read = (cells: Cell[]) => cells.map((k) => (/\d/.test(k.c) ? String(((Math.round(k.x) % 10) + 10) % 10) : k.c)).reverse().join("");
const land = (cells: Cell[]) => { let n = 0; while (cells.map((k) => spin(k, 1 / 60)).some(Boolean)) if (++n > 120) throw new Error("never lands"); return n; };

test("digits turn the way the number moves", () => {
  expect(turn(9, 0, true)).toBe(1);
  expect(turn(0, 9, false)).toBe(-1);
  expect(turn(4, 4, true)).toBe(0);
  expect(grows("0.60 s", "0.55 s")).toBe(false);
  expect(grows("-1.393", "-1.400")).toBe(true); // the digits grow, so they turn up
});
test("reels always land on the new text, within half a second", () => {
  let t = "—", cells = still(t);
  for (const next of ["47 ms", "9.9 mm", "10.1 mm", "-0.35", "100 %", "0 %", "of 200 mm/s", "1468 mm"]) {
    cells = aim(cells, t, next); t = next;
    expect(land(cells)).toBeLessThan(36);
    expect(read(cells)).toBe(next);
  }
});
test("a target that changes mid-turn still lands on the last one", () => {
  let t = "0.0", cells = still(t);
  for (let i = 1; i < 60; i++) { const n = (Math.sin(i) * 20).toFixed(1); cells = aim(cells, t, n); t = n; for (let j = 0; j < 7; j++) cells.forEach((k) => spin(k, 1 / 60)); }
  land(cells);
  expect(read(cells)).toBe(t);
});
