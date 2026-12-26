import { useEffect, useRef, useState } from "react";
import { CircleStop, OctagonX, Plug, RotateCw, TriangleAlert, X } from "../ui/icons";
import { IconBtn, TipWrap } from "../ui/Tip";
import { fresh, link, released, useLink } from "../link/store";
import { ports, Serial } from "../platform/serial";
import { Demo } from "../link/demo";
import { Joint } from "../link/codec";

const demo = new Demo();
const icon = { size: 18, strokeWidth: 1.5, "aria-hidden": true } as const;
export const transport = (p: string) => (p === "Demo" ? demo : new Serial(p));
// Stop ends the session by design. A new one never resumes motion.
async function reconnect(port: string) {
  await link.disconnect("");
  await new Promise((r) => setTimeout(r, 300)); // native threads let go of the port
  await link.connect(transport(port));
}
const name = (id: number) => (id === 1 ? "Hip" : "Knee");
export function Stop() {
  const s = useLink(), pressed = useRef(false);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.ctrlKey && e.shiftKey && e.code === "Period" && link.get().open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) link.stop();
      }
    }
    const leave = () => void link.disconnect("Window closed");
    window.addEventListener("keydown", key, true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pagehide", leave);
      if (link.get().open) leave();
    };
  }, []);
  return (
    <div className="stop-slot look">
      <TipWrap
        tip={
          <>
            <strong>Stop</strong><br />Releases every joint. The leg drops.<kbd>Ctrl ⇧ .</kbd>
          </>
        }
      >
        <button
          className="stop"
          aria-label="Stop"
          aria-keyshortcuts="Control+Shift+."
          aria-description="Releases every joint. The leg drops."
          disabled={!s.open}
          // On press, not release: holding the button or sliding off it must never delay a stop.
          onPointerDown={(e) => { if (e.button === 0) { pressed.current = true; void link.stop(); } }}
          onClick={(e) => { if (!e.detail || !pressed.current) void link.stop(); pressed.current = false; }} // a key press has no detail
        >
          <OctagonX {...icon} size={20} strokeWidth={2} />
        </button>
      </TipWrap>
    </div>
  );
}
function Fault({ children, dismiss }: { children: React.ReactNode; dismiss?: () => void }) {
  return (
    <div className="link-fault" role="alert">
      <TriangleAlert {...icon} />
      <span>{children}</span>
      {dismiss && (
        <button aria-label="Dismiss" onClick={dismiss}>
          <X {...icon} />
        </button>
      )}
    </div>
  );
}
const disarm = (j: Joint) =>
  j.disarm === "confirmed" && (!j.heartbeatFresh || j.state !== 1) ? "unverified" : j.disarm;

export function LinkStatus() {
  const s = useLink(),
    f = s.frame;
  const [reopening, setReopening] = useState(false);
  const connecting = s.connecting || reopening;
  const plug = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false),
    [list, setList] = useState<string[]>([]);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!popup.current?.contains(target) && !plug.current?.contains(target)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        plug.current?.focus();
      }
      if (/^[1-5]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) setMenu(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);
  const volts = f?.joints.find((j) => Number.isFinite(j.busV))?.busV;
  const moving =
    s.open &&
    !s.stopping &&
    (s.progress !== undefined ||
      (s.busy && !["x", "GAINS", "s", "?", "f"].includes(s.busy)) ||
      (f && !["idle", "standing", "holding"].includes(f.mode)));
  const showDisarm = s.stopping || f?.joints.some((j) => j.disarm !== "none");
  return (
    <div className="connection">
      {/* Over the top of the window on every screen, since the rail has no room for words. */}
      <div className="alerts">
      <div className="link-problems">
        {s.unresolved.map((source) => (
          <Fault key={source}>
            <strong>Cut motor power</strong>
            <br />
            {source} disarm failed
          </Fault>
        ))}
        {s.failed.length > 0 && (
          <Fault>
            <strong>Cut motor power</strong>
            <br />
            {s.failed.map(name).join(" and ")} disarm failed
          </Fault>
        )}
        {f?.joints.map((j) =>
          j.heartbeatFresh && j.errors ? (
            <Fault key={j.id}>
              {name(j.id)} error {j.errors}
            </Fault>
          ) : null,
        )}
        {s.error && <Fault dismiss={link.clearError}>{s.error}</Fault>}
        {(s.open || f) && s.stale && <Fault>Telemetry stale</Fault>}
        {s.open && !s.stale && f && !fresh(f) && <Fault>Joint data stale</Fault>}
      </div>
      {showDisarm && (
        <div className="disarms">
          <strong>{s.stale ? "Disarm unverified" : released(s) ? "Both released" : "Disarm"}</strong>
          {[1, 2].map((id, i) => (
            <div key={id}>
              {name(id)}{" "}
              <span>
                {s.failed.includes(id) ? "failed" : s.stale || !f ? "unknown" : disarm(f.joints[i])}
              </span>
            </div>
          ))}
        </div>
      )}
      </div>
      {moving && (
        <IconBtn kind="" name="End motion" tip="Requests a graceful stop. Walking eases to stand. Interrupted homing may hold or release joints." icon={CircleStop} onClick={() => void link.command(["x"]).catch(() => {})} />
      )}
      {s.open && (
        <TipWrap tip="Battery voltage">
          <span className="link-v">
          <span className="num">{!s.stale && volts !== undefined ? volts.toFixed(1) : "—"} V</span>
        </span>
        </TipWrap>
      )}
      {s.open && !s.ready && !connecting && !s.stopping && (
        <IconBtn kind="" name="Reconnect" tip="Start a new session. Nothing moves until you ask." icon={RotateCw} onClick={() => {
          setMenu(false);
          setReopening(true);
          void reconnect(s.name).finally(() => setReopening(false));
        }} />
      )}
      <IconBtn
        kind=""
        ref={plug}
        name={connecting ? "Connecting…" : s.open ? s.name.split("/").at(-1)! : "Connect"}
        tip={connecting ? undefined : s.open ? (s.ready ? "Connected" : "Not ready. Reconnect to start a new session.") : s.demo ? "Demo offline" : "Choose a port, or try the Demo robot"}
        icon={Plug}
        aria-expanded={menu}
        disabled={connecting}
        onClick={() => {
          setMenu(!menu);
          if (!menu && !s.open) {
            setList([]);
            void ports().then(setList).catch(link.report);
          }
        }}
      >
        <Plug {...icon} />
        {s.open && <span className="link-dot" data-on={s.ready} />}
      </IconBtn>
      {menu && (
        <div className="port-pop" role="menu" ref={popup}>
          {s.open ? (
            <>
              <div>{s.name}</div>
              <TipWrap tip="Request a graceful stop and close the link. Joints may still hold torque.">
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    void link.disconnect();
                  }}
                >
                  Disconnect
                </button>
              </TipWrap>
            </>
          ) : (
            [...list, "Demo"].map((p) => (
              <button
                key={p}
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  void link.connect(transport(p));
                }}
              >
                {p.replace("/dev/cu.", "")}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
