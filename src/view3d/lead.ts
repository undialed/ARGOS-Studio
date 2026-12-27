// The cable you plug in by hand, as a real object in the scene, so whatever is in front of it covers it.
// Plugged in, it leaves the rear of the robot, drops to the floor and trails away. Loose, it hangs in from the corner of the screen.
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Ink3d } from "../themes";

export const SEAT = new T.Vector3(0.217, 0.004, 0); // middle of the plug when it sits in the socket, robot frame
const N = 640, SIDES = 6; // samples along the cable, corners around one strand
const THICK = 0.003, WIND = 0.0042, PITCH = 0.05; // m: strand radius, how far strands sit from the middle, length of one twist
const TAIL = 0.019; // m from the plug's middle to where the cable leaves it

/** The plugged-in run: straight out of the rear, down to foot level, then away over the floor. */
const seated = (() => {
  const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z), a = SEAT.clone().add(v(TAIL, 0, 0));
  const path = new T.CurvePath<T.Vector3>();
  path.add(new T.CubicBezierCurve3(a, v(0.4, 0.004, 0), v(0.36, -0.262, 0.02), v(0.6, -0.262, 0.1)));
  path.add(new T.CubicBezierCurve3(v(0.6, -0.262, 0.1), v(0.84, -0.262, 0.18), v(1.3, -0.262, 0.62), v(2.4, -0.262, 1.5)));
  return path.getSpacedPoints(N);
})();

/** Where the loose plug is: its middle, the far end of the cable, the camera's axes, metres per screen px, and the droop. */
export type Loose = { plug: T.Vector3; end: T.Vector3; right: T.Vector3; up: T.Vector3; out: T.Vector3; px: number; sag: number };

export function lead(ink: Ink3d | null) {
  const paint = (color: number) => ink?.material(color) ?? new T.MeshStandardMaterial({ color, roughness: 0.65 });
  function strand(color: number) {
    const g = new T.BufferGeometry(), count = (N + 1) * SIDES, index: number[] = [];
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(count * 3), 3));
    for (let i = 0; i < N; i++) for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j, b = i * SIDES + ((j + 1) % SIDES);
      index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
    g.setIndex(index);
    const m = new T.Mesh(g, paint(color));
    m.frustumCulled = false; // it changes shape every frame while it moves
    return m;
  }
  function box(to: T.Group, color: number, [w, h, d]: number[], [x, y, z]: number[], r = 0.001) {
    const m = new T.Mesh(ink ? new T.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, r), paint(color));
    m.position.set(x, y, z);
    ink?.outline(m);
    to.add(m);
  }

  const root = new T.Group(), plug = new T.Group(), socket = new T.Group(), pair = [strand(0xc2410c), strand(0xff5a1f)];
  root.add(plug, socket, ...pair);
  box(socket, 0x1b1b1a, [0.02, 0.04, 0.03], [0.188, SEAT.y, 0], 0.004);
  box(plug, 0x1b1b1a, [0.036, 0.042, 0.028], [0, 0, 0], 0.006);
  for (const s of [-1, 1]) {
    box(plug, 0xf5f5f3, [0.021, 0.027, 0.002], [0, 0, 0.0136 * s]);
    for (const y of [-1, 0, 1]) box(plug, 0xa8a8a2, [0.012, 0.0028, 0.002], [0, y * 0.0075, 0.0142 * s]);
  }
  for (const y of [-1, 0, 1]) box(plug, 0xa8a8a2, [0.014, 0.004, 0.012], [-0.023, y * 0.009, 0]);

  const mid = Array.from({ length: N + 1 }, () => new T.Vector3());
  const t = new T.Vector3(), n = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), r = new T.Vector3(), level = new T.Quaternion();
  let still = false; // the seated shape is drawn already
  /** `k` 0 is loose in the hand, 1 is in the socket. */
  function pose(k: number, loose?: Loose) {
    if (k >= 1 || !loose) {
      if (still) return;
      still = true;
      k = 1;
    } else still = false;
    let size = 1;
    plug.position.copy(SEAT);
    plug.quaternion.identity();
    if (loose && k < 1) {
      const { right, up, out, end, px, sag } = loose, unit = px / 0.00157; // same size on screen as in the usual view
      size = unit + (1 - unit) * k;
      plug.position.lerpVectors(loose.plug, SEAT, k);
      plug.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, out)).slerp(level, k);
      const from = c.copy(loose.plug).addScaledVector(right, TAIL * unit);
      mid.forEach((p, i) => {
        const s = i / N;
        p.lerpVectors(from, end, s).addScaledVector(up, -sag * px * 4 * s * (1 - s)).lerp(seated[i], k);
      });
    } else mid.forEach((p, i) => p.copy(seated[i]));
    plug.scale.setScalar(size);

    // Two strands wound around the middle line. The frame is carried along it, so it never flips.
    n.set(0, 1, 0);
    let long = 0;
    const at = pair.map((m) => [m.geometry.attributes.position.array, m.geometry.attributes.normal.array] as const);
    for (let i = 0; i <= N; i++) {
      t.subVectors(mid[Math.min(N, i + 1)], mid[Math.max(0, i - 1)]).normalize();
      n.addScaledVector(t, -n.dot(t));
      if (n.lengthSq() < 1e-6) n.set(t.y, t.z, t.x).addScaledVector(t, -(t.y * t.x + t.z * t.y + t.x * t.z));
      n.normalize();
      b.crossVectors(t, n);
      if (i) long += mid[i].distanceTo(mid[i - 1]);
      at.forEach(([pos, nor], side) => {
        const turn = (long / (PITCH * size)) * 2 * Math.PI + side * Math.PI;
        c.copy(mid[i]).addScaledVector(n, Math.cos(turn) * WIND * size).addScaledVector(b, Math.sin(turn) * WIND * size);
        for (let j = 0; j < SIDES; j++) {
          const a = (j / SIDES) * 2 * Math.PI, o = (i * SIDES + j) * 3;
          r.set(0, 0, 0).addScaledVector(n, Math.cos(a)).addScaledVector(b, Math.sin(a));
          r.toArray(nor, o);
          r.multiplyScalar(THICK * size).add(c).toArray(pos, o);
        }
      });
    }
    for (const m of pair) m.geometry.attributes.position.needsUpdate = m.geometry.attributes.normal.needsUpdate = true;
  }
  return { root, pose };
}
