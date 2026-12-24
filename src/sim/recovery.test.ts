import { expect, test } from "vitest";
import { Recovery } from "./recovery";

const run = (r: Recovery, from: number, to: number, lean: (t: number) => number) => {
  for (let t = from; t < to; t += 0.01) r.add(t, lean(t), false);
};

test("a push that settles reports its time", () => {
  const r = new Recovery();
  run(r, 0, 1, () => 0);
  r.push(1);
  expect(r.waiting).toBe(true);
  run(r, 1, 3, (t) => (t < 1.6 ? 5 : 0));
  expect(r.waiting).toBe(false);
  expect(r.result!.time).toBeCloseTo(0.6, 1);
});

test("Reset ends the wait for a push that had not settled", () => {
  const r = new Recovery();
  r.push(0);
  run(r, 0, 0.2, () => 5);
  r.clear();
  run(r, 0, 4, () => 0);
  expect(r.waiting).toBe(false);
  expect(r.result!.time).toBeNull();
});
