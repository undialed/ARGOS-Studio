import { expect, it } from "vitest";
import { measure, Point } from "./metrics";

// Exact unit step response of w²/(s² + 2zws + w²), sampled like the robot does.
function response(z: number, w: number, delta: number, period = 4, base = -1.393): Point[] {
  const y = (t: number) => {
    if (t <= 0) return 0;
    const wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
  };
  const out: Point[] = [];
  for (let ms = 1; ms <= 1200; ms += period) {
    const on = ms >= 200 && ms < 700;
    out.push({ us: ms * 1000, cmd: base + (on ? delta : 0), pos: base + delta * (y((ms - 200) / 1000) - y((ms - 700) / 1000)) });
  }
  return out;
}
for (const [z, w] of [[0.3, 40], [0.5, 40], [0.7, 30]])
  for (const delta of [0.01, -0.02])
    it(`matches theory for z=${z} w=${w} step ${delta}`, () => {
      const m = measure(response(z, w, delta))!;
      expect(m.overshoot).toBeCloseTo(100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), 0);
      // The last time the envelope can leave the 5% band bounds the real settling time.
      const bound = (-Math.log(0.05 * Math.sqrt(1 - z * z)) / (z * w)) * 1000;
      expect(m.settle).toBeGreaterThan(bound * 0.5);
      expect(m.settle).toBeLessThanOrEqual(bound + 4);
      expect(m.rise).toBeGreaterThan(0);
      expect(m.rise).toBeLessThan(m.settle!);
    });
it("tells apart no overshoot, a slow joint and one that never settles", () => {
  const slow = measure(response(0.99, 100, 0.01))!;
  expect(slow.overshoot).toBeLessThan(0.5);
  const stuck = response(0.7, 30, 0.01).map((p) => ({ ...p, pos: -1.393 }));
  expect(measure(stuck)).toMatchObject({ overshoot: 0, rise: null, settle: null });
  expect(measure(stuck)!.error).toBeCloseTo(0.01, 6);
  const offset = response(0.7, 30, 0.01).map((p) => ({ ...p, pos: p.pos - 0.001 }));
  expect(measure(offset)!.settle).toBeNull(); // 10% short of the target is not settled
});
it("uses the 200 ms step time even between sparse samples", () => {
  const sparse = measure(response(0.5, 40, 0.01, 10))!, dense = measure(response(0.5, 40, 0.01, 1))!;
  expect(sparse.at).toBe(200);
  expect(Math.abs(sparse.rise! - dense.rise!)).toBeLessThan(5);
  expect(Math.abs(sparse.settle! - dense.settle!)).toBeLessThan(12);
});
it("refuses recordings that cannot be measured", () => {
  const r = response(0.5, 40, 0.01);
  expect(measure([])).toBeNull();
  expect(measure(r.filter((p) => p.us < 200_000))).toBeNull(); // no step
  expect(measure(r.filter((_, i) => i % 40 === 0))).toBeNull(); // too few samples
  expect(measure(r.filter((p) => p.us < 400_000))).toBeNull(); // never returned
});
it("counts exactly 5% as settled, in either direction, and copes with equal times", () => {
  for (const base of [-1.3928599, 0.1]) for (const d of [0.01, -0.01]) {
    const r = response(0.7, 30, d).map((p) => ({ ...p, cmd: p.us >= 200_000 && p.us < 700_000 ? base + d : base, pos: p.us >= 210_000 && p.us < 700_000 ? base + 0.95 * d : base }));
    expect(measure(r)!.settle).toBeLessThan(20);
    const twice = r.flatMap((p) => [p, p]);
    expect(Number.isFinite(measure(twice)!.settle)).toBe(true);
    expect(Number.isFinite(measure(twice)!.rise)).toBe(true);
  }
});
