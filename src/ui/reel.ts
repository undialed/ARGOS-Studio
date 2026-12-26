/** Reels for changing numbers. Each digit turns to its new value, up when the number grows and down when it shrinks.
    The real text stays in the page and shows whenever nothing turns, so a resting number is always exact. */

// ms a number must have been still before it turns. Closer changes are a flow, like a dragged slider: those show at once.
const STILL = 400;
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const size = (t: string) => parseFloat(t.match(/\d+(\.\d+)?/)?.[0] ?? "0");

/** Steps from digit a to b in the direction the number moves. */
export const turn = (a: number, b: number, up: boolean) => (up ? (b - a + 10) % 10 : -((a - b + 10) % 10));
export const grows = (from: string, to: string) => size(to) >= size(from);

export type Cell = { c: string; x: number; v: number; to: number; w: number };
/** Next cells, last character first, so units and decimals keep their reel when the number gets longer. */
export function aim(old: Cell[], from: string, to: string): Cell[] {
  const up = grows(from, to), chars = [...to];
  let n = 0;
  const pace = chars.map((c) => (isDigit(c) ? Math.max(16, 26 - 2 * n++) : 0)); // left reels land first
  return chars.map((c, i) => ({ c, w: pace[i] })).reverse().map(({ c, w }, i) => {
    if (!isDigit(c)) return { c, x: 0, v: 0, to: 0, w };
    const o = old[i], had = o && isDigit(o.c), a = had ? +o.c : 0;
    return { c, w, x: had ? o.x : 0, v: had ? o.v : 0, to: (had ? o.to : 0) + turn(a, +c, up) };
  });
}
/** One frame of a slightly springy turn. True while it still moves. */
export function spin(k: Cell, dt: number): boolean {
  for (let t = Math.min(dt, 0.05); t > 1e-6; t -= 0.004) {
    const h = Math.min(t, 0.004);
    k.v += (k.w * k.w * (k.to - k.x) - 1.6 * k.w * k.v) * h;
    k.x += k.v * h;
  }
  if (Math.abs(k.to - k.x) > 0.01 || Math.abs(k.v) > 0.2) return true;
  k.x = k.to; k.v = 0;
  return false;
}

const turning = new Set<Reel>();
let raf = 0, then = 0;
function frame(now: number) {
  const dt = (now - then) / 1000;
  then = now;
  for (const r of turning) if (!r.frame(dt)) turning.delete(r);
  raf = turning.size ? requestAnimationFrame(frame) : 0;
}

export class Reel {
  private cells: Cell[];
  private shown: string;
  private want: string;
  private changed = -Infinity;
  constructor(private root: HTMLElement, private view: HTMLElement, text: string) {
    this.shown = this.want = text;
    this.cells = still(text);
  }
  set(text: string) {
    if (text === this.want) return;
    this.want = text;
    const now = performance.now(), flowing = now - this.changed < STILL;
    this.changed = now;
    const box = this.root.closest(".roll-over");
    // Never move a number while it is being typed, or for people who ask for less motion.
    if (flowing || !/\d/.test(text) || matchMedia("(prefers-reduced-motion: reduce)").matches || (box && box.nextElementSibling === document.activeElement)) return this.rest();
    this.retarget();
    turning.add(this);
    if (!raf) { then = now; raf = requestAnimationFrame(frame); }
  }
  frame(dt: number): boolean {
    let busy = false;
    this.cells.forEach((k, i) => {
      if (!isDigit(k.c)) return;
      busy = spin(k, dt) || busy;
      const strip = (this.view.children[i] as HTMLElement).firstElementChild as HTMLElement;
      strip.style.transform = `translateY(${((-((k.x % 10) + 10) % 10) / 11) * 100}%)`;
    });
    if (busy) return true;
    this.rest();
    return false;
  }
  rest() {
    turning.delete(this);
    this.shown = this.want;
    this.cells = still(this.want);
    delete this.root.dataset.rolling;
    this.view.replaceChildren();
  }
  private retarget() {
    this.cells = aim(this.cells, this.shown, this.want);
    this.shown = this.want;
    const v = this.view;
    while (v.children.length > this.cells.length) v.lastElementChild!.remove();
    this.cells.forEach((k, i) => {
      let e = v.children[i] as HTMLElement | undefined;
      if (!e) {
        e = document.createElement("i");
        e.append(document.createElement("b"));
        v.append(e);
      }
      e.style.left = `${(100 * (this.cells.length - 1 - i)) / this.cells.length}%`; // as wide as the real text
      if (isDigit(k.c)) {
        delete e.dataset.c;
        (e.firstElementChild as HTMLElement).style.transform = `translateY(${((-((k.x % 10) + 10) % 10) / 11) * 100}%)`;
      } else e.dataset.c = k.c;
    });
    this.root.dataset.rolling = "";
  }
}
const still = (text: string): Cell[] => [...text].reverse().map((c) => { const x = isDigit(c) ? +c : 0; return { c, x, v: 0, to: x, w: 0 }; });
