import { Range } from "../ui/Range";
import { Roll } from "../ui/Roll";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Flame, Info, ListVideo, Move3d, Pause, Play, RotateCcw, TriangleAlert, Turtle } from "../ui/icons";
import load, { MainModule } from "@mujoco/mujoco";
import wasm from "@mujoco/mujoco/mujoco.wasm?url";
import { checkPath } from "../gait/check";
import type { GaitPath } from "../gait/path";
import { STAND } from "../robot/kinematics";
import { PARAMS } from "../robot/params.gen";
import { IconBtn, InfoDot, More, TipWrap, useOpen } from "../ui/Tip";
import type { Ground } from "../view3d/model";
import { RobotView } from "../view3d/RobotView";
import { hips, STEP } from "./model";
import { Recovery } from "./recovery";
import { Move, Player } from "./sequence";
import { useProgram } from "./program";
import { FIRST, SequencePanel } from "./SequencePanel";
import { DEFAULTS, load as recall, RANGE, save, Settings, stepTime } from "./settings";
import { BALANCE, forward, Pattern, Reading, ROBOT, Sim } from "./sim";
import "./sim.css";

const icon = { size: 18, strokeWidth: 1.5, "aria-hidden": true } as const;
// The physics engine is 6 MB, so it loads once and stays.
let engine: Promise<MainModule> | undefined;
const start = () => (engine ??= load({ locateFile: () => wasm }).catch((e) => { engine = undefined; throw e; }));
const REST = PARAMS.sim.foot_radius - STAND.y;
const SPAN = 6; // s of lean shown

function Slide({ name, tip, range, value, set, show = String }: {
  name: string; tip?: string; range: readonly [number, number, number]; value: number; set: (v: number) => void; show?: (v: number) => string;
}) {
  const [lo, hi, step] = range, label = <span>{name}</span>;
  return (
    <div className="sim-slide">
      {tip ? <TipWrap tip={tip}>{label}</TipWrap> : label}
      <span className="num"><Roll>{show(value)}</Roll></span>
      <Range aria-label={name} aria-valuetext={show(value)} min={lo} max={hi} step={step} value={value} onChange={(e) => set(+e.target.value)} />
    </div>
  );
}

/** Lean over the last seconds. Raw values, newest at the right. */
function Trace({ points, now }: { points: { t: number; lean: number; push: boolean }[]; now: number }) {
  const W = 1000, H = 48, top = Math.max(10, ...points.map((p) => p.lean));
  const X = (t: number) => W - ((now - t) / SPAN) * W, Y = (v: number) => H - (v / top) * (H - 4);
  return (
    <div className="sim-trace">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Body lean over the last 6 seconds">
        {points.filter((p) => p.push).map((p) => <line key={p.t} x1={X(p.t)} x2={X(p.t)} y1="0" y2={H} stroke="var(--ink)" vectorEffect="non-scaling-stroke" />)}
        <path d={points.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.lean).toFixed(1)}`).join("")} fill="none" stroke="var(--capstan)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <small className="num">{top.toFixed(0)}°</small>
    </div>
  );
}

type Shown = { r: Reading; origin: Reading["position"]; trace: { t: number; lean: number; push: boolean }[]; slip: number; speed: number; recovery: Recovery; move: Move | null; at: number };
export function SimView({ gait }: { gait: GaitPath }) {
  const [s, setS] = useState<Settings>(recall);
  const [paused, setPaused] = useState(false), [slow, setSlow] = useState(false);
  const [writing, setWriting] = useOpen("sim-sequence"), [ended, setEnded] = useState("");
  const [controls, setControls] = useOpen("sim-controls");
  const [shown, setShown] = useState<Shown>(), [error, setError] = useState("");
  const mine = useMemo(() => ({ ...gait, stepTime: stepTime(s, gait.stepTime) }), [gait, s.tempo, s.tempoOver]);
  const check = useMemo(() => checkPath(mine), [mine]);
  const program = useProgram(writing, FIRST, mine, s, setS), [burning, setBurning] = useState("");
  const live = useRef({ tweaked: null as Move[] | null, s, mine, paused, slow, pushed: null as number | { newton: number; way: readonly [number, number] } | null, reset: false, moves: null as Move[] | null, stop: false });
  Object.assign(live.current, { s, mine, paused, slow });
  useEffect(() => save(s), [s]);
  useEffect(() => { if (!program.problem) live.current.tweaked = program.moves; }, [program.moves]);
  useEffect(() => setBurning(""), [program.changes]);

  useEffect(() => {
    let gone = false, raf = 0, sim: Sim | undefined, mj: MainModule;
    let built = "", fed: unknown[] = [], last = 0, debt = 0, origin: Reading["position"] = [0, 0, 0];
    let trace: Shown["trace"] = [], slip = 0, speed = 0, player: Player | null = null, list: Move[] = [];
    const recovery = new Recovery();
    const frame = (now: number) => {
      if (gone) return;
      raf = requestAnimationFrame(frame);
      try {
        const c = live.current, key = JSON.stringify([c.s.robot, c.s.world.slope]);
        const fresh = key !== built || c.reset;
        // Another slope or robot is a new simulation, so the program starts over in it.
        if (player && key !== built && !c.stop && !c.reset) c.moves ??= c.tweaked ?? list;
        if (player && c.tweaked) { player.swap(sim!, c.tweaked); list = c.tweaked; }
        c.tweaked = null;
        if (key !== built) {
          sim?.dispose();
          sim = undefined;
          sim = new Sim(mj, { ...c.s.robot }, { ...c.s.world });
          built = key;
          fed = [];
        }
        const robot = sim!;
        if (player && (c.stop || c.reset || fresh)) {
          robot.rest();
          player = null;
          fed = [];
        }
        c.stop = false;
        robot.balance = c.s.balance;
        if (c.reset || fresh) {
          robot.reset();
          c.reset = false;
          trace = [];
          slip = speed = debt = 0;
          recovery.clear();
          origin = robot.read().position;
        }
        if (c.moves) { player = new Player(c.moves); list = c.moves; c.moves = null; }
        if (!player && (fed[0] !== c.mine || fed[1] !== c.s.pattern)) {
          if (robot.gait(c.mine, c.s.pattern)) robot.gait(c.mine, "stand");
          fed = [c.mine, c.s.pattern];
        }
        if (robot.world.friction !== c.s.world.friction) robot.friction(c.s.world.friction);
        let push = false;
        if (c.pushed !== null) {
          if (typeof c.pushed === "number") robot.push(c.s.push, c.pushed);
          else robot.shove(c.pushed.newton, c.pushed.way);
          recovery.push(robot.read().time);
          c.pushed = null;
          push = true;
        }
        // Real time, but never try to catch up after the window was hidden or busy.
        debt = c.paused ? 0 : debt + Math.min(0.05, (now - last) / 1000 || 0) * (c.slow ? 0.2 : 1);
        last = now;
        const steps = Math.floor(debt / STEP);
        debt -= steps * STEP;
        for (let i = 0; i < steps; i++) { player?.step(robot); robot.step(); }
        const r = robot.read(), dt = steps * STEP;
        const move = player?.move ?? null;
        if (player && (r.fell || player.done)) {
          setEnded(r.fell ? `Fell over on line ${move?.line}` : `Done. ${Math.round(Math.hypot(r.position[0] - origin[0], r.position[2] - origin[2]) * 1000)} mm from the start`);
          player = null;
          fed = [];
        }
        if (steps || fresh || push) {
          const k = Math.min(1, dt / 0.6);
          slip += k * ((r.slip.some(Boolean) ? 1 : 0) - slip);
          speed += k * (r.speed - speed);
          recovery.add(r.time, r.tilt, r.fell);
          trace.push({ t: r.time, lean: r.tilt, push });
          while (trace[0].t < r.time - SPAN) trace.shift();
          setShown({ r, origin, trace, slip, speed, recovery, move: player ? player.move : null, at: player?.index ?? 0 });
        }
      } catch (e) {
        gone = true;
        setError((e as Error).message);
      }
    };
    start().then((m) => {
      if (gone) return;
      mj = m;
      raf = requestAnimationFrame(frame);
    }, (e) => !gone && setError((e as Error).message));
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      sim?.dispose();
    };
  }, []);

  const set = (p: Partial<Settings>) => setS((x) => ({ ...x, ...p }));
  const balance = (p: Partial<Settings["balance"]>) => setS((x) => ({ ...x, balance: { ...x.balance, ...p } }));
  const world = (p: Partial<Settings["world"]>) => setS((x) => ({ ...x, world: { ...x.world, ...p } }));
  const robot = (p: Partial<Settings["robot"]>) => setS((x) => ({ ...x, robot: { ...x.robot, ...p } }));
  const reset = () => { live.current.reset = true; setPaused(false); };
  /** Moves always start from a fresh stand, so a sequence plays the same way every time. */
  const play = (moves: Move[]) => { live.current.moves = moves; setEnded(""); reset(); };
  const stop = () => { live.current.stop = true; live.current.moves = null; setEnded(""); };
  const push = (angle: number) => { live.current.pushed = angle; setPaused(false); };

  /** Letting go of the robot pushes it that way. The slider keeps the force, so an arrow can repeat it. */
  const pull = (newton: number, way: readonly [number, number]) => { set({ push: newton }); live.current.pushed = { newton, way }; setPaused(false); };

  const r = shown?.r, move = shown?.move ?? null, walk = move?.kind === "gait" ? move.path : move || s.pattern === "stand" || !check.ok ? null : mine, moving = !!walk;
  const slope = (s.world.slope * Math.PI) / 180;
  const mounts = useMemo(() => hips(s.robot), [s.robot]);
  let position: [number, number, number] | undefined, ground: Ground | undefined;
  if (r) {
    const [x, y, z] = r.position, floor = -x * Math.tan(slope); // ground height under the body
    position = [0, y - floor - REST, 0];
    ground = {
      slope, height: -REST, offset: [x, z], push: r.pushing,
      feet: r.feet.map((f) => [f[0] - x, f[1] - floor - REST - PARAMS.sim.foot_radius, f[2] - z] as const),
    };
  }
  const asked = walk ? forward(walk) : 0;
  const problems = r ? [
    r.fell && "Fell over",
    !r.fell && r.blocked && "A leg is at the end of its reach",
    !r.fell && r.load > 0.99 && "A motor is at its torque limit",
    !r.fell && shown!.slip > 0.3 && "Feet are slipping",
  ].filter((p) => p !== false) : [] as string[];
  // The panel says this itself when it is open.
  if (!controls && s.pattern !== "stand" && !check.ok) problems.push(`Can't walk: ${check.reason}`);
  const p = shown?.recovery.result, before = shown?.recovery.previous;
  // A push cut short by Reset or by another push never gets a time.
  const settle = (x?: typeof p) => (!x ? "—" : x.fell ? "Fell" : x.time !== null ? `${x.time.toFixed(1)} s` : x === p && shown?.recovery.waiting ? "…" : "—");
  const stats = [
    ["Lean", r ? `${r.tilt.toFixed(1)}°` : "—", "", "How far the body is from level now. The line shows the last 6 s."],
    p && ["Push lean", `${p.peak.toFixed(0)}°`, before ? `${before.peak.toFixed(0)}°` : "", "Furthest lean after the last push. Gray is the push before it."],
    p && ["Recovery", settle(p), before ? settle(before) : "", "Time from the push until the body is as calm as before. Gray is the push before it."],
    ["Speed", r ? `${Math.round(shown!.speed * 1000)}` : "—", moving ? `of ${Math.round(asked)} mm/s` : "mm/s", "Forward speed, next to what the gait asks for. Slipping and tipping cost speed."],
    ["Motor", r ? `${(r.load * 100).toFixed(0)} %` : "—", "", `Busiest motor, as a share of the ${s.robot.torque} Nm limit.`],
  ].filter((x) => !!x) as [string, string, string, string][];
  // While a program plays, Step time belongs to its gait: the one playing, or the nearest.
  const list = program.moves, gaitAt = move && writing ? [...list.slice(0, shown!.at + 1).reverse(), ...list.slice(shown!.at + 1)].find((m) => m.kind === "gait") : undefined;
  const burn = () => program.burn().then(setBurning, (e) => setBurning((e as Error).message));
  const changed = JSON.stringify(s.balance) !== JSON.stringify(BALANCE);

  return (
    <main className="sim look">
      <section className="stage">
        <div className="sim-main" data-wide={!controls}>
          <div className="sim-view">
            {r && <RobotView angles={r.angles as never} poses={r.poses} position={position} quaternion={r.quaternion} mounts={mounts as never} ground={ground} solid pull={{ ready: !r.fell, max: RANGE.push[1], release: pull }} />}
            <div className="live-help sim-transport">
              <TipWrap tip={paused ? "Play" : "Pause"}><button className="btn ghost icon" aria-label={paused ? "Play" : "Pause"} disabled={!r || r.fell} onClick={() => setPaused(!paused)}>{paused ? <Play {...icon} /> : <Pause {...icon} />}</button></TipWrap>
              <TipWrap tip="Put it back on its feet"><button className="btn ghost icon" aria-label="Reset" disabled={!r} onClick={reset}><RotateCcw {...icon} /></button></TipWrap>
              <IconBtn name="Sequence" tip={writing ? "Close the window." : "Write moves and play them."} icon={ListVideo} aria-expanded={writing} onClick={() => { if (writing) stop(); setWriting(!writing); }} />
              <IconBtn name="Slow" tip="One fifth of real speed" icon={Turtle} aria-pressed={slow} onClick={() => setSlow(!slow)} />
              <InfoDot icon={Move3d} label="View controls" tip="Pull the robot by its body to push it. Drag beside it to orbit, scroll to zoom. Shift-drag to pan. Click a side, edge or corner of the cube to look from there." />
              <InfoDot icon={Info} label="About the simulation" tip={<>MuJoCo physics with the real link lengths, four-bar knee and saved drive gains. Mass is the design value, and body size, friction and motor inertia are assumed, so compare settings here rather than trusting exact numbers.</>} />
            </div>
          </div>
          <div className="sim-stats" data-strip={writing}>
            <div>
              {stats.map(([name, value, small, tip]) => (
                <TipWrap key={name} tip={tip}>
                  <span className="sim-stat"><span>{name}</span><strong className="num">{name === "Recovery" ? <Roll>{value}</Roll> : value}</strong><small className="num"><Roll>{small}</Roll></small></span>
                </TipWrap>
              ))}
            </div>
            {!writing && <Trace points={shown?.trace ?? []} now={r?.time ?? 0} />}
          </div>
          <div className="live-caption">Simulated{r ? <> · <span className="num">{r.time.toFixed(1)} s</span></> : error ? "" : " · loading"}</div>
          <div className="sim-problems" role="status">
            {error && <span><TriangleAlert {...icon} />Simulation stopped: {error}</span>}
            {problems.map((x) => <span key={x}><TriangleAlert {...icon} />{x}</span>)}
          </div>
          {writing && <SequencePanel program={program} gait={mine} settings={s} now={move} ended={ended} play={play} stop={stop} />}
        </div>

        {controls && <aside className="live-panel sim-panel" id="sim-controls">
          <section>
            <div className="seg wide" role="group" aria-label="Gait">
              {(["stand", "walk", "trot"] as Pattern[]).map((g) => (
                <button key={g} aria-pressed={!move && s.pattern === g} onClick={() => { stop(); set({ pattern: g }); }}>{g[0].toUpperCase() + g.slice(1)}</button>
              ))}
            </div>
            {gaitAt?.kind === "gait" ? (
              <Slide name={`Step time, line ${gaitAt.line}`} tip="Changes this gait in the program while it plays. Burn it to keep it." range={RANGE.tempo} value={gaitAt.path.stepTime} set={(v) => program.tweak(gaitAt.line, v)} show={(v) => `${v.toFixed(2)} s`} />
            ) : s.pattern !== "stand" && (
              <Slide name="Step time" tip={`Follows Motion, ${gait.name}. Changing it here is only for Sim, until you change it in Motion. A trot usually needs quicker steps than a walk.`}
                range={RANGE.tempo} value={mine.stepTime} set={(v) => set({ tempo: v, tempoOver: gait.stepTime })} show={(v) => `${v.toFixed(2)} s`} />
            )}
            {!move && s.pattern !== "stand" && !check.ok && <p className="sim-note"><TriangleAlert {...icon} />Can't walk: {check.reason}</p>}
          </section>
          <section>
            <div className="sim-head">
              <strong>Balance</strong>
              <InfoDot tip="Runs only in this simulation. The robot has no balance control yet: it needs the IMU and all four legs first." />
              <TipWrap tip="Back to the starting values"><button className="btn ghost icon" aria-label="Back to the starting values" disabled={!changed} onClick={() => balance(BALANCE)}><RotateCcw {...icon} /></button></TipWrap>
              <div className="seg" role="group" aria-label="Balance">
                <button aria-pressed={s.balance.on} onClick={() => balance({ on: true })}>On</button>
                <button aria-pressed={!s.balance.on} onClick={() => balance({ on: false })}>Off</button>
              </div>
            </div>
            {s.balance.on && (
              <>
                <Slide name="Weight support" tip="Tells the standing legs how much weight is coming, so they don't sag to find it." range={RANGE.support} value={s.balance.support} set={(v) => balance({ support: v })} show={(v) => `${(v * 100).toFixed(0)} %`} />
                <Slide name="Leveling" tip="How hard the legs push the body back to level." range={RANGE.level} value={s.balance.level} set={(v) => balance({ level: v })} show={(v) => v.toFixed(2)} />
                <Slide name="Damping" tip="Resists fast rocking. Too little and a push grows into a fall. Too much and it shakes, because the IMU is 10 ms late (assumed)." range={RANGE.damping} value={s.balance.damping} set={(v) => balance({ damping: v })} show={(v) => v.toFixed(2)} />
                <Slide name="Step out" tip="How far the next step reaches toward the way the body is drifting." range={RANGE.step} value={s.balance.step} set={(v) => balance({ step: v })} show={(v) => v.toFixed(2)} />
              </>
            )}
            <Slide name="Body height" tip="Compared with the stand pose." range={RANGE.height} value={s.balance.height} set={(v) => balance({ height: v })} show={(v) => `${v > 0 ? "+" : ""}${v} mm`} />
          </section>
          <section>
            <div className="sim-push">
              <Slide name="Push" tip="Force on the body for a tenth of a second. You can also pull the robot itself." range={RANGE.push} value={s.push} set={(v) => set({ push: v })} show={(v) => `${v} N`} />
              <div role="group" aria-label="Push direction">
                {([["left", Math.PI / 2, ArrowLeft], ["forward", 0, ArrowUp], ["back", Math.PI, ArrowDown], ["right", -Math.PI / 2, ArrowRight]] as const).map(([way, angle, Icon]) => (
                  <TipWrap key={way} tip={`Push ${way}`}><button className="btn icon" aria-label={`Push ${way}`} disabled={!r || r.fell} onClick={() => push(angle)}><Icon {...icon} /></button></TipWrap>
                ))}
              </div>
            </div>
            <Slide name="Grip" tip="Friction of the floor. 0.1 is ice, 0.8 is rubber on concrete." range={RANGE.friction} value={s.world.friction} set={(v) => world({ friction: v })} show={(v) => v.toFixed(2)} />
            <Slide name="Slope" tip="Plus is uphill. Changing it starts over." range={RANGE.slope} value={s.world.slope} set={(v) => world({ slope: v })} show={(v) => `${v}°`} />
            <More id="sim.robot" label="Robot size and weight">
              <Slide name="Mass" tip={`${ROBOT.mass} kg is the design value from your leg sweep, not a scale reading.`} range={RANGE.mass} value={s.robot.mass} set={(v) => robot({ mass: v })} show={(v) => `${v} kg`} />
              <Slide name="Hip to hip, long" tip="Assumed. Measure front hip axis to rear hip axis." range={RANGE.length} value={s.robot.length} set={(v) => robot({ length: v })} show={(v) => `${(v * 1000).toFixed(0)} mm`} />
              <Slide name="Hip to hip, wide" tip="Assumed. Measure between the left and right legs." range={RANGE.width} value={s.robot.width} set={(v) => robot({ width: v })} show={(v) => `${(v * 1000).toFixed(0)} mm`} />
              <Slide name="Torque limit" tip="At the drum. The design review allows 16 Nm, 20 at peak. The bench firmware's 8 A is about 6 Nm." range={RANGE.torque} value={s.robot.torque} set={(v) => robot({ torque: v })} show={(v) => `${v} Nm`} />
              {JSON.stringify(s.robot) !== JSON.stringify(DEFAULTS.robot) && <IconBtn kind="" name="Reset" tip="Back to design values" icon={RotateCcw} onClick={() => set({ robot: DEFAULTS.robot })} />}
            </More>
          </section>
          {writing && (
            <section className="sim-burn">
              <TipWrap tip={program.changes.length ? <><strong>Burn to code</strong><br />{program.changes.map((c) => c.words).join(", ")}</> : <><strong>Burn to code</strong><br />Move a slider, then write its number into the code.</>}>
                <button type="button" className="btn" aria-label="Burn to code" disabled={!program.changes.length || !program.fresh || !!program.problem} onClick={burn}><Flame {...icon} /></button>
              </TipWrap>
              {burning && <p role="status">{burning}</p>}
            </section>
          )}
        </aside>}
        <div className="sim-fold" data-open={controls}>
          <IconBtn name="Controls" tip={controls ? "Fold them away." : "Stand, walk, trot, balance and pushes."} icon={controls ? ChevronRight : ChevronLeft} aria-expanded={controls} aria-controls={controls ? "sim-controls" : undefined} onClick={() => setControls(!controls)} />
        </div>
      </section>
    </main>
  );
}
