import { reach, STAND } from "../robot/kinematics";
import { ALLOWED_PEAK, checkPath } from "../gait/check";
import { GaitPath, lerp, P } from "../gait/path";
export function crc32(text: string) {
  let crc = -1;
  for (const c of text) {
    crc ^= c.charCodeAt(0);
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}
export function at(points: P[], ms: number, t: number) {
  const u = ((t % ms) * (points.length - 1)) / ms,
    i = Math.floor(u);
  return lerp(points[i], points[i + 1] ?? points[0], u - i);
}
export const solve = ({ x, y }: P) => reach({ x: STAND.x + x / 1000, y: STAND.y + y / 1000 });
export function validate(points: P[], ms: number) {
  const n = points.length;
  if (n < 3 || n > 2501 || ms < 400 || ms > 5000 || !Number.isInteger(ms))
    return "need 3..2501 points and 400..5000 ms";
  if (points[0].x !== points[n - 1].x || points[0].y !== points[n - 1].y)
    return "path must end at its first point";
  let peak = 0;
  for (const vertices of [true, false]) {
    const dt = vertices ? ms / (n - 1) : 2;
    let prev: ReturnType<typeof solve> | undefined;
    for (let i = 0; i <= (vertices ? n - 1 : Math.ceil(ms / 2) + 1); i++) {
      const r = solve(vertices ? points[i] : at(points, ms, 2 * i));
      if (r.status === "unreachable") return "foot out of reach";
      if (r.status === "limits") return "foot leaves the soft limits";
      if (r.status === "straight") return "leg too straight, near its dead point";
      if (prev)
        peak = Math.max(
          peak,
          (Math.abs(prev.hip - r.hip) * 1000) / dt,
          (Math.abs(prev.knee - r.knee) * 1000) / dt,
        );
      prev = r;
    }
  }
  if (peak > ALLOWED_PEAK) return "motor speed too close to 15 turns/s";
  const span = (v: number[]) => Math.max(0, ...v) - Math.min(0, ...v);
  if (span(points.map((p) => p.x)) > 120 || span(points.map((p) => p.y)) > 60)
    return "path including stand exceeds 120 mm length or 60 mm height";
  return "";
}
export type Plan = { ms: number; points: [string, string][]; crc: number; reason: string };
export function prepare(path: GaitPath): Plan {
  const ms = Math.round(path.stepTime * 1000),
    points: Plan["points"] = [];
  if (!(path.stepTime >= 0.4 && path.stepTime <= 5))
    return { ms, points, crc: 0, reason: "Use a step time of 400–5000 ms" };
  const check = checkPath(path);
  if (check.reason) return { ms, points, crc: 0, reason: check.reason };
  const intervals = Math.ceil(ms / 2);
  for (let i = 0; i < intervals; i++) {
    const p = check.timing.at((path.stepTime * i) / intervals).p;
    points.push([(p.x - STAND.x * 1000).toFixed(6), (p.y - STAND.y * 1000).toFixed(6)]);
  }
  points.push(points[0]);
  const crc = crc32(points.length + " " + ms + "\n" + points.map((p) => p.join(" ") + "\n").join(""));
  return {
    ms,
    points,
    crc,
    reason: validate(
      points.map(([x, y]) => ({ x: +x, y: +y })),
      ms,
    ),
  };
}
