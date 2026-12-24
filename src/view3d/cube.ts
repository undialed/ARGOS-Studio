// The view cube's shape: a cube with its edges and corners cut flat, so each of the 26 views is one facet.
export type V3 = readonly [number, number, number];
const CUT = 0.7; // half width of a face; the cube is 1

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const word = ([x, y, z]: V3) =>
  [y > 0 ? "top" : y < 0 ? "bottom" : "", x < 0 ? "front" : x > 0 ? "back" : "", z > 0 ? "left" : z < 0 ? "right" : ""].filter(Boolean).join(" ");

export type Facet = { dir: V3; name: string; points: V3[]; kind: "face" | "edge" | "corner"; right: V3; up: V3 };
export const facets: Facet[] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
  const dir: V3 = [x, y, z], n = Math.abs(x) + Math.abs(y) + Math.abs(z);
  if (!n) continue;
  // A corner of the cut cube has one coordinate at 1 and two at CUT. A facet owns the ones on its side.
  const points: V3[] = [];
  for (let axis = 0; axis < 3; axis++) for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) {
    const sign = [a, b, c];
    if (dir[axis] !== sign[axis] || dir.some((d, i) => d && d !== sign[i])) continue;
    points.push(sign.map((s, i) => (i === axis ? s : s * CUT)) as unknown as V3);
  }
  // Letters read upright from the level view, and with the front at the bottom from above.
  const right: V3 = y && n === 1 ? [0, 0, 1] : cross([0, 1, 0], dir), up = cross(dir, right);
  const side: V3 = right, other = up;
  points.sort((p, q) => Math.atan2(dot(p, other), dot(p, side)) - Math.atan2(dot(q, other), dot(q, side)));
  const name = word(dir);
  facets.push({ dir, name: name[0].toUpperCase() + name.slice(1), points, kind: n === 1 ? "face" : n === 2 ? "edge" : "corner", right, up });
}
export { dot };
