import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Info, LocateFixed, Move3d, Grid2x2 } from "../ui/icons";
import { IconBtn, InfoDot, useOpen } from "../ui/Tip";
import { fresh, link, useLink } from "../link/store";
import { bench, forward, neutral, Angles } from "../view3d/pose";
import { Plug, PlugApi } from "./Plug";
import { LeadApi, RobotView } from "../view3d/RobotView";
import "./live.css";

const hidden: Angles = [neutral, neutral, neutral, neutral];
const values = [
  ["pos", "Position", "turns"],
  ["cmd", "Target", "turns"],
  ["vel", "Speed", "turns/s"],
  ["iq", "Current", "A"],
] as const;
const actions = [
  ["L", "Home", "Find the hip stop, then the knee stop, and stand.", LocateFixed],
  ["S", "Stand", "Move to stand and hold.", ArrowUpFromLine],
  ["R", "Lower", "Lower onto the support and release both joints.", ArrowDownToLine],
] as const;
export function Live() {
  const s = useLink(),
    f = s.frame;
  const plug = useRef<PlugApi>(null), lead = useRef<LeadApi>(null);
  const [panes, setPanes] = useOpen("live-panes");
  const [confirm, setConfirm] = useState<"L" | "S" | "R" | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const dismiss = () => {
    setConfirm(null);
    trigger.current?.focus();
  };
  const available = f && !s.stale && fresh(f);
  const [hip, knee] = f?.joints ?? [];
  const measured = available && f.homed ? bench(hip.pos, knee.pos) : undefined;
  const valid = measured && forward(measured[0][1], measured[0][2]);
  const target =
    valid && Number.isFinite(hip.cmd) && Number.isFinite(knee.cmd) ? bench(hip.cmd, knee.cmd) : undefined;
  const confirmWhy = link.reason(confirm ?? "L");
  useEffect(() => {
    if (!confirm) return;
    if (confirmWhy) {
      setConfirm(null);
      return;
    }
    cancel.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    const outside = (e: PointerEvent) => {
      if (!dialog.current?.contains(e.target as Node)) setConfirm(null);
    };
    window.addEventListener("keydown", esc);
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("keydown", esc);
      window.removeEventListener("pointerdown", outside, true);
    };
  }, [confirm, confirmWhy]);
  const run = (verb: "L" | "S" | "R") => {
    setConfirm(null);
    void link.command([verb]).catch(link.report);
  };
  return (
    <main className="live look">
      <section className="stage">
        <svg width="100%" height="100%" aria-hidden>
          <defs>
            <pattern id="live-dots" width="32" height="32" patternUnits="userSpaceOnUse">
              <circle r="1" cx="16" cy="16" fill="#b4b4ad" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#live-dots)" />
        </svg>
        <div className="live-view">
          <RobotView cable={{ shown: !panes || s.open, api: lead }} panes={panes} angles={measured ?? hidden} command={target} active={[!!valid, false, false, false]} powered={[s.open && !s.stale, false, false, false]} onPort={(x, y) => plug.current?.port(x, y)} />
        </div>
        {!panes && <Plug ref={plug} lead={lead} />}
        {(s.demo && s.open || valid) && <div className="live-caption" data-panes={panes}>
          {s.demo && s.open && "Demo"}
          {valid && (
            <>
              <span className="live-key" />
              Measured
              {target && (
                <>
                  <span className="live-key ghost" />
                  Target
                </>
              )}
            </>
          )}
        </div>}
        <div className="live-help" data-panes={panes}>
          <IconBtn name="Four views" tip={panes ? "Go back to one view." : "Show top, front and left too."} icon={Grid2x2} aria-expanded={panes} onClick={() => setPanes(!panes)} />
          <InfoDot
            icon={Move3d}
            label="View controls"
            tip="Drag to orbit, scroll to zoom. Shift-drag to pan. Click a side, edge or corner of the cube to look from there."
          />
          <InfoDot
            icon={Info}
            label="About the model"
            tip="True link lengths. Body size, joint mounts and part shapes are illustrative. Faded parts have no live pose."
          />
        </div>
        {s.open && <aside className="live-panel live-in">
          <section>
            <h2>Front left</h2>
            <div className="live-state">
              {!available
                  ? "Stale data"
                  : f.mode === "home"
                    ? "Homing"
                    : !f.homed
                      ? "Not homed"
                      : f.mode === "walk"
                        ? f.steadyWalk
                          ? "Walking"
                          : "Transition"
                        : f.mode[0].toUpperCase() + f.mode.slice(1)}
            </div>
            <div className="live-actions">
              {actions.map(([verb, label, hint, icon]) => {
                const why = link.reason(verb);
                return (
                  <IconBtn
                    key={verb}
                    kind=""
                    name={label}
                    tip={why || hint}
                    icon={icon}
                    disabled={!!why}
                    onClick={(e) => {
                      if (verb === "S" && f?.mode !== "idle") return run(verb);
                      trigger.current = e.currentTarget;
                      setConfirm(verb);
                    }}
                  />
                );
              })}
            </div>
            {confirm && (
              <div
                ref={dialog}
                className="home-check"
                role="dialog"
                aria-label={"Confirm " + { L: "home", S: "stand", R: "lower" }[confirm]}
              >
                <strong>
                  {{ L: "Is the leg lying at rest on its support?", S: "Is the leg clear to move?", R: "Is the support in place?" }[confirm]}
                </strong>
                <span>
                  {
                    {
                      L: "Clear the mechanism. Home moves both joints and stands.",
                      S: "Stand moves both joints and holds.",
                      R: "Lower moves to rest and releases both joints.",
                    }[confirm]
                  }
                </span>
                <div>
                  <button className="btn" ref={cancel} onClick={dismiss}>
                    Cancel
                  </button>
                  <button className="btn primary" disabled={!!confirmWhy} onClick={() => run(confirm)}>
                    {"Yes, " + { L: "home", S: "stand", R: "lower" }[confirm]}
                  </button>
                </div>
              </div>
            )}
          </section>
          <section>
            <div className="live-table">
              <span />
              <span>Hip</span>
              <span>Knee</span>
              {values.map(([key, label, unit]) => (
                <div key={key}>
                  <span>
                    {label}
                    <small>{unit}</small>
                  </span>
                  {[hip, knee].map((joint, i) => {
                    const value = joint?.[key];
                    return (
                      <span className="num" key={i}>
                        {available && Number.isFinite(value) && (!["pos", "cmd"].includes(key) || f.homed)
                          ? value.toFixed(key === "iq" ? 2 : 3)
                          : "—"}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        </aside>}
      </section>
    </main>
  );
}
