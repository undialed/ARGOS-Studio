// What a push did: how far the body leaned and when it was calm again.
export type Push = { peak: number; time: number | null; fell: boolean };
const CALM = 1; // degrees over the lean it had before
const HOLD = 0.5; // s it has to stay calm
export class Recovery {
  result?: Push;
  previous?: Push;
  private at?: number;
  private usual = 0;
  private quiet?: number;
  private before: [number, number][] = [];
  /** The last push has not settled yet. */
  get waiting() { return this.at !== undefined; }
  push(t: number) {
    if (this.result) this.previous = this.result;
    this.usual = Math.max(0, ...this.before.map((b) => b[1]));
    this.at = t;
    this.quiet = undefined;
    this.result = { peak: 0, time: null, fell: false };
  }
  clear() {
    this.at = this.quiet = undefined;
    this.before = [];
  }
  add(t: number, lean: number, fell: boolean) {
    if (this.at === undefined) {
      this.before.push([t, lean]);
      while (this.before[0][0] < t - 2) this.before.shift();
      return;
    }
    const r = this.result!;
    r.peak = Math.max(r.peak, lean);
    if (fell) {
      r.fell = true;
      this.clear();
    } else if (lean > this.usual + CALM) this.quiet = undefined;
    else {
      // The push itself takes a moment to show.
      if (t - this.at > 0.1) this.quiet ??= t;
      if (this.quiet !== undefined && t - this.quiet >= HOLD) {
        r.time = r.peak > this.usual + CALM ? this.quiet - this.at : 0;
        this.clear();
      }
    }
  }
}
