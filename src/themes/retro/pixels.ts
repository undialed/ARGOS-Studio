// Small pictures made at start: the pointers, the slider drum and the dither screens for SVG fills.
const INK = "#111", PAPER = "#fff", SPOT = "#ff5a1f";

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' shape-rendering='crispEdges'>${body}</svg>`)}")`;

/** Rows of pixels: "#" ink, "." paper, "o" spot, anything else clear. */
function picture(rows: string[], scale = 1) {
  const w = Math.max(...rows.map((r) => r.length)), h = rows.length;
  let body = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    const fill = c === "#" ? INK : c === "." ? PAPER : c === "o" ? SPOT : "";
    if (fill) body += `<rect x='${x * scale}' y='${y * scale}' width='${scale}' height='${scale}' fill='${fill}'/>`;
  }));
  return svg(w * scale, h * scale, body);
}

const arrow = [
  "#          ",
  "##         ",
  "#.#        ",
  "#..#       ",
  "#...#      ",
  "#....#     ",
  "#.....#    ",
  "#......#   ",
  "#.......#  ",
  "#........# ",
  "#.....#####",
  "#..#..#    ",
  "#.# #..#   ",
  "##  #..#   ",
  "#    #..#  ",
  "     #..#  ",
  "      ##   ",
];
const point = [
  "     ##         ",
  "    #..#        ",
  "    #..#        ",
  "    #..#        ",
  "    #..###      ",
  "    #..#..###   ",
  "    #..#..#..## ",
  "### #..#..#..#.#",
  "#..##........#.#",
  "#...#..........#",
  " #.............#",
  "  #............#",
  "  #...........# ",
  "   #..........# ",
  "    #........#  ",
  "    ##########  ",
];
const open = [
  "       ##       ",
  "   ## #..###    ",
  "  #..##..#..#   ",
  "  #..##..#..# # ",
  "   #..#..#..##.#",
  "   #..#..#..#..#",
  " ## #.......#..#",
  "#..##..........#",
  "#...#.........# ",
  " #............# ",
  "  #...........# ",
  "  #..........#  ",
  "   #.........#  ",
  "    #.......#   ",
  "     #......#   ",
  "     ########   ",
];
const shut = [
  "                ",
  "                ",
  "                ",
  "    ## ## ##    ",
  "   #..#..#..##  ",
  "   #........#.# ",
  "    #.........# ",
  "   ##.........# ",
  "  #...........# ",
  "  #..........#  ",
  "   #.........#  ",
  "    #.......#   ",
  "     #......#   ",
  "     ########   ",
];
const cross = [
  "       #       ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  " ......#...... ",
  "###############",
  " ......#...... ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  "      .#.      ",
  "       #       ",
];

/** The slider's drum: an ink rim, the orange cable wound on it, six bolts and one that shows the turn. */
function drum() {
  const rows = Array.from({ length: 24 }, (_, y) => Array.from({ length: 24 }, (_, x) => {
    const dx = x - 11.5, dy = y - 11.5, r = Math.hypot(dx, dy);
    if (r > 12) return " ";
    if (r > 10.4 || (r > 5.6 && r <= 9.4 && r > 8.4)) return "#";
    if (r > 6.4) return "o";
    if (r > 5.6) return "#";
    return Math.abs(dx) < 2 && Math.abs(dy) < 2 ? "#" : ".";
  }));
  for (let i = 0; i < 6; i++) {
    const x = Math.round(11.5 + 4 * Math.cos((i * Math.PI) / 3) - 0.5), y = Math.round(11.5 + 4 * Math.sin((i * Math.PI) / 3) - 0.5);
    rows[y][x] = "#";
    if (!i) rows[y][x + 1] = rows[y + 1][x] = rows[y + 1][x + 1] = "#";
  }
  return picture(rows.map((r) => r.join("")));
}

/** The robot's two twisted strands in pixels: `period` wide, `height` tall, strands `thick`.
 *  They take turns passing over each other, with a clear edge round the one on top. */
function twist(period: number, height: number, thick: number) {
  const mid = (height - thick) / 2;
  const strand = (side: number) => {
    const set = new Set<string>();
    for (let x = -1; x <= period; x++) {
      // Fill from this column's height to the next one's, so a steep part of a strand has no gaps.
      const at = (i: number) => Math.round(mid + side * mid * Math.sin((2 * Math.PI * i) / period));
      const a = at(x), b = at(x + 1), from = Math.min(a, b > a ? b - 1 : a), to = Math.max(a, b < a ? b + 1 : a);
      for (let y = from; y < to + thick; y++) set.add(`${x},${y}`);
    }
    return set;
  };
  const one = strand(1), two = strand(-1);
  const near = (set: Set<string>, x: number, y: number) => [-1, 0, 1].some((dx) => set.has(`${x + dx},${y}`));
  const rows = Array.from({ length: height }, (_, y) => Array.from({ length: period }, (_, x) => {
    // They cross at the middle and at the ends: strand one is on top at the ends, strand two in the middle.
    const [over, under] = Math.abs(x - period / 2) < period / 4 ? [two, one] : [one, two];
    return over.has(`${x},${y}`) || (under.has(`${x},${y}`) && !near(over, x, y)) ? "#" : " ";
  }).join(""));
  return picture(rows);
}

/** Dither screens for SVG fills: r-g12, r-g25, r-g50 (ink on paper), r-o50 (ink on orange). */
function screens() {
  const tile = (id: string, on: [number, number][], paper = PAPER) =>
    `<pattern id="${id}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="${paper}"/>${on.map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1" fill="${INK}"/>`).join("")}</pattern>`;
  const half: [number, number][] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if ((x + y) % 2 === 0) half.push([x, y]);
  const host = document.createElement("div");
  host.innerHTML = `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${tile("r-g12", [[0, 0], [2, 2]])}${tile("r-g25", [[0, 0], [2, 0], [1, 2], [3, 2]])}${tile("r-g50", half)}<pattern id="r-spot" width="4" height="4" patternUnits="userSpaceOnUse"><path fill="${SPOT}" d="M0 0h2v2H0zM2 2h2v2H2z"/></pattern></defs></svg>`;
  document.body.append(host.firstElementChild!);
}

export function install() {
  const all: string[] = [], set = (name: string, value: string) => all.push(`${name}: ${value};`);
  set("--cur-arrow", `${picture(arrow)} 0 0`);
  set("--cur-point", `${picture(point)} 5 0`);
  set("--cur-open", `${picture(open)} 8 8`);
  set("--cur-shut", `${picture(shut)} 8 8`);
  set("--cur-cross", `${picture(cross)} 7 7`);
  set("--drum", drum());
  set("--twist", twist(40, 12, 3));
  set("--cable-mask", twist(16, 10, 3));
  const sheet = document.createElement("style"); // for this look only: the original has a drum of its own
  sheet.textContent = `.app[data-theme="retro"] { ${all.join(" ")} }`;
  document.head.append(sheet);
  screens();
}
