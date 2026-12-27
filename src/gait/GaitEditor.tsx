// Gait path editor window: side view of one shoulder with an editable Bézier foot path.
import { Range } from "../ui/Range";
import { Roll, RollOver } from "../ui/Roll";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PARAMS } from "../robot/params.gen";
import { HIP_LIM, KNEE_LIM, legIK, STAND } from "../robot/kinematics";
import { openGaitFile, publishGait, saveGaitFile, lastGait } from "../platform/host";
import {
  Anchor, GaitPath, P, add, clonePath, defaultPath, len, newId, normalize, segments, setHandleLen, splitSeg, sub, bez,
} from "./path";
import { checkPath, CheckResult } from "./check";
import { DotGrid, LegDrawing, ReachField, Y } from "./draw";
import { FOOT_R } from "./leg.cad";
import { Fit, Viewport } from "./Viewport";
import { ChartLine, Folder, Info, Icon, Keyboard, Maximize, OctagonX, Pause, Play, Radius, Redo2, TriangleAlert, Undo2 } from "../ui/icons";
import { IconBtn, InfoDot, More, TipWrap, useOpen, useTip } from "../ui/Tip";
import { Send } from "../link/Send";
import "./gait.css";

type Drag = {
  kind: "anchor" | "hin" | "hout";
  id: string;
  pointerId: number;
  grab: P;
  before: GaitPath;
  moved: boolean;
};

const SX = STAND.x * 1000, SY = STAND.y * 1000;
const G = PARAMS.gait_limits;
const snap = (v: number, s = 5) => Math.round(v / s) * s;
/** The leg, its linkage and the step, with room for the panel on the right. */
export const LEG_BOX: Fit = { x0: -150, x1: 150, y0: -318, y1: 114, right: 264, under: [SY, 78] }; // the step length stands under the foot
const same = (a: GaitPath, b: GaitPath) => JSON.stringify(a) === JSON.stringify(b);
/** Commit a half-typed field now, while it still belongs to the selected point. */
const leaveField = () => (document.activeElement as HTMLElement | null)?.blur();
const unit = (p: P) => { const l = len(p) || 1; return { x: p.x / l, y: p.y / l }; };

/** Gait path editor. Lives in the main window as the Motion workspace; `active` is false while
 *  another workspace is shown (it stays mounted so undo history survives). */
export function GaitEditor({ active = true, onPathChange }: { active?: boolean; onPathChange?: (p: GaitPath) => void }) {
  const [graphs, setGraphs] = useOpen("gait.graphs");
  const [showReach, setShowReach] = useOpen("gait.reach");
  const [path, setPath] = useState<GaitPath>(() => lastGait() ?? defaultPath());
  const [fitKey, setFitKey] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [hist, setHistState] = useState<{ past: GaitPath[]; future: GaitPath[] }>({ past: [], future: [] });
  const histRef = useRef(hist);
  const setHist = useCallback((h: { past: GaitPath[]; future: GaitPath[] }) => { histRef.current = h; setHistState(h); }, []);
  const { past, future } = hist;
  const [playing, setPlaying] = useState(false);
  const [head, setPlayhead] = useState(0); // s
  const playhead = head > path.stepTime ? head % path.stepTime : head; // the step may have been shortened
  const [notice, setNotice] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;

  const check: CheckResult = useMemo(() => checkPath(path), [path]);

  // share with the main window
  useEffect(() => {
    onPathChange?.(path);
    const id = requestAnimationFrame(() => publishGait(path));
    return () => cancelAnimationFrame(id);
  }, [path]);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.clearTimeout((flash as any).t);
    (flash as any).t = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  /** Commit a new path as one undo step. */
  const pushUndo = useCallback((before: GaitPath) => {
    setHist({ past: [...histRef.current.past.slice(-199), before], future: [] });
  }, [setHist]);
  const commit = useCallback((next: GaitPath, before = pathRef.current) => {
    pushUndo(before);
    pathRef.current = next;
    setPath(next);
  }, [pushUndo]);
  const edit = useCallback((fn: (p: GaitPath) => void, moved?: string) => {
    const next = clonePath(pathRef.current);
    fn(next);
    normalize(next, moved);
    if (!same(next, pathRef.current)) commit(next); // no empty undo steps
  }, [commit]);

  /** Live edits (slider drags) change the path without history; endLive() records one undo step. */
  const liveBase = useRef<GaitPath | null>(null);
  const editLive = useCallback((fn: (p: GaitPath) => void, moved?: string) => {
    if (!liveBase.current) liveBase.current = pathRef.current;
    const next = clonePath(pathRef.current);
    fn(next);
    pathRef.current = normalize(next, moved);
    setPath(pathRef.current);
  }, []);
  const endLive = useCallback(() => {
    if (liveBase.current && !same(liveBase.current, pathRef.current)) pushUndo(liveBase.current);
    liveBase.current = null;
  }, [pushUndo]);

  const undo = useCallback(() => {
    endLive();
    const h = histRef.current;
    if (!h.past.length) return;
    const prev = h.past[h.past.length - 1];
    setHist({ past: h.past.slice(0, -1), future: [pathRef.current, ...h.future] });
    pathRef.current = prev;
    setPath(prev);
  }, [setHist, endLive]);
  const redo = useCallback(() => {
    endLive();
    const h = histRef.current;
    if (!h.future.length) return;
    const next = h.future[0];
    setHist({ past: [...h.past, pathRef.current], future: h.future.slice(1) });
    pathRef.current = next;
    setPath(next);
  }, [setHist, endLive]);

  // ---------- preview playback: real computed motion, no easing ----------
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setPlayhead((t) => (t + dt) % pathRef.current.stepTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const foot = check.timing.at(playhead).p;
  const pose = legIK({ x: foot.x / 1000, y: foot.y / 1000 });

  // ---------- file ops ----------
  const doSave = useCallback(async () => {
    try { const f = await saveGaitFile(pathRef.current); if (f) flash(`Saved ${f}`); }
    catch (e) { flash(`Save failed: ${(e as Error).message}`); }
  }, [flash]);
  const doOpen = useCallback(async () => {
    try {
      const o = await openGaitFile();
      if (!o) return;
      commit(o); setSel(null); flash(`Opened ${o.name}`);
    } catch (e) { flash(`Couldn't open: ${(e as Error).message}`); }
  }, [commit, flash]);

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || drag.current) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); leaveField(); doSave(); return; }
      if (mod && e.key.toLowerCase() === "o") { e.preventDefault(); leaveField(); doOpen(); return; }
      if ((e.target as HTMLElement).closest("input")) return;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (e.key === "p" && !mod) { setPlaying((x) => !x); return; }
      if (e.key === "Escape") { setSel(null); return; }
      const a = pathRef.current.anchors;
      const i = a.findIndex((x) => x.id === sel);
      if (i < 0) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault(); // Backspace is "go back" in a browser
        if (i === 0 || i === a.length - 1) { flash("Lift-off and touch-down can't be deleted"); return; }
        edit((p) => { p.anchors.splice(i, 1); });
        setSel(null);
        return;
      }
      const step = e.shiftKey ? 5 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (d) {
        e.preventDefault();
        edit((p) => { p.anchors[i].x += d[0]; p.anchors[i].y += d[1]; }, a[i].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, sel, undo, redo, edit, flash, doSave, doOpen]);

  // ---------- dragging ----------
  const startDrag = (e: React.PointerEvent, kind: Drag["kind"], shown: Anchor, toWorld: (x: number, y: number) => P) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    leaveField();
    const a = pathRef.current.anchors.find((x) => x.id === shown.id) ?? shown;
    const w = toWorld(e.clientX, e.clientY);
    const target = kind === "anchor" ? a : add(a, kind === "hin" ? a.hin : a.hout);
    drag.current = { kind, id: a.id, pointerId: e.pointerId, grab: sub(w, target), before: pathRef.current, moved: false };
    setSel(a.id);
  };
  const moveDrag = (e: React.PointerEvent, toWorld: (x: number, y: number) => P) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    let w = sub(toWorld(e.clientX, e.clientY), d.grab);
    const next = clonePath(d.before);
    const n = next.anchors.length;
    const i = next.anchors.findIndex((x) => x.id === d.id);
    const a = next.anchors[i];
    if (d.kind === "anchor") {
      if (e.shiftKey) w = { x: SX + snap(w.x - SX), y: SY + snap(w.y - SY) };
      a.x = w.x; a.y = w.y;
    } else {
      if (e.shiftKey) w = { x: SX + snap(w.x - SX), y: SY + snap(w.y - SY) };
      let rel = sub(w, a);
      if (e.altKey) a.mode = "corner";
      const flatEnd = next.stanceFlat && ((i === 0 && d.kind === "hout") || (i === n - 1 && d.kind === "hin"));
      if (flatEnd && a.mode === "smooth") {
        // keep the swing tangent on the stance line so the foot's direction has no kink
        rel = { x: d.kind === "hout" ? Math.max(1, rel.x) : Math.min(-1, rel.x), y: 0 };
      }
      if (d.kind === "hin") a.hin = rel; else a.hout = rel;
      if (a.mode === "smooth" && !flatEnd) {
        const other = d.kind === "hin" ? "hout" : "hin";
        const showOther = !(next.stanceFlat && ((i === 0 && other === "hin") || (i === n - 1 && other === "hout")));
        if (showOther) {
          // opposite handle stays in line (no kink) but keeps its own length
          const u0 = unit(rel), L = len(d.before.anchors[i][other]);
          a[other] = { x: -u0.x * L, y: -u0.y * L };
        }
      }
    }
    d.moved = true;
    setPath(normalize(next, d.kind === "anchor" ? d.id : undefined));
  };
  // Leaving Motion ends a drag where the path was last seen: hidden, the drawing can't be measured.
  useEffect(() => {
    const d = drag.current;
    if (active || !d) return;
    drag.current = null;
    if (d.moved) pushUndo(d.before);
  }, [active]);
  const endDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (d.moved) pushUndo(d.before);
  };

  const insertAt = (w: P, scale: number) => {
    const segs = segments(pathRef.current);
    let best = { d: Infinity, seg: -1, t: 0 };
    segs.forEach((s, k) => {
      for (let j = 0; j <= 200; j++) {
        const t = j / 200, p = bez(s, t), dd = len(sub(p, w));
        if (dd < best.d) best = { d: dd, seg: k, t };
      }
    });
    if (best.d > 10 / scale) return;
    const s = segs[best.seg];
    if (s.kind === "stance") { flash("Stance is one segment: add points on the swing"); return; }
    const i = s.index;
    const sp = splitSeg(s, best.t);
    const id = newId();
    edit((p) => {
      const A = p.anchors[i], B = p.anchors[i + 1];
      A.hout = sub(sp.startOut, A);
      B.hin = sub(sp.endIn, B);
      p.anchors.splice(i + 1, 0, { id, x: sp.m.x, y: sp.m.y, hin: sub(sp.midIn, sp.m), hout: sub(sp.midOut, sp.m), mode: "smooth" });
    });
    setSel(id);
  };

  // ---------- derived drawing data ----------
  const segs = segments(path);
  const pathD = (kind: "swing" | "stance") =>
    segs.filter((s) => s.kind === kind).map((s) =>
      `M${s.p0.x} ${Y(s.p0.y)}C${s.p1.x} ${Y(s.p1.y)} ${s.p2.x} ${Y(s.p2.y)} ${s.p3.x} ${Y(s.p3.y)}`).join("");
  const faultRuns = useMemo(() => {
    const runs: string[] = [];
    let cur = "";
    check.samples.forEach((s) => {
      if (s.status !== "ok") cur += `${cur ? "L" : "M"}${s.p.x} ${Y(s.p.y)}`;
      else if (cur) { runs.push(cur); cur = ""; }
    });
    if (cur) runs.push(cur);
    return runs;
  }, [check]);
  const ticks = useMemo(() => {
    const step = Math.max(1, Math.round(0.05 / G.check_dt)); // a dot every 50 ms: spacing shows speed
    // swing only: the stance runs at one constant speed
    return check.samples.filter((_, k) => k % step === 0 && k * G.check_dt > path.stance * path.stepTime);
  }, [check, path.stance, path.stepTime]);

  const selIdx = path.anchors.findIndex((a) => a.id === sel);
  const selA = selIdx >= 0 ? path.anchors[selIdx] : null;
  const n = path.anchors.length;
  const groundY = path.anchors[n - 1].y - FOOT_R; // the path is the middle of the foot, the ground is under its sole

  return (
    <div className="ge look" hidden={!active}>
      <header className="ge-top" data-tauri-drag-region>
        <input
          className="ge-name"
          value={path.name}
          onFocus={() => { liveBase.current = pathRef.current; }}
          onChange={(e) => editLive((p) => { p.name = e.target.value; })}
          onBlur={endLive}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur(); }}
          aria-label="Gait name"
        />
        <div className="ge-actions">
          <ToolBtn label="Undo" keys="⌘Z" onClick={undo} disabled={!past.length} icon={Undo2} />
          <ToolBtn label="Redo" keys="⇧⌘Z" onClick={redo} disabled={!future.length} icon={Redo2} />
          {active && <FileMenu items={[
            ["New", "", () => { commit(defaultPath()); setSel(null); }],
            ["Open", "⌘O", doOpen],
            ["Save", "⌘S", doSave],
          ]} />}
          <Send path={path} />
        </div>
      </header>

      <main className="ge-canvas">
        <Viewport
          key={fitKey}
          fit={LEG_BOX}
          onBackgroundPointerDown={() => { leaveField(); setSel(null); }}
        >
          {({ toWorld, scale }) => {
            const px = (v: number) => v / scale;
            return (
              <g
                onPointerMove={(e) => moveDrag(e, toWorld)}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {showReach && <ReachField />}
                <DotGrid />
                {/* the ground */}
                <line x1={-3000} x2={3000} y1={Y(groundY)} y2={Y(groundY)} stroke="var(--rule-strong)" strokeWidth={px(1)} pointerEvents="none" />
                <g pointerEvents="none"><LegDrawing pose={pose ?? legIK(STAND)} faded={!pose} /></g>

                <Sizes path={path} check={check} px={px} />

                {/* the path */}
                <path d={pathD("stance")} fill="none" stroke="var(--ink)" strokeWidth={px(4)} strokeLinecap="round" pointerEvents="none" />
                <path d={pathD("swing")} fill="none" stroke="var(--ink)" strokeWidth={px(2)} pointerEvents="none" />
                {/* wide invisible hit line: double-click adds a point */}
                <path
                  d={pathD("swing") + pathD("stance")} fill="none" stroke="transparent" strokeWidth={px(14)}
                  onDoubleClick={(e) => insertAt(toWorld(e.clientX, e.clientY), scale)}
                  style={{ cursor: "copy" }}
                />
                {faultRuns.map((d, k) => (
                  <g key={k} pointerEvents="none">
                    <path d={d} fill="none" stroke="var(--fault)" strokeWidth={px(5)} strokeLinecap="round" />
                    <path d={d} fill="none" stroke="#fff" strokeWidth={px(2)} strokeDasharray={`${px(3)} ${px(3)}`} />
                  </g>
                ))}
                {ticks.map((s, k) => (
                  <circle key={k} cx={s.p.x} cy={Y(s.p.y)} r={px(1.8)} fill="var(--graphite)" pointerEvents="none" />
                ))}
                <circle cx={foot.x} cy={Y(foot.y)} r={px(5)} fill="var(--capstan)" stroke="#fff" strokeWidth={px(2)} pointerEvents="none" />

                {/* handles of the selected anchor */}
                {selA && (() => {
                  const showIn = selIdx > 0 || !path.stanceFlat;
                  const showOut = selIdx < n - 1 || !path.stanceFlat;
                  return (
                    <g className="ge-handles" key={selA.id}>
                      {([["hin", showIn], ["hout", showOut]] as const).map(([k, show]) => {
                        if (!show) return null;
                        const h = add(selA, selA[k]);
                        return (
                          <g key={k}>
                            <line x1={selA.x} y1={Y(selA.y)} x2={h.x} y2={Y(h.y)} stroke="var(--signal)" strokeWidth={px(1)} pointerEvents="none" />
                            <circle cx={h.x} cy={Y(h.y)} r={px(12)} fill="transparent" className="ge-hit"
                              onPointerDown={(e) => startDrag(e, k, selA, toWorld)} />
                            <circle cx={h.x} cy={Y(h.y)} r={px(4)} fill="#fff" stroke="var(--signal)" strokeWidth={px(1.5)} pointerEvents="none" />
                          </g>
                        );
                      })}
                    </g>
                  );
                })()}

                {/* anchors */}
                {path.anchors.map((a, i) => {
                  const isSel = a.id === sel;
                  const role = i === 0 ? "Lift-off" : i === n - 1 ? "Touch-down" : null;
                  return (
                    <g key={a.id}>
                      <rect x={a.x - px(12)} y={Y(a.y) - px(12)} width={px(24)} height={px(24)} fill="transparent" className="ge-hit"
                        onPointerDown={(e) => startDrag(e, "anchor", a, toWorld)} />
                      <circle cx={a.x} cy={Y(a.y)} r={px(isSel ? 8 : 6.5)} className="ge-anchor" pointerEvents="none"
                        fill={isSel ? "var(--capstan)" : "#fff"} stroke={isSel ? "#fff" : "var(--ink)"} strokeWidth={px(2)} />
                      {role && isSel && (
                        <text x={a.x} y={Y(a.y) + px(28)} textAnchor="middle" className="ge-wlabel" fontSize={px(13)} pointerEvents="none">{role}</text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          }}
        </Viewport>
        <div className="ge-dir">
          <span>Front</span>
          <svg width="48" height="8" viewBox="0 0 48 8" aria-hidden><path d="M4 1 L1 4 L4 7 M1 4 H47 M44 1 L47 4 L44 7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>Rear</span>
        </div>
        <div className="ge-help">
          <ToolBtn label="Fit the leg to the window" icon={Maximize} onClick={() => setFitKey((k) => k + 1)} />
          <ToolBtn label="Show where the foot can reach" icon={Radius} pressed={showReach} onClick={() => setShowReach(!showReach)} />
          <InfoDot icon={Keyboard} label="How to edit the path" tip={<>
            <span className="label">Editing</span>
            <dl>
              <dt>Move</dt><dd>drag a point</dd>
              <dt>Bend</dt><dd>drag its handle</dd>
              <dt>Corner</dt><dd>⌥ drag a handle</dd>
              <dt>Add</dt><dd>double-click the path</dd>
              <dt>Delete</dt><dd className="key">⌫</dd>
              <dt>Snap 5 mm</dt><dd>hold ⇧</dd>
              <dt>Zoom</dt><dd>pinch</dd>
            </dl>
          </>} />
          <InfoDot icon={Info} label="About this model" tip={<>
            <span className="label">About this model</span>
            Drawn from the CAD of the front left leg, without its ab/adduction drive.
            {PARAMS.known_gaps.map((g, k) => <p key={k}>{g}</p>)}
          </>} />
        </div>
        <div className={`ge-notice ${notice ? "show" : ""}`} role="status">{notice}</div>
        <Inspector path={path} sel={selA} selIdx={selIdx} check={check} edit={edit} editLive={editLive} endLive={endLive} />
      </main>

      <footer className="ge-bottom">
        <TimingStrip active={active} playing={playing} toggle={() => setPlaying((x) => !x)} path={path} playhead={playhead} setPlayhead={(t) => { setPlaying(false); setPlayhead(t); }} edit={edit} graphs={graphs} setGraphs={setGraphs} />
        {graphs && <Plots check={check} playhead={playhead} path={path} />}
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- toolbar bits

function ToolBtn({ label, keys, icon: Icon, onClick, disabled, pressed }: { label: string; keys?: string; icon: Icon; onClick: () => void; disabled?: boolean; pressed?: boolean }) {
  return (
    <TipWrap tip={<>{label}{keys && <kbd>{keys}</kbd>}</>}>
      <button className="btn ghost icon" aria-label={label} aria-pressed={pressed} onClick={onClick} disabled={disabled}><Icon size={18} strokeWidth={1.5} aria-hidden /></button>
    </TipWrap>
  );
}

function FileMenu({ items }: { items: [string, string, () => void][] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="menu" ref={root}>
      <IconBtn name="File" tip="New, open or save" icon={Folder} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu-pop" role="menu">
          {items.map(([name, keys, fn]) => (
            <button key={name} role="menuitem" onClick={() => { setOpen(false); fn(); }}>{name}{keys && <kbd>{keys}</kbd>}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Step length and height, measured on the drawing like on a workshop print. */
function Sizes({ path, check, px }: { path: GaitPath; check: CheckResult; px: (v: number) => number }) {
  const a = path.anchors[0], b = path.anchors[path.anchors.length - 1];
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), top = Math.max(...check.samples.map((s) => s.p.y));
  const y = Y(Math.min(a.y, b.y)) + FOOT_R + px(20), x = Math.max(x1, ...check.samples.map((s) => s.p.x)) + px(36), t = px(5);
  return (
    <g className="ge-size" pointerEvents="none" strokeWidth={px(1)} fontSize={px(16)}>
      <path d={`M${x0} ${y}H${x1}M${x0} ${y - t}v${2 * t}M${x1} ${y - t}v${2 * t}`} />
      <text x={(x0 + x1) / 2} y={y + px(22)} textAnchor="middle">{(x1 - x0).toFixed(0)} mm</text>
      <path d={`M${x} ${Y(b.y)}V${Y(top)}M${x - t} ${Y(b.y)}h${2 * t}M${x - t} ${Y(top)}h${2 * t}`} />
      <text x={x + px(12)} y={(Y(b.y) + Y(top)) / 2 + px(5)}>{(top - b.y).toFixed(0)} mm</text>
    </g>
  );
}

// ---------------------------------------------------------------- inspector

function NumField({ label, value, onCommit, step = 1, disabled, unit: u }: {
  label: string; value: number; onCommit: (v: number) => void; step?: number; disabled?: boolean; unit?: string;
}) {
  const shown = value.toFixed(step < 1 ? 2 : 1);
  const [txt, setTxt] = useState(shown);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setTxt(shown); }, [shown]);
  /** What was typed, or the exact value if the text still shows it. */
  const take = () => {
    const v = parseFloat(txt);
    typing.current = false; setTxt(shown);
    return Number.isFinite(v) && v !== parseFloat(shown) ? v : value;
  };
  return (
    <label className="field">
      <span className="label">{label}</span>
      <span className="field-in"><RollOver>{txt}</RollOver><input
        value={txt} disabled={disabled} inputMode="decimal"
        onBlur={() => { const v = take(); if (v !== value) onCommit(v); }}
        onChange={(e) => { typing.current = true; setTxt(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const v = take() + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            onCommit(v);
          }
        }}
      />{u && <span className="field-u">{u}</span>}</span>
    </label>
  );
}

function Inspector({ path, sel, selIdx, check, edit, editLive, endLive }: {
  path: GaitPath; sel: Anchor | null; selIdx: number; check: CheckResult;
  edit: (fn: (p: GaitPath) => void, moved?: string) => void;
  editLive: (fn: (p: GaitPath) => void, moved?: string) => void;
  endLive: () => void;
}) {
  const n = path.anchors.length;
  const role = selIdx === 0 ? "Lift-off" : selIdx === n - 1 ? "Touch-down" : "Swing point";
  const showIn = selIdx > 0 || !path.stanceFlat, showOut = selIdx < n - 1 || !path.stanceFlat;
  const setA = (fn: (a: Anchor) => void) => edit((p) => fn(p.anchors[selIdx]), sel?.id);
  const deg = (h: P) => (Math.atan2(h.y, h.x) * 180) / Math.PI;
  const setLen = (k: "hin" | "hout", L: number) => edit((p) => setHandleLen(p, selIdx, k, L), sel?.id);
  const setAng = (k: "hin" | "hout", d: number) => setA((a) => {
    const L = len(a[k]), r = (d * Math.PI) / 180;
    a[k] = { x: Math.cos(r) * L, y: Math.sin(r) * L };
    if (a.mode === "smooth") { const o = k === "hin" ? "hout" : "hin"; const Lo = len(a[o]); a[o] = { x: -Math.cos(r) * Lo, y: -Math.sin(r) * Lo }; }
  });
  const both = sel ? ((showIn ? len(sel.hin) : 0) + (showOut ? len(sel.hout) : 0)) / ((showIn ? 1 : 0) + (showOut ? 1 : 0)) : 0;

  return (
    <aside className="ge-insp">
      {!check.ok && <div className="ge-bad" role="alert"><OctagonX size={18} strokeWidth={1.5} aria-hidden /><p><b>Refused</b>{check.reason && check.reason[0].toUpperCase() + check.reason.slice(1)}</p></div>}
      {check.warnings.map((w, k) => <div key={k} className="ge-warn"><TriangleAlert size={18} strokeWidth={1.5} aria-hidden /><p>{w}</p></div>)}
      {sel && (
        <section>
          <h2 className="ge-h">{role}</h2>
          <div className="ge-grid2">
            <NumField label="X" unit="mm" value={sel.x - SX} onCommit={(v) => setA((a) => { a.x = SX + v; })} />
            <NumField label="Y" unit="mm" value={sel.y - SY} onCommit={(v) => setA((a) => { a.y = SY + v; })} />
            <div className="field ge-span2">
              <span className="label">Stiffness</span>
              <Range
                aria-label="Stiffness" min={0} max={80} step={0.5} value={both}
                onPointerUp={endLive} onKeyUp={endLive} onBlur={endLive}
                onChange={(e) => {
                  const target = parseFloat(e.target.value), k = Math.max(0.01, target) / both;
                  editLive((p) => { const a = p.anchors[selIdx];
                    if (!both) { setHandleLen(p, selIdx, "hin", target); setHandleLen(p, selIdx, "hout", target); return; }
                    a.hin = { x: a.hin.x * k, y: a.hin.y * k }; a.hout = { x: a.hout.x * k, y: a.hout.y * k };
                  }, sel.id);
                }}
              />
            </div>
            <div className="field ge-span2">
              <div className="seg wide" role="group" aria-label="Handles">
                {(["smooth", "corner"] as const).map((m) => (
                  <button key={m} aria-pressed={sel.mode === m} onClick={() => setA((a) => {
                    a.mode = m;
                    if (m === "smooth" && showIn && showOut) { const u0 = unit(a.hout); const L = len(a.hin); a.hin = { x: -u0.x * L, y: -u0.y * L }; }
                  })}>{m === "smooth" ? "Smooth" : "Corner"}</button>
                ))}
              </div>
            </div>
          </div>
          <More id="gait.handles" label="Handles">
            <div className="ge-grid2">
            {showIn && <NumField label="In handle" unit="mm" value={len(sel.hin)} onCommit={(v) => setLen("hin", v)} />}
            {showIn && <NumField label="In angle" unit="°" value={deg(sel.hin)} onCommit={(v) => setAng("hin", v)} disabled={path.stanceFlat && selIdx === n - 1 && sel.mode === "smooth"} />}
            {showOut && <NumField label="Out handle" unit="mm" value={len(sel.hout)} onCommit={(v) => setLen("hout", v)} />}
            {showOut && <NumField label="Out angle" unit="°" value={deg(sel.hout)} onCommit={(v) => setAng("hout", v)} disabled={path.stanceFlat && selIdx === 0 && sel.mode === "smooth"} />}
            </div>
          </More>
        </section>
      )}

      <section>
        <More id="gait.step" label="Details">
          <dl className="ge-stats">
            <dt>Foot speed</dt><dd className="num"><Roll>{`${check.timing.stanceSpeed.toFixed(0)} mm/s`}</Roll></dd>
            <dt>Peak hip</dt><dd className={`num ${check.peakHip > check.allowedPeak ? "bad" : ""}`}><Roll>{`${check.peakHip.toFixed(2)} turns/s`}</Roll></dd>
            <dt>Peak knee</dt><dd className={`num ${check.peakKnee > check.allowedPeak ? "bad" : ""}`}><Roll>{`${check.peakKnee.toFixed(2)} turns/s`}</Roll></dd>
            <dt>Allowed peak</dt><dd className="num"><Roll>{`${check.allowedPeak.toFixed(2)} turns/s`}</Roll></dd>
          </dl>
          <div className="ge-row">
            <span>Stance line</span>
            <div className="seg">
              <button aria-pressed={path.stanceFlat} onClick={() => edit((p) => { p.stanceFlat = true; })}>Flat</button>
              <button aria-pressed={!path.stanceFlat} onClick={() => edit((p) => { p.stanceFlat = false; })}>Curve</button>
            </div>
          </div>
          <NumField label="Stance" unit="%" value={path.stance * 100}
            onCommit={(v) => edit((p) => { p.stance = Math.min(G.stance[1], Math.max(G.stance[0], v / 100)); })} />
        </More>
      </section>
    </aside>
  );
}

// ---------------------------------------------------------------- timing strip

function TimingStrip({ active, playing, toggle, path, playhead, setPlayhead, edit, graphs, setGraphs }: {
  active: boolean; playing: boolean; toggle: () => void;
  graphs: boolean; setGraphs: (v: boolean) => void;
  path: GaitPath; playhead: number; setPlayhead: (t: number) => void;
  edit: (fn: (p: GaitPath) => void) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const tip = useTip();
  const mode = useRef<"split" | "scrub" | null>(null);
  const [liveStance, setLiveStance] = useState<number | null>(null);
  const stance = liveStance ?? path.stance;
  useEffect(() => { if (!active) { mode.current = null; setLiveStance(null); } }, [active]); // a hidden strip can't measure a drag
  const frac = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  return (
    <div className="ts">
      <TipWrap tip={<>{playing ? "Pause" : "Play one step on a loop"}<kbd>P</kbd></>}>
        <button className="ts-play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
          {playing ? <Pause size={18} strokeWidth={1.5} fill="currentColor" aria-hidden /> : <Play size={18} strokeWidth={1.5} fill="currentColor" aria-hidden />}
        </button>
      </TipWrap>
      <div
        ref={bar}
        className="ts-bar"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const f = frac(e);
          mode.current = (e.target as Element).closest(".ts-split") ? "split" : "scrub";
          if (mode.current === "scrub") setPlayhead(f * path.stepTime);
        }}
        onPointerMove={(e) => {
          if (!mode.current) return;
          const f = frac(e);
          if (mode.current === "split") setLiveStance(Math.round(Math.min(G.stance[1], Math.max(G.stance[0], f)) * 100) / 100);
          else setPlayhead(f * path.stepTime);
        }}
        onPointerUp={() => {
          if (mode.current === "split" && liveStance !== null && liveStance !== path.stance) edit((p) => { p.stance = liveStance; });
          setLiveStance(null);
          mode.current = null;
        }}
        onPointerCancel={() => { setLiveStance(null); mode.current = null; }}
      >
        {/* the capstan cable pays out as the step plays */}
        <div className="ts-cable" style={{ "--v": playhead / path.stepTime } as React.CSSProperties}><i className="cable" /></div>
        <div className="ts-seg">
          <div className="ts-stance" style={{ width: `${stance * 100}%` }}>Stance <span className="num"><Roll>{`${Math.round(stance * 100)}%`}</Roll></span></div>
          <div className="ts-split" {...tip("Drag to change how long the foot stays down")} />
          <div className="ts-swing">Swing</div>
        </div>
        <div className="ts-head drum" style={{ left: `${(playhead / path.stepTime) * 100}%`, "--v": playhead / path.stepTime } as React.CSSProperties} />
      </div>
      <NumField label="Step time" unit="s" step={0.05} value={path.stepTime}
        onCommit={(v) => edit((p) => { p.stepTime = Math.min(G.step_time[1], Math.max(G.step_time[0], v)); })} />
      <IconBtn name="Graphs" tip="Motor speed and joint angles over one step" icon={ChartLine} aria-expanded={graphs} onClick={() => setGraphs(!graphs)} />
    </div>
  );
}

// ---------------------------------------------------------------- plots

function Plot({ title, series, lo, hi, band, limitLine, playhead, T, stance, fmt }: {
  title: string; series: { v: number[]; color: string; dash?: string; name: string }[];
  lo: number; hi: number; band?: [number, number]; limitLine?: number; playhead: number; T: number; stance: number;
  fmt: (v: number) => string;
}) {
  const W = 300, H = 96, pad = 4;
  const sx = (i: number, n: number) => pad + (i / Math.max(1, n - 1)) * (W - 2 * pad);
  const sy = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
  const last = series[0].v.length;
  return (
    <figure className="plot">
      <figcaption>
        <span className="plot-t">{title}</span>
        <span className="plot-legend">
          {series.length > 1 && series.map((s) => (
            <span key={s.name}><svg width="14" height="6"><line x1="0" y1="3" x2="14" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash} /></svg>{s.name}</span>
          ))}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="plot-svg">
        <rect x={pad} y={0} width={(W - 2 * pad) * stance} height={H} fill="var(--paper)" />
        {band && (
          <>
            <rect x={0} y={0} width={W} height={Math.max(0, sy(band[1]))} fill="var(--paper-2)" />
            <rect x={0} y={sy(band[0])} width={W} height={Math.max(0, H - sy(band[0]))} fill="var(--paper-2)" />
          </>
        )}
        {limitLine !== undefined && (
          <line x1={0} x2={W} y1={sy(limitLine)} y2={sy(limitLine)} stroke="var(--fault)" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        )}
        {series.map((s) => (
          <polyline key={s.name} fill="none" stroke={s.color} strokeWidth={1.5} strokeDasharray={s.dash} vectorEffect="non-scaling-stroke"
            points={s.v.map((v, i) => (Number.isFinite(v) ? `${sx(i, last)},${sy(v)}` : "")).filter(Boolean).join(" ")} />
        ))}
        <line x1={pad + (playhead / T) * (W - 2 * pad)} x2={pad + (playhead / T) * (W - 2 * pad)} y1={0} y2={H} stroke="var(--capstan)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="plot-axis num"><span><Roll>{fmt(hi)}</Roll></span><span><Roll>{fmt(lo)}</Roll></span></div>
    </figure>
  );
}

function Plots({ check, playhead, path }: { check: CheckResult; playhead: number; path: GaitPath }) {
  const s = check.samples;
  const hip = s.map((x) => x.hip), knee = s.map((x) => x.knee);
  const hv = s.map((x) => Math.abs(x.hipVel)), kv = s.map((x) => Math.abs(x.kneeVel));
  const vmax = Math.max(check.allowedPeak * 1.15, ...hv.filter(Number.isFinite), ...kv.filter(Number.isFinite));
  const common = { playhead, T: path.stepTime, stance: path.stance };
  return (
    <div className="plots">
      <Plot title="Motor speed, turns/s" series={[{ v: hv, color: "var(--ink)", name: "Hip" }, { v: kv, color: "var(--graphite)", dash: "3 2", name: "Knee" }]}
        lo={0} hi={vmax} limitLine={check.allowedPeak} fmt={(v) => v.toFixed(0)} {...common} />
      <Plot title="Hip, turns" series={[{ v: hip, color: "var(--ink)", name: "Hip" }]}
        lo={HIP_LIM[0] - 0.15} hi={HIP_LIM[1] + 0.15} band={[HIP_LIM[0], HIP_LIM[1]]} fmt={(v) => v.toFixed(1)} {...common} />
      <Plot title="Knee, turns" series={[{ v: knee, color: "var(--ink)", name: "Knee" }]}
        lo={KNEE_LIM[0] - 0.15} hi={KNEE_LIM[1] + 0.15} band={[KNEE_LIM[0], KNEE_LIM[1]]} fmt={(v) => v.toFixed(1)} {...common} />
    </div>
  );
}
