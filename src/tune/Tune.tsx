import { useEffect, useState } from "react";
import { Check, CornerLeftUp, Disc, Download, GitCompareArrows, PenLine, Play, RotateCcw, TriangleAlert } from "lucide-react";
import { IconBtn, InfoDot, TipWrap } from "../ui/Tip";
import { useLink, link } from "../link/store";
import { saveTextFile } from "../platform/host";
import { StepPlot } from "./StepPlot";
import { csv, Draft, problem, Run, SAVED, text, tuner, useTuner } from "./tuner";
import "./tune.css";

const icon = { size: 18, strokeWidth: 1.5, "aria-hidden": true } as const;
const joints = [[1, "Hip"], [2, "Knee"]] as const;
const gains = [
  ["pos", "Position", 60, 0.5, "How hard the joint pulls toward its target. Unit: (turn/s) per turn."],
  ["vel", "Velocity", 1, 0.01, "Damping. More calms overshoot until the motor starts to buzz. Unit: Nm per (turn/s)."],
  ["velInt", "Integrator", 2, 0.01, "Removes the last bit of error under load. Too much makes it swing. Unit: Nm per turn."],
] as const;
const whole = (v: number | null | undefined, unit: string) => (v === null || v === undefined ? "—" : v.toFixed(0) + unit);

function Stats({ run, other }: { run?: Run; other?: Run }) {
  const n = run?.records.length ?? 0;
  const period = n > 1 ? ` Samples are ${((run!.records[n - 1].us - run!.records[0].us) / (n - 1) / 1000).toFixed(0)} ms apart.` : "";
  const items = [
    ["Overshoot", (r?: Run) => whole(r?.metrics?.overshoot, " %"), "How far it shot past the target, as a share of the step."],
    ["Rise", (r?: Run) => whole(r?.metrics?.rise, " ms"), "Time from 10% to 90% of the step." + period],
    ["Settle", (r?: Run) => whole(r?.metrics?.settle, " ms"), "Time until it stays within 5% of the step, the shaded band. A dash means it never did." + period],
    ["Error", (r?: Run) => r?.metrics?.error.toFixed(4) ?? "—", "RMS distance from the target during the step, in motor turns."],
  ] as const;
  return (
    <div className="tune-stats">
      {items.map(([name, show, tip]) => (
        <TipWrap key={name} tip={tip}>
          <span className="tune-stat">
            <span>{name}</span>
            <strong className="num">{show(run)}</strong>
            {other && <small className="num">{show(other)}</small>}
          </span>
        </TipWrap>
      ))}
    </div>
  );
}

export function Tune() {
  const s = useLink(), t = useTuner();
  const [size, setSize] = useState("0.01");
  const [note, setNote] = useState("");
  useEffect(() => {
    tuner.watch(true);
    return () => tuner.watch(false);
  }, []);
  const i = t.joint - 1, live = t.live?.[i], draft = tuner.draft();
  const mine = t.runs.filter((r) => r.joint === t.joint);
  const run = mine.find((r) => r.id === t.selected), other = mine.find((r) => r.id === t.compare && r !== run);
  const watching = s.busy === "GAIN", testing = s.busy === "STEP";
  const bad = t.drafts[i] && problem(draft);
  const applyWhy = tuner.applyReason(), stepWhy = tuner.stepReason(size), baseWhy = link.reason("BASELINE");
  const outcome = t.outcome?.joint === t.joint ? t.outcome : undefined;
  // The store already shows refusals and faults in the sidebar.
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  const change = (key: keyof Draft, value: string) => tuner.edit({ ...draft, [key]: value });
  const save = async (r: Run) => {
    try {
      const f = await saveTextFile(`argos-step-${r.joint === 1 ? "hip" : "knee"}-${r.id}.csv`, csv(r), "csv", "CSV");
      setNote(f ? `Saved ${f}` : "");
    } catch (e) {
      link.report(e);
    }
  };
  return (
    <main className="tune look">
      <section className="stage">
        <svg className="tune-dots" width="100%" height="100%" aria-hidden>
          <defs>
            <pattern id="tune-dots" width="32" height="32" patternUnits="userSpaceOnUse"><circle r="1" cx="16" cy="16" fill="#b4b4ad" /></pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#tune-dots)" />
        </svg>
        <div className="tune-main">
          <StepPlot run={run} compare={other} />
          {run ? <Stats run={run} other={other} /> : <div className="tune-empty">{testing ? "Recording" : "Run a step test to see how the joint follows"}</div>}
        </div>
        <div className="live-caption">
          {run?.demo && "Demo · "}{t.joint === 1 ? "Hip" : "Knee"}
          {run && <><span className="live-key tune-key-cmd" />Target<span className="live-key" />Measured</>}
          {other && <><span className="live-key ghost" />{other.demo && !run?.demo ? "Demo" : "Compared"}</>}
        </div>

        <aside className="live-panel tune-panel">
          <section>
            <div className="seg wide" role="group" aria-label="Joint">
              {joints.map(([id, name]) => (
                <button key={id} aria-pressed={t.joint === id} disabled={watching || testing} onClick={() => { tuner.pick(id); setNote(""); }}>{name}</button>
              ))}
            </div>
            {live ? (
              <>
                <div className="tune-gains">
                  {gains.map(([key, name, max, step, tip]) => {
                    const v = Math.max(0, Math.min(max, +draft[key] || 0)), changed = +draft[key] !== live[key];
                    return (
                      <div key={key}>
                        <TipWrap tip={<>{tip}<p>{watching ? "Before" : "Live"} {live[key]} · Saved {SAVED[key]}</p></>}><span>{name}</span></TipWrap>
                        <small className="num">{changed ? `was ${live[key]}` : ""}</small>
                        <span className="field-in">
                          <input className="num" inputMode="decimal" aria-label={name + " gain"} value={draft[key]} disabled={watching}
                            onChange={(e) => change(key, e.target.value.trim())} />
                        </span>
                        <input type="range" min={0} max={max} step={step} value={v} aria-label={name + " gain slider"} disabled={watching}
                          style={{ "--v": `${(100 * v) / max}%` } as React.CSSProperties} onChange={(e) => change(key, e.target.value)} />
                      </div>
                    );
                  })}
                </div>
                <div className="tune-actions">
                  <IconBtn kind="primary" name="Apply" tip={applyWhy || "Changes the drive now and watches both joints for 3 s. If it shakes, the old gains come back. Lost at power off."}
                    icon={Check} disabled={!!applyWhy} onClick={() => quiet(tuner.apply())} />
                  <IconBtn kind="" name="Undo" tip="Back to the live gains" icon={RotateCcw} disabled={!t.drafts[i] || watching} onClick={() => tuner.edit()} />
                  {watching && <span role="status">Watching</span>}
                </div>
                {bad && <p className="tune-note">{bad}</p>}
              </>
            ) : (
              <div className="tune-base">
                <div>
                  <strong>Gains unknown</strong>
                  <InfoDot tip={<>The robot can't read its gains back. This writes the saved values, {SAVED.pos} / {SAVED.vel} / {SAVED.velInt}, to both joints so there is something safe to return to.</>} />
                </div>
                <IconBtn kind="primary" name={`Set to ${SAVED.pos} / ${SAVED.vel} / ${SAVED.velInt}`} tip={baseWhy || "Writes to both joints now"} icon={PenLine} disabled={!!baseWhy} onClick={() => quiet(tuner.baseline())} />
                {baseWhy && <p className="tune-note">{baseWhy}</p>}
              </div>
            )}
            {outcome && (
              <p className="tune-note" role="status" data-bad={outcome.kind !== "kept"}>
                {outcome.kind !== "kept" && <TriangleAlert {...icon} />}
                {outcome.kind === "kept" ? "Kept until power off" : outcome.kind === "revert" ? `${live ? "Old gains restored" : "Old gains sent, not confirmed"}: ${outcome.detail}` : `Interrupted: ${outcome.detail}`}
              </p>
            )}
          </section>
          <section>
            <div className="tune-step">
              <TipWrap tip="Motor turns, 0.001 to 0.025. Negative goes the other way.">
                <span className="field-in"><input className="num" aria-label="Step size in turns" value={size} disabled={testing} onChange={(e) => setSize(e.target.value.trim())} /><span className="field-u">turns</span></span>
              </TipWrap>
              <IconBtn kind="" name={testing ? "Recording" : "Step test"} tip={stepWhy || "Moves this joint by the step for half a second, then back."} icon={testing ? Disc : Play} disabled={!!stepWhy} onClick={() => quiet(tuner.step(+size))} />
            </div>
            {mine.length > 0 && (
              <ul className="tune-runs">
                {mine.map((r) => (
                  <li key={r.id} data-on={r === run}>
                    <button className="tune-run" aria-pressed={r === run} onClick={() => { tuner.select(r.id); setNote(""); }}>
                      <span className="num">{r.gains ? Object.values(text(r.gains)).join(" / ") : "Gains unknown"}</span>
                      <small>{r.demo ? "Demo · " : ""}{new Date(r.id).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {r.delta}</small>
                    </button>
                    {r === run ? (
                      <>
                        <TipWrap tip={!r.gains ? "Gains were unknown" : !live ? baseWhy || "Gains unknown" : watching ? applyWhy : "Copy these gains into the fields. Nothing is sent."}>
                          <button className="btn ghost icon" aria-label="Use these gains" disabled={!r.gains || !live || watching} onClick={() => tuner.use(r)}><CornerLeftUp {...icon} /></button>
                        </TipWrap>
                        <TipWrap tip="Export CSV"><button className="btn ghost icon" aria-label="Export CSV" onClick={() => void save(r)}><Download {...icon} /></button></TipWrap>
                      </>
                    ) : (
                      <TipWrap tip="Compare"><button className="btn ghost icon" aria-label="Compare" aria-pressed={r === other} onClick={() => tuner.against(r.id)}><GitCompareArrows {...icon} /></button></TipWrap>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {note && <p className="tune-note" role="status">{note}</p>}
          </section>
        </aside>
      </section>
    </main>
  );
}
