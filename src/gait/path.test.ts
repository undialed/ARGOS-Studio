import { describe, expect, it } from "vitest";
import { defaultPath, len, setHandleLen } from "./path";

describe("setHandleLen", () => {
  it("a handle shortened to 0 comes back in the same direction", () => {
    const p = defaultPath(), a = p.anchors[1];
    a.mode = "corner"; a.hin = { x: 3, y: 4 };
    setHandleLen(p, 1, "hin", 0);
    expect(len(a.hin)).toBeLessThan(0.05);
    setHandleLen(p, 1, "hin", 10);
    expect(a.hin.x).toBeCloseTo(6); expect(a.hin.y).toBeCloseTo(8);
  });
  it("a zero handle follows the path, so the step doesn't loop back on itself", () => {
    const p = defaultPath(), a = p.anchors[1];
    a.hin = { x: 0, y: 0 }; a.hout = { x: 0, y: 0 };
    setHandleLen(p, 1, "hin", 19); setHandleLen(p, 1, "hout", 19);
    expect(a.hin.x).toBeCloseTo(19); expect(a.hout.x).toBeCloseTo(-19);
  });
});
