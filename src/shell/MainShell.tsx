// Workspace rail and persistent robot controls.
import { useEffect, useState } from "react";
import { defaultPath, GaitPath } from "../gait/path";
import { LiveIcon, MotionIcon, SimIcon, TuneIcon, WiringIcon } from "../ui/icons";
import { GaitEditor } from "../gait/GaitEditor";
import { lastGait } from "../platform/host";
import { Wiring } from "../wiring/Wiring";
import { TipLayer, useTip } from "../ui/Tip";
import { LinkStatus, Stop } from "./Connection";
import { LookSwitch } from "./LookSwitch";
import { Live } from "../live/Live";
import { SimView } from "../sim/SimView";
import { Tune } from "../tune/Tune";
import "./shell.css";

const WORKSPACES = [
  { key: "1", id: "live", icon: LiveIcon, name: "Live" },
  { key: "2", id: "motion", icon: MotionIcon, name: "Motion" },
  { key: "3", id: "tune", icon: TuneIcon, name: "Tune" },
  { key: "4", id: "sim", icon: SimIcon, name: "Sim" },
  { key: "5", id: "wiring", icon: WiringIcon, name: "Wiring" },
] as const;
type Ws = (typeof WORKSPACES)[number];

export function MainShell() {
  const [ws, setWs] = useState<Ws["id"]>("motion");
  const [glide, setGlide] = useState(false); // the highlight travels for a click, never for a key
  const [gait, setGait] = useState<GaitPath>(() => lastGait() ?? defaultPath());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
      const w = WORKSPACES.find((x) => x.key === e.key);
      if (w) { setGlide(false); setWs(w.id); } // no animation: keyboard action used all the time
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = WORKSPACES.find((w) => w.id === ws)!;

  return (
    <TipLayer><div className="shell">
      <nav className="rail look" aria-label="Workspaces">
        <div className="rail-top" data-tauri-drag-region />
        <div className="brand" role="img" aria-label="ARGOS">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden><path d="M4 18.5 L11 3.5 L18 18.5" fill="none" stroke="var(--ink)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="11" cy="14" r="2.3" fill="var(--capstan)" /></svg>
        </div>
        <div className="rail-tabs">
          <i className="rail-tile" data-glide={glide} style={{ transform: `translateY(${WORKSPACES.indexOf(current) * 44}px)` }} aria-hidden />
          {WORKSPACES.map((w) => <RailItem key={w.id} w={w} on={ws === w.id} go={(by) => { setGlide(by); setWs(w.id); }} />)}
        </div>
        <LinkStatus />
        <LookSwitch />
      </nav>
      <header className="sb look" data-tauri-drag-region>
        {ws !== "motion" && ws !== "wiring" && <h1>{current.name}</h1>}
      </header>
      <Stop />
      <div className="work" data-full={ws === "motion" || ws === "wiring"}>
        {/* stays mounted so the editor keeps its undo history across workspace switches */}
        <GaitEditor active={ws === "motion"} onPathChange={setGait} />
        {ws === "wiring" && <Wiring />}
        {ws === "live" && <Live />}
        {ws === "tune" && <Tune />}
        {ws === "sim" && <SimView gait={gait} />}
      </div>
    </div></TipLayer>
  );
}

function RailItem({ w, on, go }: { w: Ws; on: boolean; go: (byPointer: boolean) => void }) {
  const tip = useTip();
  const Icon = w.icon;
  return (
    <button className="rail-btn" aria-label={w.name} aria-current={on ? "page" : undefined} onClick={(e) => go(e.detail > 0)} {...tip(<>{w.name}<kbd>{w.key}</kbd></>)}>
      <Icon size={18} strokeWidth={1.5} aria-hidden />
    </button>
  );
}
