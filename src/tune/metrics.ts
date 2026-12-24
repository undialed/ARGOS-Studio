// What one step recording says about a joint. Raw samples in, no smoothing.
// The firmware holds stand for 200 ms, offsets the target until 700 ms, then returns.
export type Point = { us: number; cmd: number; pos: number };
export type Metrics = {
  at: number; // ms, when the command stepped
  end: number; // ms, when it returned
  base: number; // turns, command before the step
  delta: number; // turns, commanded step
  overshoot: number; // % of the step past the target
  rise: number | null; // ms from 10% to 90%, null if it never got there
  settle: number | null; // ms until it stays within BAND of the step, null if it never does
  error: number; // turns, RMS distance from the command while it is offset
};
export const BAND = 0.05;
const EDGE = BAND + 1e-4; // exactly on the band counts as inside, whatever the rounding
const STEP = 200, RETURN = 700; // ms, from PROTOCOL.md

export function measure(records: Point[]): Metrics | null {
  const base = records[0]?.cmd;
  const i = records.findIndex((r) => r.cmd !== base);
  if (i < 1) return null;
  const j = records.findIndex((r, k) => k > i && r.cmd === base);
  if (j < 0 || j - i < 15) return null;
  const ms = (k: number) => records[k].us / 1000;
  // A sample only shows the new command up to one period late, so trust the
  // protocol time as far as the samples on either side allow.
  const edge = (k: number, nominal: number) => Math.min(ms(k), Math.max(ms(k - 1), nominal));
  const at = edge(i, STEP), end = edge(j, RETURN);
  const delta = records[i].cmd - base;
  // Share of the step completed. The point before the edge anchors the first crossing.
  const hold = records.slice(i, j).map((r) => ({ t: r.us / 1000, y: (r.pos - base) / delta }));
  const line = [{ t: at, y: (records[i - 1].pos - base) / delta }, ...hold.filter((p) => p.t > at)];
  const crossing = (level: number) => {
    const k = line.findIndex((p) => p.y >= level);
    if (k < 0) return null;
    if (!k) return line[0].t;
    const a = line[k - 1], b = line[k];
    return a.t + ((level - a.y) / (b.y - a.y)) * (b.t - a.t);
  };
  const low = crossing(0.1), high = crossing(0.9);
  const last = line.reduce((k, p, n) => (Math.abs(p.y - 1) > EDGE ? n : k), -1);
  let settle: number | null = null;
  if (last < 0) settle = 0;
  else if (last < line.length - 1) {
    const a = line[last], b = line[last + 1], edgeY = a.y > 1 ? 1 + BAND : 1 - BAND;
    settle = a.t + Math.min(1, (edgeY - a.y) / (b.y - a.y)) * (b.t - a.t) - at;
  }
  return {
    at, end, base, delta,
    overshoot: 100 * Math.max(0, ...hold.map((p) => p.y - 1)),
    rise: low === null || high === null ? null : high - low,
    settle,
    error: Math.abs(delta) * Math.sqrt(hold.reduce((s, p) => s + (p.y - 1) ** 2, 0) / hold.length),
  };
}
