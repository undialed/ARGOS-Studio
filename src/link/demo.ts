import { Frame, Mode, real, uint } from "./codec";
import { gate, targets, Transport } from "./store";
import { at, crc32, solve, validate } from "./path";
import { lerp, P } from "../gait/path";
import { crankRad, legFK, thighRad } from "../robot/kinematics";

type Walk = { points: P[]; ms: number; start: number };
type Stage = { points: P[]; ms: number; n: number; crc: number; bytes: string };
const rest = [-1.5101, -1.044];
const defaults = [20, 0.25, 0.5];
const smooth = (v: number) => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};
const num = (v: number) => (Number.isFinite(v) ? String(v) : "nan");

// Virtual bench. All distances and admission checks use the commissioned leg.
// Timing, disturbance and second-order response are illustrative, not drive estimates.
export class Demo implements Transport {
  readonly name = "Demo";
  readonly demo = true;
  pauseHeartbeat = false;
  private send: (line: string) => void = () => {};
  private lost: (reason: string) => void = () => {};
  private timer?: ReturnType<typeof setInterval>;
  private now = 0;
  private last = 0;
  private hb = false;
  private session = false;
  private mode: Mode = "idle";
  private seq = 0;
  private start = 0;
  private homed = false;
  private staleId = 0;
  private failed = 0;
  private disarmAt = -1;
  private confirmedSince = -1;
  private status: Frame["joints"][number]["disarm"][] = ["none", "none"];
  private pos = [...rest];
  private from = [...rest];
  private vel = [0, 0];
  private cmd = [NaN, NaN];
  private stage?: Stage;
  private ready?: Stage;
  private walk?: Walk;
  private old?: Walk;
  private easing?: number;
  private valid = false;
  private gains = [defaults, defaults];
  private candidate?: number[];
  private selected = 0;
  private delta = 0;
  private trace: string[] = [];
  private recordingAt = 0;
  private watch: number[] = [];
  private baseline?: number[];
  private started = 0;
  private nextHB = 0;
  private heartbeatSeq = 0x80000000;
  async open(line: typeof this.send, lost: typeof this.lost) {
    this.send = line;
    this.lost = lost;
    if (!this.started) this.started = Date.now() - this.now;
    this.now = Date.now() - this.started;
    this.timer = setInterval(() => this.tick(), 20);
  }
  async close() {
    clearInterval(this.timer);
    this.ease("operator stop");
    this.session = false;
    this.hb = false;
  }
  unplug() {
    clearInterval(this.timer);
    this.lost("Demo unplugged");
  }
  stale(id: number) {
    this.staleId = id;
  }
  failDisarm(id: number) {
    this.failed = id;
  }
  async stop() {
    this.session = this.hb = false;
    this.release("operator release");
    this.send("OK 0");
  }
  private event(kind: string, detail: string) {
    this.send(["EV", this.seq, kind, detail].join(" "));
  }
  private setMode(mode: Mode) {
    this.from = [...this.pos];
    this.mode = mode;
    this.start = this.now;
  }
  private clear() {
    this.stage = this.ready = undefined;
    this.trace = [];
  }
  private disarm() {
    if (this.disarmAt >= 0 && this.status.some((d) => d === "pending" || d === "failed")) return;
    this.status = ["pending", "pending"];
    this.disarmAt = this.now;
    this.confirmedSince = -1;
    this.cmd = [NaN, NaN];
  }
  private release(reason: string) {
    this.clear();
    if (this.candidate) this.revert("gain watch interrupted");
    if (this.baseline) {
      this.valid = false;
      this.baseline = undefined;
      this.event("abort", "baseline interrupted");
    }
    this.setMode("idle");
    this.disarm();
    this.event("release", reason);
  }
  private revert(reason: string) {
    this.candidate = undefined;
    this.setMode("standing");
    this.event("revert", reason);
  }
  private ease(reason: string) {
    this.clear();
    if (this.baseline) {
      this.baseline = undefined;
      this.valid = false;
      this.event("abort", "baseline interrupted");
    }
    switch (this.mode) {
      case "walk":
        if (this.easing === undefined) {
          this.easing = this.now;
          this.event("stop", "easing to stand");
        }
        break;
      case "home":
        this.setMode("holding");
        this.cmd = [...this.pos];
        this.event("abort", reason);
        break;
      case "test":
        this.setMode("standing");
        this.event("abort", reason);
        break;
      case "lower":
        if (this.disarmAt < 0) {
          this.setMode("stand");
          this.event("stop", reason);
        }
        break;
      case "watch":
        this.revert(reason);
    }
  }
  private frame(): Frame {
    const mode = this.mode;
    return {
      type: "T",
      ms: this.now >>> 0,
      mode,
      homed: this.homed,
      standing: ["standing", "watch"].includes(mode),
      actionSeq: this.seq,
      steadyWalk: mode === "walk" && this.easing === undefined && this.now - this.start >= 2000,
      gainsValid: this.valid && !this.baseline,
      overruns: 0,
      joints: this.pos.map((pos, i) => {
        const good = this.staleId !== i + 1;
        return {
          id: i + 1,
          state: this.status[i] === "confirmed" || (mode === "idle" && this.status[i] === "none") ? 1 : 8,
          errors: 0,
          cmd: this.cmd[i],
          pos: good ? pos : NaN,
          vel: good ? this.vel[i] : NaN,
          iq: good ? 0 : NaN,
          busV: good ? 24 : NaN,
          heartbeatFresh: good,
          encoderFresh: good,
          disarm: this.status[i],
        };
      }),
    };
  }
  private emit() {
    const f = this.frame();
    this.send(
      [
        "T",
        f.ms,
        f.mode,
        +f.homed,
        +f.standing,
        f.actionSeq,
        +f.steadyWalk,
        +f.gainsValid,
        0,
        ...f.joints.flatMap((j) => [
          j.id,
          j.state,
          j.errors,
          ...[j.cmd, j.pos, j.vel, j.iq, j.busV].map(num),
          +j.heartbeatFresh,
          +j.encoderFresh,
          j.disarm,
        ]),
      ].join(" "),
    );
  }
  private sampleStep(t: number) {
    const i = this.selected,
      [p, v, integ] = this.gains[i];
    const w = 35 * Math.sqrt(p / 20),
      z = (0.72 * Math.sqrt(v / 0.25)) / (1 + integ * 0.1);
    for (; this.recordingAt <= Math.min(1200, t); this.recordingAt += 4) {
      const ms = this.recordingAt;
      const target = targets[i] + (ms >= 200 && ms < 700 ? this.delta : 0);
      this.cmd[i] = target;
      this.vel[i] += 0.004 * (w * w * (target - this.pos[i]) - 2 * z * w * this.vel[i]);
      this.pos[i] += 0.004 * this.vel[i];
      this.trace.push(["D", this.seq, i + 1, ms * 1000, target, this.pos[i]].join(" "));
    }
    if (t >= 1200) {
      for (const line of this.trace) this.send(line);
      this.send("END " + this.seq + " " + this.trace.length);
      this.trace = [];
      this.setMode("standing");
      this.event("done", "holding stand");
    }
  }
  private tick() {
    this.now = Date.now() - this.started;
    if (this.session && this.now - this.last > 1000) {
      this.session = this.hb = false;
      this.ease("heartbeat lost");
      this.send("EV 0 link heartbeat lost");
    }
    if (this.hb && !this.pauseHeartbeat && this.now >= this.nextHB)
      void this.write(++this.heartbeatSeq + " HB");
    if (this.staleId) {
      this.valid = this.homed = false;
      if (this.mode !== "idle") this.release("stale encoder");
    }
    if (this.disarmAt >= 0) {
      this.status.forEach((d, i) => {
        if (this.failed === i + 1 || this.staleId === i + 1) {
          if (this.now - this.disarmAt >= 600 && d !== "failed") {
            this.status[i] = "failed";
            this.event("disarm_failed", i + 1 + " IDLE unconfirmed, still retrying");
          }
        } else if (d !== "confirmed") {
          this.status[i] = "confirmed";
          this.event("confirmed", String(i + 1));
        }
      });
      if (!this.status.every((d) => d === "confirmed")) this.confirmedSince = -1;
      else if (this.confirmedSince < 0) this.confirmedSince = this.now;
    }
    const t = this.now - this.start;
    const before = this.pos.slice();
    if (this.baseline) {
      this.gains = [this.baseline, this.baseline];
      this.valid = true;
      this.baseline = undefined;
      this.event("baseline", "both live only");
    }
    switch (this.mode) {
      case "home": {
        const hip = t < 4300,
          i = hip ? 0 : 1;
        this.pos[i] = this.from[i] * (1 - smooth((hip ? t : t - 4300) / (hip ? 3800 : 2600)));
        if ((hip && t >= 3800) || (!hip && t >= 6900)) this.pos[i] = -0.05;
        this.cmd = [...this.pos];
        this.cmd[i] = NaN;
        if (t >= 7400) {
          this.homed = true;
          this.setMode("stand");
        }
        break;
      }
      case "stand":
      case "lower": {
        const lower = this.mode === "lower";
        if (this.disarmAt < 0) {
          this.cmd = [...(lower ? rest : targets)];
          this.pos = this.cmd.map((q, i) => this.from[i] + (q - this.from[i]) * smooth(t / 1600));
          if (t >= 1600) {
            if (lower) this.disarm();
            else {
              this.setMode("standing");
              this.event("done", "holding stand");
            }
          }
        } else if (this.confirmedSince >= 0 && this.now - this.confirmedSince >= 800) {
          this.setMode("idle");
          this.event("done", "resting on support");
        }
        break;
      }
      case "walk": {
        const sample = (w: Walk) => at(w.points, w.ms, this.now - w.start);
        const zero = { x: 0, y: 0 };
        let foot = lerp(this.old ? sample(this.old) : zero, sample(this.walk!), smooth(t / 2000));
        if (this.easing !== undefined) {
          foot = lerp(foot, zero, smooth((this.now - this.easing) / 2000));
          if (this.now - this.easing >= 2500) {
            this.setMode("standing");
            this.event("done", "holding stand");
          }
        }
        const q = solve(foot);
        if (q.status !== "ok") {
          this.release("foot out of reach");
          break;
        }
        this.cmd = [q.hip, q.knee];
        this.pos = this.cmd.map((x, i) => x * 0.82 + before[i] * 0.18);
        break;
      }
      case "watch": {
        const [p, v, k] = this.candidate!;
        const disturbance = 0.02 * (p / 20) * (0.25 / v) * (1 + k) * Math.sin(t / 23);
        this.pos[this.selected] = targets[this.selected] + disturbance * 0.006;
        this.watch.push(((this.pos[this.selected] - before[this.selected]) / 0.02) ** 2);
        if (this.watch.length > 20) this.watch.shift();
        if (this.watch.length === 20 && Math.sqrt(this.watch.reduce((x, y) => x + y, 0) / 20) > 0.3)
          this.revert("velocity RMS above 0.3 turns/s");
        else if (t >= 3000) {
          this.gains[this.selected] = this.candidate!;
          this.candidate = undefined;
          this.setMode("standing");
          this.event("kept", "live only");
        }
        break;
      }
      case "test":
        this.sampleStep(t);
        this.emit();
        return;
      case "standing":
        this.pos = [...targets];
        this.cmd = [...targets];
        break;
    }
    this.vel = this.pos.map((p, i) => (p - before[i]) / 0.02);
    this.emit();
  }
  async write(line: string) {
    if (line.includes("!")) return this.stop();
    const [s, v, ...a] = line.trim().split(/ +/),
      seq = +s;
    const ok = (payload = "") => this.send("OK " + seq + (payload ? " " + payload : ""));
    const err = (why: string) => this.send("ERR " + (uint(s) ? seq : 0) + " " + why);
    if (!uint(s) || !seq || !v || a.length > 24 || line.length > 255 || /[^ -~]/.test(line))
      return err("malformed or overlong line");
    const is = (verb: string, n = 0) => v === verb && a.length === n;
    if (is("HELLO")) {
      this.ease("session replaced");
      this.session = true;
      this.hb = false;
      this.last = this.now;
      return ok("HELLO 2 2 1 2");
    }
    if (is("x")) {
      this.ease("operator stop");
      return ok();
    }
    if (is("i")) {
      this.release("operator release");
      return ok();
    }
    if (!this.session) return err("send HELLO first");
    if (is("HB")) {
      this.hb = true;
      this.last = this.now;
      this.nextHB = this.now + 200;
      return ok();
    }
    const f = this.frame();
    if (is("GAINS"))
      return ok(
        "GAINS " +
          this.gains.map((g, i) => i + 1 + (f.gainsValid ? " 1 " + g.join(" ") : " 0 nan nan nan")).join(" "),
      );
    if (is("s") || is("?")) return ok(["STATUS", this.mode, +this.homed, +this.homed, +this.homed].join(" "));
    if (is("f")) {
      const p = legFK(thighRad(this.pos[0]), crankRad(this.pos[1]));
      return !this.homed || !p
        ? err("foot position unknown, check homing")
        : ok("FOOT " + p.x * 1000 + " " + p.y * 1000);
    }
    if (!this.hb) return err("send HB first");
    if (this.baseline) return err("gain write pending");
    const why = gate(f, v);
    if (why) return err(why);
    if (is("L") || is("S") || is("R")) {
      this.seq = seq;
      if (v === "L") {
        this.homed = false;
        this.pos = [...rest];
      }
      if (v !== "S") this.clear();
      this.disarmAt = -1;
      this.status = ["none", "none"];
      this.setMode(v === "L" ? "home" : v === "S" ? "stand" : "lower");
      return ok();
    }
    if (is("BEGIN", 3)) {
      this.clear();
      const [n, ms, crc] = a.map(Number);
      if (!a.every(uint) || n < 3 || n > 2501 || ms < 400 || ms > 5000)
        return err("need 3..2501 points, 400..5000 ms and decimal CRC32");
      this.stage = { n, ms, crc, points: [], bytes: a[0] + " " + a[1] + "\n" };
      return ok();
    }
    const stage = this.stage;
    if (is("P", 3)) {
      if (!stage || !uint(a[0]) || +a[0] !== stage.points.length || +a[0] >= stage.n)
        return err("expected next point in order");
      if (!real(a[1]) || !real(a[2])) return err("need finite decimal coordinates");
      stage.points.push({ x: +a[1], y: +a[2] });
      stage.bytes += a[1] + " " + a[2] + "\n";
      return ok();
    }
    if (is("COMMIT")) {
      if (!stage || stage.points.length !== stage.n) return err("incomplete path");
      this.stage = undefined;
      if (crc32(stage.bytes) !== stage.crc) return err("path checksum mismatch");
      const reason = validate(stage.points, stage.ms);
      if (reason) return err(reason);
      this.ready = stage;
      return ok();
    }
    if (is("START") || is("UPDATE")) {
      if (!this.ready) return err("commit a valid path first");
      this.old = v === "UPDATE" ? this.walk : undefined;
      const phase = this.old ? ((this.now - this.old.start) % this.old.ms) / this.old.ms : 0;
      this.walk = { ...this.ready, start: this.now - phase * this.ready.ms };
      this.ready = undefined;
      this.easing = undefined;
      this.seq = seq;
      this.setMode("walk");
      return ok();
    }
    if (is("GAIN", 4) || is("BASELINE", 3) || is("STEP", 2)) {
      if (v !== "BASELINE" && (!uint(a[0]) || ![1, 2].includes(+a[0]))) return err("unknown joint");
      this.selected = +a[0] - 1;
      if (v === "STEP") {
        const d = +a[1];
        if (!real(a[1]) || Math.abs(d) > 0.025 || Math.abs(d) < 0.001)
          return err("need a step of 0.001..0.025 turns in either direction inside limits");
        this.delta = d;
        this.recordingAt = 0;
        this.setMode("test");
      } else {
        const g = a.slice(-3).map(Number),
          [p, w, k] = g;
        if (!a.every(real) || p <= 0 || p > 100 || w <= 0 || w > 1 || k < 0 || k > 10 * w)
          return err("need 0 < pos <= 100, 0 < vel <= 1 and 0 <= vel_int <= 10 times vel");
        if (v === "BASELINE") this.baseline = g;
        else {
          this.candidate = g;
          this.watch = [];
          this.setMode("watch");
        }
      }
      this.seq = seq;
      return ok();
    }
    err("unknown command or wrong argument count");
  }
}
