import { expect, it } from "vitest";
import * as T from "three";
import { dot, facets, V3 } from "./cube";
import { axes, orbit, roll, step, toward, View, level } from "./orbit";

const home: View = { yaw: -29.3, pitch: 16, roll: 0 };
const facing = (v: View) => {
  const out = axes(v)[2], unit = (d: V3) => dot(d, out) / Math.hypot(...d);
  return facets.reduce((a, b) => (unit(b.dir) > unit(a.dir) ? b : a)).name;
};
const see = (name: string, from = home) => toward(facets.find((f) => f.name === name)!.dir, from);

it("has 26 flat sides, each looked at squarely", () => {
  expect(facets).toHaveLength(26);
  for (const f of facets) {
    expect(f.points).toHaveLength(f.kind === "corner" ? 3 : 4);
    const h = f.points.map((p) => dot(p, f.dir));
    h.forEach((x) => expect(x).toBeCloseTo(h[0], 9));
    const out = axes(see(f.name))[2];
    expect(dot(out, f.dir) / Math.hypot(...f.dir)).toBeCloseTo(1, 9);
  }
});
it("names the robot's own sides: front is -x, left is +z", () => {
  const dir = (n: string) => facets.find((f) => f.name === n)!.dir;
  expect(dir("Front")).toEqual([-1, 0, 0]);
  expect(dir("Left")).toEqual([0, 0, 1]);
  // facing the front, the robot's left is on the viewer's right
  expect(axes(see("Front"))[0][2]).toBeCloseTo(1, 9);
});
it("shows every face label upright and unmirrored", () => {
  for (const f of facets.filter((f) => f.kind === "face")) {
    const [right, up] = axes(see(f.name));
    expect(dot(f.right, right)).toBeCloseTo(1, 9);
    expect(dot(f.up, up)).toBeCloseTo(1, 9);
  }
});
it("gives a proper camera frame, the same as three's yaw, pitch, roll", () => {
  for (const v of [home, { yaw: 200, pitch: -50, roll: 90 }, { yaw: 10, pitch: 90, roll: -35 }]) {
    const D = Math.PI / 180, m = new T.Matrix4().makeRotationFromEuler(new T.Euler(-v.pitch * D, v.yaw * D, v.roll * D, "YXZ"));
    axes(v).flat().forEach((x, i) => expect(x).toBeCloseTo(m.elements[Math.floor(i / 3) * 4 + (i % 3)], 9));
  }
});
it("arrows move the camera the way they point, also when rolled", () => {
  for (const roll of [0, 90, 180, -90]) for (const [r, u] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const v = { ...see("Left"), roll }, [right, up] = axes(v), to = axes(step(v, r, u))[2];
    expect(dot(to, right) * r + dot(to, up) * u).toBeCloseTo(Math.SQRT1_2, 9);
  }
  expect(facing(step(step(see("Front"), 1, 0), 1, 0))).toBe("Left");
});
it("arrows leave the top and bottom on the side they point to", () => {
  for (const [face, r, u, name] of [["Top", 1, 0, "Top left"], ["Top", 0, 1, "Top back"], ["Top", 0, -1, "Top front"], ["Bottom", 0, 1, "Bottom front"], ["Bottom", -1, 0, "Bottom right"]] as const)
    expect(facing(step(see(face), r, u))).toBe(name);
});
it("turns the short way and never flips over the top", () => {
  expect(Math.abs(see("Left", { yaw: 350, pitch: 0, roll: 0 }).yaw - 350)).toBeCloseTo(10, 9);
  expect(orbit(home, 0, 500).pitch).toBe(90);
});
it("the left curved arrow turns the picture left: what was on top goes to the left", () => {
  const [right] = axes(roll(see("Front"), -1)), [other] = axes(roll(see("Front"), 1));
  expect(right[1]).toBeCloseTo(-1, 9);
  expect(other[1]).toBeCloseTo(1, 9);
});
it("a pull goes where it points on screen, also when the picture is rolled", () => {
  const is = (v: Parameters<typeof level>[0], right: number, up: number, x: number, z: number) => {
    const [a, b] = level(v, right, up);
    expect(a).toBeCloseTo(x, 9);
    expect(b).toBeCloseTo(z, 9);
  };
  const left = { yaw: 0, pitch: 0, roll: 0 };
  is(left, 50, 0, 1, 0); // toward the rear
  is(left, 0, 50, 0, -1); // away from you
  is({ ...left, roll: 90 }, 0, 50, -1, 0); // the picture lies on its side
  is({ yaw: -90, pitch: 0, roll: 0 }, 0, 50, 1, 0); // from the front, away is the rear
  for (const roll of [0, 90, 180, -90]) { // screen right is the part of the camera's right that is level
    const v = { yaw: 33, pitch: 0, roll }, [r] = axes(v), n = Math.hypot(r[0], r[2]);
    if (n > 0.5) is(v, 80, 0, r[0] / n, r[2] / n);
  }
});
