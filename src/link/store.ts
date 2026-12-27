import { useSyncExternalStore } from "react";
import { Command, decode, encode, EventLine, Frame, Gains, ids, OK, Sample } from "./codec";
import { opening } from "../robot/kinematics";
import { PARAMS } from "../robot/params.gen";
import { Plan, solve } from "./path";

// Transports maintain the 200 ms heartbeat after the first numbered HB.
// The lower half of the sequence space belongs to client commands.
export interface Transport {
  name: string;
  demo: boolean;
  open(
    line: (line: string, age?: number) => void,
    lost: (message: string) => void,
    interrupted: () => void,
  ): Promise<void>;
  write(line: string): Promise<void>;
  stop(): Promise<void>;
  close(): Promise<void>;
}
export type State = {
  open: boolean;
  connecting: boolean;
  ready: boolean;
  demo: boolean;
  name: string;
  stale: boolean;
  frame?: Frame;
  failed: number[];
  unresolved: string[];
  error: string;
  event?: EventLine;
  gains?: Gains[];
  busy: string;
  progress?: number;
  stopping: boolean;
  step?: { seq: number; records: Sample[] };
};
const initial: State = {
  open: false,
  connecting: false,
  ready: false,
  demo: false,
  name: "",
  stale: true,
  failed: [],
  unresolved: [],
  error: "",
  busy: "",
  stopping: false,
};
const stand = solve({ x: 0, y: 0 });
export const targets = [stand.hip, stand.knee];
export const fresh = (f: Frame) =>
  f.joints.every(
    (j) => j.heartbeatFresh && j.encoderFresh && Number.isFinite(j.pos) && Number.isFinite(j.vel),
  );
export const confirmed = (f: Frame) =>
  f.joints.length === ids.length &&
  f.joints.every((j) => j.heartbeatFresh && j.state === 1 && j.disarm === "confirmed");
export const released = (s: State) => !!(s.open && !s.stale && !s.stopping && s.frame && confirmed(s.frame));
/** Whether the robot moves, or is about to. */
export const moving = (s: State) =>
  s.open &&
  !s.stopping &&
  (s.progress !== undefined ||
    (!!s.busy && !["x", "GAINS", "s", "?", "f"].includes(s.busy)) ||
    (!!s.frame && !["idle", "standing", "holding"].includes(s.frame.mode)));
export function gate(f: Frame, verb: string) {
  if (f.joints.some((j) => j.disarm === "pending" || j.disarm === "failed"))
    return "waiting for idle confirmation";
  if (verb === "L") {
    if (f.mode !== "idle") return "support leg and release before homing";
    return f.joints.every((j) => j.state === 1 && j.heartbeatFresh && j.encoderFresh)
      ? ""
      : "need idle joints with fresh CAN data";
  }
  if (!f.homed) return "home the leg first";
  if (!fresh(f)) return "wait for fresh joint data";
  for (const [i, j] of f.joints.entries()) {
    if (j.errors) return "check joint errors";
    if (verb !== "S" && j.state !== 8) return "need engaged joints";
    if (f.mode !== "walk") {
      if (Math.abs(j.vel) > 1.5) return "overspeed";
      if (j.pos < (i ? -2.4 : -2.58) - 0.08 || j.pos > 0.03) return "outside soft limits";
    }
  }
  // Stand only, like the firmware. Lower has to stay possible: the other way down is Stop, which drops the leg.
  if (verb === "S" && opening(f.joints[0].pos, f.joints[1].pos) > PARAMS.leg.open_angle_max_deg)
    return "leg too straight, near its dead point";
  if (verb === "S") return ["idle", "standing"].includes(f.mode) ? "" : "finish motion first";
  if (["BEGIN", "P", "COMMIT", "START", "UPDATE"].includes(verb)) {
    if (f.mode === "walk" && !f.steadyWalk) return "wait for the transition to finish";
    if ((verb === "UPDATE" && f.mode !== "walk") || (verb === "START" && f.mode !== "standing"))
      return "START from stand, UPDATE during walk";
    if (f.mode === "walk" && f.steadyWalk) return "";
  }
  if (f.mode !== "standing" || !f.standing) return "stand the leg first";
  if (["BASELINE", "GAIN", "STEP"].includes(verb)) {
    if (f.joints.some((j, i) => Math.abs(j.pos - targets[i]) > 0.01 || Math.abs(j.vel) > 0.1))
      return "wait for stand to settle";
    if (verb === "GAIN") {
      if (!f.gainsValid) return "gains unknown, send BASELINE first";
      if (f.joints.some((j) => !Number.isFinite(j.iq))) return "measured current unavailable";
    }
  }
  return "";
}
const doing: Record<string, string> = {
  L: "homing", S: "stand", R: "lowering", x: "the stop", GAINS: "the gains", BASELINE: "the gains",
  GAIN: "the gain trial", STEP: "the step test", upload: "the upload", START: "the walk", UPDATE: "the update",
};
let serial = crypto.getRandomValues(new Uint32Array(1))[0] & 0x3fffffff;
const next = () => (serial = (serial % 0x7fffffff) + 1);
type Pending = {
  verb: string;
  resolve: (r: OK) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
type Action = { seq: number; verb: string; id?: number; records: Sample[]; end?: number };
export class Link {
  private state = initial;
  private listeners = new Set<() => void>();
  private port?: Transport;
  private pending = new Map<number, Pending>();
  private action?: Action;
  private tick?: ReturnType<typeof setInterval>;
  private last = 0;
  private generation = 0;
  private faults = new Map<string, number[]>();
  private awaitingStop = false;
  private active = false;
  private awaitingFrame = false;
  private otherFaults(name: string) {
    return [...this.faults].flatMap(([source, ids]) =>
      source === name ? [] : ids.map((id) => source + " · " + (id === 1 ? "Hip" : "Knee")),
    );
  }
  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(p: Partial<State>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((fn) => fn());
  }
  clearError = () => this.set({ error: "" });
  report = (e: unknown) => this.set({ error: e instanceof Error ? e.message : String(e) });
  reason(verb: string) {
    const s = this.state;
    if (s.connecting && verb !== "x") return "Connecting…";
    if (!s.open) return "Connect a robot first";
    if (verb === "x") return "";
    if (!s.ready) return "Reconnect to start a new session";
    if (s.failed.length && verb !== "GAINS") return "Disarm failed. Cut motor power.";
    if (this.awaitingFrame) return "Wait for new telemetry";
    if (s.busy) return "Wait for " + (doing[s.busy] ?? s.busy);
    if (["GAINS", "s", "?"].includes(verb)) return "";
    if (s.stale || !s.frame || Date.now() - this.last > 300) return "Wait for fresh telemetry";
    return gate(s.frame, verb);
  }
  private cancel(reason: string) {
    this.generation++;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error(reason));
    }
    this.pending.clear();
    this.action = undefined;
    this.set({ busy: "", progress: undefined });
  }
  private invalidate(reason: string) {
    this.cancel(reason);
    this.set({ connecting: false, ready: false, error: reason, gains: undefined, step: undefined });
  }
  async connect(port: Transport) {
    if (this.port) return;
    this.port = port;
    this.active = false;
    this.awaitingFrame = false;
    this.awaitingStop = false;
    this.set({
      ...initial,
      connecting: true,
      name: port.name,
      demo: port.demo,
      frame: undefined,
      gains: undefined,
      event: undefined,
      step: undefined,
      failed: this.faults.get(port.name) ?? [],
      unresolved: this.otherFaults(port.name),
    });
    const gen = this.generation;
    try {
      await port.open(
        (line, age = 0) => {
          if (this.port === port) this.receive(line, age);
        },
        (reason) => {
          if (this.port === port) void this.disconnect(reason);
        },
        () => {
          if (this.port === port) this.markStop();
        },
      );
      if (this.port !== port) return;
      this.set({ open: true });
      this.tick = setInterval(() => {
        if (Date.now() - this.last > 300 && !this.state.stale) this.set({ stale: true });
      }, 50);
      // Native Stop can preempt open. Keep watching for disarm, without starting a session.
      if (gen !== this.generation) return;
      const reply = await this.request(["HELLO"]);
      if (gen !== this.generation) return;
      if (reply.kind !== "HELLO" || reply.version !== 2 || reply.ids.join() !== ids.join())
        throw Error("Unsupported firmware version or joint list");
      this.active = true;
      await this.request(["HB"]);
      if (gen === this.generation) this.set({ ready: true, connecting: false });
    } catch (e) {
      if (this.port !== port) return;
      if (!this.state.open) await this.disconnect(String(e));
      else if (gen === this.generation) this.invalidate((e as Error).message);
    }
  }
  async disconnect(reason = "Disconnected · check the leg") {
    const port = this.port;
    if (!port) return;
    this.port = undefined;
    clearInterval(this.tick);
    this.invalidate(reason);
    this.set({ open: false, connecting: false, stale: true });
    try {
      await port.close();
    } catch (e) {
      this.report(e);
    }
  }
  stop = () => {
    const p = this.port;
    if (!this.state.open || !p) return;
    this.awaitingStop = this.active = true;
    const sent = p.stop();
    this.resetStop();
    sent.catch((e) => {
      if (this.port === p) this.report(e);
    });
  };
  private markStop() {
    this.awaitingStop = true;
    this.active = true;
    this.resetStop();
  }
  private resetStop() {
    this.cancel("Stop requested");
    this.set({ connecting: false, ready: false, stopping: true, gains: undefined, step: undefined, stale: true });
  }
  private request(c: Command) {
    const seq = next(),
      line = encode(seq, c),
      verb = c[0],
      port = this.port!;
    if (["L", "S", "R", "START", "UPDATE", "BASELINE", "GAIN", "STEP"].includes(verb)) {
      this.action = { seq, verb, id: Number(c[1]), records: [] };
      if (verb === "STEP") this.set({ step: undefined });
      if (verb === "GAIN" || verb === "BASELINE") this.set({ gains: undefined });
    }
    return new Promise<OK>((resolve, reject) => {
      const timeout = () => {
        if (this.pending.has(seq))
          void this.disconnect("No reply to " + verb + " · reconnect and check the leg");
      };
      this.pending.set(seq, { verb, resolve, reject, timer: setTimeout(timeout, 2500) });
      port.write(line).catch((e) => {
        if (this.pending.has(seq)) void this.disconnect(String(e));
      });
    });
  }
  async command(c: Command) {
    const verb = c[0];
    if (["HELLO", "HB", "i"].includes(verb)) throw Error("Use connect or Stop");
    const why = this.reason(verb);
    if (why) throw Error(why);
    if (verb === "x") this.cancel("Motion cancelled");
    const gen = this.generation;
    if (verb === "x") this.awaitingFrame = true;
    // A read happens on its own. It must not clear an error the user has not seen.
    this.set({ busy: verb, ...(["GAINS", "s", "?", "f"].includes(verb) ? {} : { error: "" }) });
    try {
      return await this.request(c);
    } catch (e) {
      if (gen === this.generation) this.report(e);
      throw e;
    } finally {
      if (gen === this.generation && !this.action) this.set({ busy: "" });
    }
  }
  async upload(plan: Plan, update: boolean) {
    const verb = update ? "UPDATE" : "START";
    const why = plan.reason || this.reason(verb);
    if (why) throw Error(why);
    const gen = this.generation;
    this.set({ busy: "upload", progress: 0, error: "" });
    const check = () => {
      if (gen !== this.generation) throw Error("Upload cancelled");
      const s = this.state;
      if (!s.ready || s.stale || !s.frame || Date.now() - this.last > 300) throw Error("Telemetry stale");
      const problem = gate(s.frame, verb);
      if (problem) throw Error(problem);
    };
    try {
      await this.request(["BEGIN", plan.points.length, plan.ms, plan.crc]);
      for (const [i, p] of plan.points.entries()) {
        check();
        await this.request(["P", i, ...p]);
        if (gen === this.generation && i % 10 === 0)
          this.set({ progress: Math.floor((100 * (i + 1)) / plan.points.length) });
      }
      check();
      await this.request(["COMMIT"]);
      check();
      await this.request([verb]);
    } catch (e) {
      if (gen === this.generation) this.report(e);
      throw e;
    } finally {
      if (gen === this.generation) this.set({ progress: undefined, busy: this.action?.verb ?? "" });
    }
  }
  private fault(id: number) {
    const failed = [...new Set([...this.state.failed, id])];
    this.faults.set(this.state.name, failed);
    this.set({ failed });
  }
  private receive(line: string, age: number) {
    try {
      const m = decode(line);
      if (m.type === "T") {
        for (const j of m.joints)
          if (j.disarm === "failed" && !this.state.failed.includes(j.id)) this.fault(j.id);
        if (!this.active || this.awaitingStop || age > 300) return;
        this.awaitingFrame = false;
        this.last = Date.now() - age;
        const remaining = this.state.failed.filter(
          (id) =>
            !m.joints.some(
              (j) => j.id === id && j.heartbeatFresh && j.state === 1 && j.disarm === "confirmed",
            ),
        );
        if (remaining.length) this.faults.set(this.state.name, remaining);
        else this.faults.delete(this.state.name);
        if (
          this.action &&
          ["START", "UPDATE"].includes(this.action.verb) &&
          m.actionSeq === this.action.seq &&
          m.mode === "walk"
        )
          this.action = undefined;
        this.set({
          frame: m,
          stale: false,
          failed: this.faults.get(this.state.name) ?? [],
          gains: m.gainsValid ? this.state.gains : undefined,
          stopping: this.state.stopping && !confirmed(m),
          busy:
            !this.action && !this.pending.size && this.state.progress === undefined ? "" : this.state.busy,
        });
      } else if (m.type === "OK" || m.type === "ERR") {
        if (m.type === "OK" && !m.seq) {
          if (!this.awaitingStop) this.markStop();
          this.awaitingStop = false;
          return;
        }
        const p = this.pending.get(m.seq);
        if (!p) {
          if (m.type === "ERR" && !this.state.stopping) {
            if (this.state.ready) void this.disconnect(m.reason);
            else this.report(m.reason);
          }
          return;
        }
        clearTimeout(p.timer);
        this.pending.delete(m.seq);
        if (m.type === "ERR") {
          if (this.action?.seq === m.seq) this.action = undefined;
          this.report(m.reason);
          p.reject(Error(m.reason));
          return;
        }
        const kind = ["?", "s"].includes(p.verb)
          ? "STATUS"
          : p.verb === "f"
            ? "FOOT"
            : ["HELLO", "GAINS"].includes(p.verb)
              ? p.verb
              : "ack";
        if (kind !== m.kind) {
          p.reject(Error("Unexpected reply"));
          void this.disconnect("Unexpected reply");
          return;
        }
        if (m.kind === "GAINS") this.set({ gains: m.gains });
        p.resolve(m);
      } else if (m.type === "EV") {
        if (m.kind === "disarm_failed") this.fault(parseInt(m.detail));
        if (m.kind === "link") this.invalidate(m.detail);
        if (
          ["abort", "release", "revert"].includes(m.kind) &&
          m.detail !== "operator release"
        )
          this.report(m.detail);
        if (m.kind === "release" && !this.awaitingStop && this.state.progress !== undefined)
          this.cancel(m.detail);
        if (
          m.kind === "release" ||
          (m.seq === this.action?.seq && ["done", "abort", "kept", "revert", "baseline"].includes(m.kind))
        ) {
          this.awaitingFrame = true;
          const a = this.action;
          if (a?.verb === "STEP" && m.kind === "done") {
            if (m.detail === "holding stand" && a.end && a.end === a.records.length)
              this.set({ step: { seq: m.seq, records: a.records } });
            else this.report("Incomplete step recording");
          }
          this.action = undefined;
          this.set({ busy: "" });
        }
        this.set({ event: m });
      } else {
        const a = this.action;
        if (!a || a.verb !== "STEP" || m.seq !== a.seq) return;
        if (a.end !== undefined) throw Error("Invalid step replay");
        if (m.type === "END") a.end = m.count;
        else {
          if (
            a.records.length >= 2048 ||
            m.id !== a.id ||
            m.us < (a.records.at(-1)?.us ?? 0) ||
            ![m.pos, m.cmd].every(Number.isFinite)
          )
            throw Error("Invalid step record");
          a.records.push(m);
        }
      }
    } catch (e) {
      // A port can open part-way through an unsolicited telemetry line.
      if (this.active) void this.disconnect(String(e));
    }
  }
}
export const link = new Link();
export const useLink = () => useSyncExternalStore(link.subscribe, link.get);
