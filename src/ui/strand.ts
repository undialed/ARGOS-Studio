/** Two strands of twisted cable from one point to another, as SVG path data. `sag` lowers the middle, px. */
export function strands(x0: number, y0: number, x1: number, y1: number, sag = 0): [string, string] {
  const long = Math.hypot(x1 - x0, y1 - y0) + sag, turns = Math.max(2, Math.round(long / 16)), n = Math.min(240, Math.max(24, turns * 8));
  return [1, -1].map((side) => {
    let d = "";
    for (let i = 0; i <= n; i++) {
      const t = i / n, dx = x1 - x0, dy = y1 - y0 + sag * 4 * (1 - 2 * t), l = Math.hypot(dx, dy) || 1;
      const off = side * 3 * Math.sin(t * Math.PI * turns);
      d += `${i ? "L" : "M"}${(x0 + dx * t - (dy / l) * off).toFixed(1)} ${(y0 + (y1 - y0) * t + sag * 4 * t * (1 - t) + (dx / l) * off).toFixed(1)}`;
    }
    return d;
  }) as [string, string];
}
