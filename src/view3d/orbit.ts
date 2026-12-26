// Where the camera looks from, in degrees. Shared by dragging and the view cube.
// yaw turns around the vertical, 0 sees the robot's left side. pitch 90 looks straight down.
// roll turns the camera about its own line of sight.
import type { V3 } from "./cube";

export type View = { yaw: number; pitch: number; roll: number };
const D = Math.PI / 180;
const clamp = (x: number) => Math.max(-90, Math.min(90, x));

export function toward([x, y, z]: V3, now: View): View {
  const flat = Math.hypot(x, z);
  // straight down and straight up put the robot's front at a fixed side of the window
  const yaw = flat < 1e-9 ? -90 : Math.atan2(x, z) / D;
  return near({ yaw, pitch: Math.atan2(y, flat) / D, roll: 0 }, now);
}

/** The same view, written so that getting there from `now` turns the short way. */
export function near(to: View, now: View): View {
  const short = (a: number, b: number) => b + ((((a - b) % 360) + 540) % 360) - 180;
  return { yaw: short(to.yaw, now.yaw), pitch: to.pitch, roll: short(to.roll, now.roll) };
}

/** Move the camera right and up as seen on screen. */
export function orbit(v: View, right: number, up: number): View {
  const c = Math.cos(v.roll * D), s = Math.sin(v.roll * D);
  return { ...v, yaw: v.yaw + right * c - up * s, pitch: clamp(v.pitch + right * s + up * c) };
}

/** One press of a cube arrow. From straight above or below it comes down on the side the arrow points to. */
export function step(v: View, right: number, up: number): View {
  if (Math.abs(v.pitch) < 80) return orbit(v, right * 45, up * 45);
  const c = Math.cos(v.roll * D), s = Math.sin(v.roll * D), above = Math.sign(v.pitch);
  const r = right * c - up * s, u = right * s + up * c;
  return near({ yaw: v.yaw + Math.atan2(r, -u * above) / D, pitch: 45 * above, roll: 0 }, v);
}

/** Turn the picture a quarter: way 1 is clockwise on screen, so the camera itself rolls the same amount the other way. */
export const roll = (v: View, way: number): View => ({ ...v, roll: v.roll + 90 * way });

export const mix = (a: View, b: View, k: number): View => ({
  yaw: a.yaw + (b.yaw - a.yaw) * k, pitch: a.pitch + (b.pitch - a.pitch) * k, roll: a.roll + (b.roll - a.roll) * k,
});

/** Camera axes in the robot's frame (x rear, y up, z left): screen right, screen up, and toward the viewer. */
export function axes({ yaw, pitch, roll }: View): [V3, V3, V3] {
  const cy = Math.cos(yaw * D), sy = Math.sin(yaw * D), cp = Math.cos(pitch * D), sp = Math.sin(pitch * D);
  const cr = Math.cos(roll * D), sr = Math.sin(roll * D);
  const r: V3 = [cy, 0, -sy], u: V3 = [-sp * sy, cp, -sp * cy];
  const blend = (a: number, b: number) => r.map((x, i) => a * x + b * u[i]) as unknown as V3;
  return [blend(cr, sr), blend(-sr, cr), [cp * sy, sp, cp * cy]];
}

/** Level direction [x, z] of a pull seen on screen: right is the camera's right, up is away from you.
 *  The roll is taken out first, so a turned picture still pulls the way it looks. */
export function level(v: View, right: number, up: number): readonly [number, number] {
  const c = Math.cos(v.roll * D), s = Math.sin(v.roll * D), cy = Math.cos(v.yaw * D), sy = Math.sin(v.yaw * D);
  const r = right * c - up * s, away = right * s + up * c, n = Math.hypot(r, away) || 1;
  return [(r * cy - away * sy) / n, (-r * sy - away * cy) / n];
}
