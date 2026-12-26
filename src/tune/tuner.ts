// Gains, step runs and their history. Lives outside the view so a result that
// arrives while another workspace is open is not lost.
import { useSyncExternalStore } from "react";
import { decimal, EventLine, real } from "../link/codec";
import { Link, link } from "../link/store";
import { measure, Metrics, Point } from "./metrics";

export type Set3 = { pos: number; vel: number; velInt: number };
export type Draft = { pos: string; vel: string; velInt: string };
// Saved on both S1s since 2026-12-04. A record from the bench notes: CAN cannot read gains back.
export const SAVED: Set3 = { pos: 20, vel: 0.25, velInt: 0.5 };
export type Run = {
  id: number; // also the time it was recorded
  joint: 1 | 2;
  delta: number;
  demo: boolean;
  gains?: Set3;
  records: Point[];
  metrics: Metrics | null;
};
export type Outcome = { kind: "kept" | "revert" | "abort"; joint: 1 | 2; detail: string };
type State = {
  joint: 1 | 2;
  size: string; // step size as typed, in turns. Kept here so a running test still shows what was sent.
  drafts: [Draft?, Draft?];
  live?: [Set3, Set3];
  outcome?: Outcome;
  runs: Run[]; // newest first
  selected?: number;
  compare?: number;
};
const KEY = "argos.tune.runs", KEEP = 20;
export const text = (g: Set3): Draft => ({ pos: decimal(g.pos), vel: decimal(g.vel), velInt: decimal(g.velInt) });

/** Same bounds as the firmware. Empty when fine. */
export function problem(d: Draft) {
  if (![d.pos, d.vel, d.velInt].every(real)) return "Enter a plain number for every gain";
  const [p, v, i] = [+d.pos, +d.vel, +d.velInt];
  if (p <= 0 || p > 100) return "Position gain must be above 0, up to 100";
  if (v <= 0 || v > 1) return "Velocity gain must be above 0, up to 1";
  if (i < 0 || i > 10 * v) return "Integrator must be 0 to 10 times the velocity gain";
  return "";
}

function load(): Run[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Run[];
    return list
      .filter((r) => (r.joint === 1 || r.joint === 2) && Number.isFinite(r.id) && Number.isFinite(r.delta) &&
        r.records.every((p) => [p.us, p.cmd, p.pos].every(Number.isFinite)) &&
        (!r.gains || [r.gains.pos, r.gains.vel, r.gains.velInt].every(Number.isFinite)))
      .map((r) => ({ ...r, metrics: measure(r.records) }));
  } catch {
    return [];
  }
}

export class Tuner {
  private state: State = { joint: 1, size: "0.01", drafts: [undefined, undefined], runs: load() };
  private listeners = new Set<() => void>();
  private open = false;
  private asked = 0;
  private event: EventLine | undefined;
  private recorded: ReturnType<Link["get"]>["step"];
  private pending?: Omit<Run, "id" | "records" | "metrics"> & { seq: number };
  private trial?: { seq: number; joint: 1 | 2; gains: Set3 };
  private link: Link;
  constructor(link: Link) {
    this.link = link;
    this.event = link.get().event;
    this.recorded = link.get().step;
    this.pick(1);
    link.subscribe(() => this.follow());
  }
  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private set(p: Partial<State>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((fn) => fn());
  }
  /** Gains are only queried while Tune is on screen. */
  watch(on: boolean) {
    this.open = on;
    this.asked = 0;
    if (on) this.follow();
  }
  pick(joint: 1 | 2) {
    const mine = this.state.runs.filter((r) => r.joint === joint);
    this.set({ joint, selected: mine[0]?.id, compare: mine[1]?.id });
  }
  resize(size: string) {
    this.set({ size });
  }
  select(id: number) {
    const mine = this.state.runs.filter((r) => r.joint === this.state.joint);
    const older = mine[mine.findIndex((r) => r.id === id) + 1]?.id;
    this.set({ selected: id, compare: older });
  }
  against(id: number) {
    this.set({ compare: this.state.compare === id ? undefined : id });
  }
  edit(d?: Draft) {
    const drafts: State["drafts"] = [...this.state.drafts];
    drafts[this.state.joint - 1] = d;
    this.set({ drafts, outcome: undefined });
  }
  use(run: Run) {
    if (run.gains) this.edit(text(run.gains));
  }
  /** What the fields show: the edit, else the live gains. */
  draft(): Draft {
    const i = this.state.joint - 1;
    return this.state.drafts[i] ?? text(this.state.live?.[i] ?? SAVED);
  }
  applyReason() {
    const why = this.link.reason("GAIN");
    if (why) return why;
    const live = this.link.get().gains && this.state.live?.[this.state.joint - 1], d = this.draft();
    if (!live) return "Reading gains";
    if (problem(d)) return problem(d);
    return +d.pos === live.pos && +d.vel === live.vel && +d.velInt === live.velInt ? "These gains are already live" : "";
  }
  stepReason(delta: string) {
    if (!real(delta) || Math.abs(+delta) < 0.001 || Math.abs(+delta) > 0.025)
      return "Use a step of 0.001 to 0.025 turns, either way";
    const s = this.link.get();
    return this.link.reason("STEP") || (s.frame?.gainsValid && !s.gains ? "Reading gains" : "");
  }
  async baseline() {
    this.set({ outcome: undefined });
    await this.link.command(["BASELINE", SAVED.pos, SAVED.vel, SAVED.velInt]);
  }
  async apply() {
    const why = this.applyReason();
    if (why) throw Error(why);
    const joint = this.state.joint, d = this.draft();
    this.set({ outcome: undefined });
    const ok = await this.link.command(["GAIN", joint, +d.pos, +d.vel, +d.velInt]);
    this.trial = { seq: ok.seq, joint, gains: { pos: +d.pos, vel: +d.vel, velInt: +d.velInt } };
  }
  async step(delta: number) {
    const why = this.stepReason(decimal(delta));
    if (why) throw Error(why);
    const { joint, live } = this.state, s = this.link.get();
    const gains = s.gains ? live?.[joint - 1] : undefined, demo = s.demo;
    const ok = await this.link.command(["STEP", joint, delta]);
    this.pending = { seq: ok.seq, joint, delta, demo, gains };
  }
  private record(records: Point[]) {
    const { seq: _, ...meta } = this.pending!;
    const id = Math.max(Date.now(), (this.state.runs[0]?.id ?? 0) + 1);
    const compact = records.map(({ us, cmd, pos }) => ({ us, cmd, pos }));
    const runs = [{ ...meta, id, records: compact, metrics: measure(compact) }, ...this.state.runs].slice(0, KEEP);
    this.set({ runs });
    if (meta.joint === this.state.joint) this.select(id);
    try {
      localStorage.setItem(KEY, JSON.stringify(runs));
    } catch {
      // No storage or it is full. The runs stay available until the app closes.
    }
  }
  private follow() {
    const s = this.link.get();
    if (!s.ready) {
      this.trial = this.pending = undefined;
      if (this.state.outcome) this.set({ outcome: undefined }); // it was about a drive we no longer hear
    }
    if (s.step !== this.recorded) {
      this.recorded = s.step;
      if (s.step && s.step.seq === this.pending?.seq) this.record(s.step.records);
    }
    if (s.event !== this.event) {
      this.event = s.event;
      const e = s.event;
      if (e && this.trial && (e.seq === this.trial.seq || e.kind === "release") && ["kept", "revert", "abort", "release"].includes(e.kind)) {
        const { joint, gains } = this.trial;
        // A fault releases the leg first and restores the gains after, so keep listening for that.
        if (e.kind === "kept" || e.kind === "revert") this.trial = undefined;
        const kind = e.kind === "kept" ? "kept" : e.kind === "revert" ? "revert" : "abort";
        const drafts: State["drafts"] = [...this.state.drafts];
        let live = this.state.live;
        if (kind === "kept") {
          drafts[joint - 1] = undefined;
          if (live) live = joint === 1 ? [gains, live[1]] : [live[0], gains]; // until the next readout confirms it
        }
        this.set({ outcome: { kind, joint, detail: e.detail }, drafts, live });
      }
    }
    if (s.gains?.every((g) => g.valid)) {
      // The firmware holds 32-bit floats: 0.3 comes back as 0.300000012.
      const near = (v: number) => Number(v.toPrecision(6));
      const live = s.gains.map((g) => ({ pos: near(g.pos), vel: near(g.vel), velInt: near(g.velInt) })) as [Set3, Set3];
      if (JSON.stringify(live) !== JSON.stringify(this.state.live)) this.set({ live });
    } else if (this.state.live && (!s.ready || (!s.busy && !s.frame?.gainsValid))) this.set({ live: undefined });
    const now = Date.now();
    if (this.open && !s.gains && s.frame?.gainsValid && !this.link.reason("GAINS") && now - this.asked > 1000) {
      this.asked = now;
      // Not inside the store's own update.
      queueMicrotask(() => {
        if (!this.link.reason("GAINS")) void this.link.command(["GAINS"]).catch(() => {});
      });
    }
  }
}
export const tuner = new Tuner(link);
export const useTuner = () => useSyncExternalStore(tuner.subscribe, tuner.get);

export function csv(run: Run) {
  const g = run.gains, m = run.metrics;
  return [
    `# ARGOS step test, ${run.joint === 1 ? "hip" : "knee"}, ${new Date(run.id).toISOString()}${run.demo ? ", DEMO DATA" : ""}`,
    `# gains (live, not saved on the drive): ${g ? `pos ${g.pos}, vel ${g.vel}, vel_int ${g.velInt}` : "unknown"}`,
    m ? `# overshoot ${m.overshoot.toFixed(1)} %, rise ${m.rise?.toFixed(0) ?? "not reached"} ms, settle ${m.settle?.toFixed(0) ?? "not reached"} ms, RMS error ${m.error.toFixed(5)} turns` : "# not measurable",
    "time_us,command_turns,measured_turns",
    ...run.records.map((r) => `${r.us},${r.cmd},${r.pos}`),
  ].join("\n") + "\n";
}
