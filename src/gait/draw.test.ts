import { describe, expect, it } from "vitest";
import { reach } from "../robot/kinematics";
import { hinges } from "./draw";
import { LAYERS, LINKS } from "./leg.cad";

const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("the leg in the drawing", () => {
  it("stands as in the CAD when the foot is where the CAD has it", () => {
    const h = hinges({ x: -14.826, y: -233.432 })!;
    for (const [p, x, y] of [[h.K, 101.69, -96.22], [h.C, 41.97, 90.77], [h.R, 128.14, 0.21]] as const) expect(far(p, { x, y })).toBeLessThan(0.05);
  });
  it("keeps every link its length and the foot on its spot, wherever the app lets it go", () => {
    let n = 0;
    for (let x = -240; x <= 240; x += 12) for (let y = -300; y <= 20; y += 12) {
      if (reach({ x: x / 1000, y: y / 1000 }).status !== "ok") continue;
      const h = hinges({ x, y })!; n++;
      expect(far(h.F, { x, y })).toBe(0);
      for (const [a, b, l] of [[h.O, h.K, LINKS.thigh], [h.K, h.F, LINKS.shin], [h.K, h.R, LINKS.backArm], [h.O, h.C, LINKS.crank], [h.C, h.R, LINKS.rod]] as const) expect(far(a, b)).toBeCloseTo(l, 6);
    }
    expect(n).toBeGreaterThan(300);
  });
  it("still draws a leg just past its reach", () => expect(hinges({ x: 0, y: -315 })).not.toBeNull());
  it("has every link, back to front", () => expect(LAYERS.map((l) => l.name).join(" ")).toBe("stator rotor1 rotor2 drum pin2 plate thigh pin1 rodback crank shin rodfront front"));
});
