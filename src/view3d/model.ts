import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Pose, V2, STAND, legIK } from "../robot/kinematics";
import { Angles, forward } from "./pose";
import type { Ink3d } from "../themes";

type XYZ = readonly [number, number, number];
export type Mounts = readonly [XYZ, XYZ, XYZ, XYZ];
// Illustrative chassis and mounts only. Replace this module with CAD when available.
export const illustration: Mounts = [
  [-0.17, 0, 0.115],
  [-0.17, 0, -0.115],
  [0.17, 0, 0.115],
  [0.17, 0, -0.115],
];
const idle = legIK(STAND)!;
const origin = { x: 0, y: 0 };
const white = 0xfcfcf9,
  steel = 0x979895,
  dark = 0x424443,
  orange = 0xff5a1f;
export type ModelProps = {
  angles: Angles;
  command?: Angles;
  active?: readonly boolean[];
  powered?: readonly boolean[]; // legs whose drives answer, even before they have a pose
  mounts?: Mounts;
  position?: XYZ;
  quaternion?: readonly [number, number, number, number];
  poses?: readonly Pose[]; // linkage points, when something other than the joint angles knows them
  solid?: boolean; // draw the body as real, not illustrative
  ground?: Ground;
};
export type Ground = {
  slope: number; // radians, uphill toward -x
  height: number; // of the ground under the origin
  offset: readonly [number, number]; // how far the robot has travelled, x and z
  feet: readonly XYZ[]; // shadows, relative to the origin
  push?: XYZ | null;
};
/** `ink` is how a look draws the 3D view, when it has its own way. It is fixed for this robot: another look gets another robot. */
export function model(ink: Ink3d | null) {
  function part(root: T.Group, geometry: T.BufferGeometry, color: number, x = 0, y = 0, z = 0) {
    const material = ink?.material(color) ?? new T.MeshStandardMaterial({ color, roughness: 0.65 });
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    ink?.outline(mesh);
    root.add(mesh);
    return mesh;
  }
  function box(root: T.Group, l: number, h: number, d: number, c: number, x = 0, y = 0, z = 0) {
    return part(root, ink ? new T.BoxGeometry(l, h, d) : new RoundedBoxGeometry(l, h, d, 2, Math.min(0.005, h / 3, d / 3)), c, x, y, z);
  }
  function disc(root: T.Group, r: number, h: number, c: number, z: number) {
    const obj = part(root, new T.CylinderGeometry(r, r, h, 40), c, 0, 0, z);
    obj.rotation.x = Math.PI / 2;
    return obj;
  }
  function finish(root: T.Group, style: "faded" | "ghost" | "live") {
    if (ink) return ink.style(root, style);
    root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      const m = o.material as T.MeshStandardMaterial;
      if (!m.userData.base) m.userData.base = m.color.clone();
      m.color.copy(m.userData.base);
      if (style === "faded") {
        if (m.color.getHex() === orange) m.color.set(steel);
        m.color.lerp(new T.Color(0xf2f2ec), 0.64);
      }
      if (style === "ghost") m.color.set(0x484944);
      m.transparent = style !== "live";
      m.depthWrite = style !== "ghost";
      m.opacity = style === "ghost" ? 0.28 : style === "faded" ? 0.46 : 1;
      o.renderOrder = style === "ghost" ? 2 : style === "faded" ? 0 : 1;
      m.needsUpdate = true;
    });
  }
  const WAKE = 420; // ms for a leg to fade in once its pose is known
  /** Partway from faded to live. Meshes keep the live style, with the fade mixed in. */
  function wake(root: T.Group, k: number) {
    if (ink) return ink.wake(root, k);
    root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      const m = o.material as T.MeshStandardMaterial;
      m.color.lerp(new T.Color(0xf2f2ec), 0.64 * (1 - k));
      m.transparent = true;
      m.opacity = 0.46 + 0.54 * k;
    });
  }
  function leg(root: T.Group, side: number) {
    const group = new T.Group();
    root.add(group);
    function arm(a: V2, b: V2, width: number, z: number, rod = false) {
      const l = Math.hypot(a.x - b.x, a.y - b.y);
      const link = new T.Group();
      group.add(link);
      box(link, l, width, rod ? 0.005 : 0.012, rod ? steel : white, l / 2);
      if (width > 0.014) box(link, l * 0.56, width * 0.48, 0.002, 0xd8d9d4, l * 0.53, 0, 0.006 * side);
      return (p: V2, q: V2) => {
        link.position.set(p.x, p.y, z * side);
        link.rotation.z = Math.atan2(q.y - p.y, q.x - p.x);
      };
    }
    const thigh = arm(origin, idle.K, 0.032, 0.022),
      shin = arm(idle.K, idle.F, 0.021, 0.006);
    const back = arm(idle.K, idle.R, 0.017, 0.006),
      crank = arm(origin, idle.C, 0.018, 0.006),
      rod = arm(idle.C, idle.R, 0.005, 0.016, true);
    function bearing(r: number, z: number) {
      const b = new T.Group();
      group.add(b);
      disc(b, r, 0.015, white, 0);
      disc(b, r * 0.64, 0.017, steel, 0);
      disc(b, r * 0.32, 0.019, dark, 0);
      return (p: V2) => b.position.set(p.x, p.y, z * side);
    }
    const knee = bearing(0.018, 0.022),
      pin = bearing(0.01, 0.017),
      crankPin = bearing(0.01, 0.017);
    const drum = new T.Group();
    group.add(drum);
    disc(drum, 0.036, 0.027, white, 0.023 * side);
    const ring = disc(drum, 0.033, 0.003, orange, 0.037 * side);
    disc(drum, 0.028, 0.004, white, 0.039 * side);
    disc(drum, 0.011, 0.006, steel, 0.041 * side);
    disc(drum, 0.005, 0.008, dark, 0.041 * side);
    for (let j = 0; j < 6; j++) {
      const bolt = disc(drum, 0.0025, 0.003, steel, 0.042 * side);
      bolt.position.x = Math.cos((j * Math.PI) / 3) * 0.02;
      bolt.position.y = Math.sin((j * Math.PI) / 3) * 0.02;
    }
    const ball = part(group, new T.SphereGeometry(0.011, 24, 16), dark);
    let prev = "", lit = false, woke = -Infinity;
    return (p: Pose, style: "live" | "ghost" | "faded", powered = false) => {
      const now = performance.now(), waking = now - woke < WAKE;
      if (style !== prev || powered !== lit || waking) {
        if (style === "live" && prev === "faded") woke = now;
        finish(group, style);
        if (style === "live" && now - woke < WAKE) wake(group, 1 - (1 - (now - woke) / WAKE) ** 3);
        if (powered && style === "faded") {
          // connected, but no pose yet: only the drum shows it
          if (ink) ink.powered(ring);
          else Object.assign(ring.material as T.MeshStandardMaterial, { color: new T.Color(orange), opacity: 1, transparent: false });
        }
        prev = style;
        lit = powered;
      }
      thigh(origin, p.K);
      shin(p.K, p.F);
      back(p.K, p.R);
      crank(origin, p.C);
      rod(p.C, p.R);
      knee(p.K);
      pin(p.R);
      crankPin(p.C);
      drum.rotation.z = p.qt;
      ball.position.set(p.F.x, p.F.y, 0.006 * side);
    };
  }
  /** Floor out to the horizon with dots every 100 mm, foot shadows and the push arrow. The robot stays put, the floor moves. */
  function ground() {
    const root = new T.Group(), plane = new T.Group();
    root.add(plane);
    root.visible = false;
    let texture: T.CanvasTexture | undefined;
    const FAR = 500, DOTS = 4, DOT = 0.1; // m: floor radius, where the dots have faded out, dot spacing
    // Drawn before everything else and without depth, so the robot also shows from below.
    const base = new T.Mesh(new T.CircleGeometry(FAR, 96), ink?.floor() ?? new T.MeshBasicMaterial({ color: 0xdcdcd5, depthWrite: false, side: T.DoubleSide }));
    base.rotation.x = -Math.PI / 2;
    base.renderOrder = -2;
    plane.add(base);
    const shadows = [0, 1, 2, 3].map(() => {
      const m = new T.Mesh(new T.CircleGeometry(0.02, 32), new T.MeshBasicMaterial({ color: 0x141414, transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      ink?.shadow(m);
      plane.add(m);
      return m;
    });
    const arrow = new T.Group();
    const solid = () => new T.MeshBasicMaterial({ color: ink ? 0x111111 : dark });
    const shaft = new T.Mesh(new T.CylinderGeometry(0.005, 0.005, 1, 16), solid()), head = new T.Mesh(new T.ConeGeometry(0.016, 0.04, 24), solid());
    shaft.position.y = 0.5;
    arrow.add(shaft, head);
    root.add(arrow);
    return {
      root,
      update(g?: Ground) {
        root.visible = !!g;
        if (!g) return;
        if (!texture && !ink) {
          const c = document.createElement("canvas");
          c.width = c.height = 128;
          const x = c.getContext("2d")!;
          x.fillStyle = "#a9a9a2";
          x.beginPath();
          x.arc(64, 64, 3, 0, 7);
          x.fill();
          texture = new T.CanvasTexture(c);
          texture.wrapS = texture.wrapT = T.RepeatWrapping;
          texture.repeat.set((2 * DOTS) / DOT, (2 * DOTS) / DOT);
          texture.anisotropy = 8;
          texture.colorSpace = T.SRGBColorSpace;
          const disc = new T.CircleGeometry(DOTS, 96), n = disc.attributes.position.count;
          // Vertex 0 is the center: solid there, clear at the rim.
          disc.setAttribute("color", new T.Float32BufferAttribute(Array.from({ length: n }, (_, i) => [1, 1, 1, i ? 0 : 1]).flat(), 4));
          const m = new T.Mesh(disc, new T.MeshBasicMaterial({ map: texture, vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide }));
          m.rotation.x = -Math.PI / 2;
          m.renderOrder = -1;
          plane.add(m);
        }
        plane.position.y = g.height;
        plane.rotation.z = -g.slope;
        const across = g.offset[0] / Math.cos(g.slope) / DOT, along = -g.offset[1] / DOT;
        ink?.scroll(base.material, across, along);
        texture?.offset.set(across % 1, along % 1);
        g.feet.forEach(([x, y, z], i) => {
          const along = x * Math.cos(g.slope) - (y - g.height) * Math.sin(g.slope), above = x * Math.sin(g.slope) + (y - g.height) * Math.cos(g.slope);
          shadows[i].position.set(along, 0.001, z);
          (shadows[i].material as T.Material).opacity = 0.28 * Math.max(0, 1 - above / 0.08);
        });
        arrow.visible = !!g.push;
        if (g.push) {
          const d = new T.Vector3(...g.push), l = 0.08 + d.length() * 0.0012;
          arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize());
          shaft.scale.y = l;
          head.position.y = l + 0.02;
          arrow.position.copy(d).multiplyScalar(-l - 0.2);
        }
      },
    };
  }
  const root = new T.Group(),
    body = new T.Group();
  root.add(body);
  for (const side of [-1, 1]) {
    box(body, 0.37, 0.022, 0.02, steel, 0, 0, 0.068 * side);
    box(body, 0.056, 0.054, 0.16, white, side * 0.15, 0, 0);
  }
  box(body, 0.34, 0.012, 0.144, white, 0, 0.028);
  box(body, 0.25, 0.04, 0.12, 0x999994);
  for (let i = 0; i < 8; i++) box(body, 0.007, 0.003, 0.094, steel, (i - 3.5) * 0.02, 0.034);
  finish(body, "faded");
  const legs = illustration.map((_, i) => {
    const side = i % 2 ? -1 : 1,
      base = new T.Group(),
      ghost = new T.Group();
    root.add(base, ghost);
    const mount = new T.Group();
    base.add(mount);
    disc(mount, 0.033, 0.048, steel, -0.026 * side);
    finish(mount, "faded");
    return { base, ghost, mount, pose: leg(base, side), target: leg(ghost, side) };
  });
  const floor = ground();
  let solidNow = false;
  function update({ angles, command, active, powered, mounts = illustration, position, quaternion, poses, solid = false, ground: g0 }: ModelProps) {
    floor.update(g0);
    if (solid !== solidNow) {
      solidNow = solid;
      for (const g of [body, ...legs.map((l) => l.mount)]) finish(g, solid ? "live" : "faded");
    }
    body.scale.set(mounts[2][0] / illustration[2][0], 1, mounts[0][2] / illustration[0][2]);
    root.position.set(...(position ?? ([0, 0, 0] as const)));
    root.quaternion.set(...(quaternion ?? ([0, 0, 0, 1] as const)));
    legs.forEach(({ base, ghost, pose, target }, i) => {
      const [ab, h, k] = angles[i],
        p = poses?.[i] ?? forward(h, k);
      base.position.set(...mounts[i]);
      base.rotation.x = ab;
      pose(p ?? idle, p && (active?.[i] ?? true) ? "live" : "faded", powered?.[i]);
      const a = command?.[i],
        g = a && forward(a[1], a[2]);
      ghost.visible = !!(p && g && a && (active?.[i] ?? true) && (a[0] !== ab || a[1] !== h || a[2] !== k));
      if (g && a) {
        ghost.position.copy(base.position);
        ghost.rotation.x = a[0];
        target(g, "ghost");
      }
    });
  }
  return { root, floor: floor.root, update };
}
