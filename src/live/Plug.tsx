// Connecting by hand: a cable hangs in from the right, and its plug goes into the robot.
// This is the part you can grab. The cable and plug you see are drawn in the 3D view, so the legs can pass in front of them.
// Plugging in only opens the list of ports. Nothing is sent until you pick one, and pulling can never move a joint.
import { RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { link, useLink } from "../link/store";
import { ports } from "../platform/serial";
import { transport } from "../shell/Connection";
import { useTip } from "../ui/Tip";
import type { LeadApi } from "../view3d/RobotView";
import { useCorner } from "../themes";

type Spring = { x: number; v: number; to: number };
const at = (x: number): Spring => ({ x, v: 0, to: x });
/** One frame of a spring that settles in about a third of a second. True while it moves. */
function step(s: Spring, dt: number) {
  const w = (2 * Math.PI) / 0.34;
  for (let t = dt; t > 1e-6; t -= 0.004) {
    const h = Math.min(t, 0.004);
    s.v += (w * w * (s.to - s.x) - 1.6 * w * s.v) * h;
    s.x += s.v * h;
  }
  if (Math.abs(s.to - s.x) > 0.1 || Math.abs(s.v) > 1) return true;
  s.x = s.to;
  s.v = 0;
  return false;
}
const REACH = 44; // px from the socket where the plug snaps in
export type PlugApi = { port(x: number, y: number): void };

export function Plug({ ref, lead }: { ref: RefObject<PlugApi | null>; lead: RefObject<LeadApi | null> }) {
  const corner = useCorner(), s = useLink(), tip = useTip()(s.open ? "Connected. Disconnect with the plug button in the sidebar." : <><strong>Connect</strong><br />Drag the plug into the robot</>);
  const svg = useRef<SVGSVGElement>(null), plug = useRef<SVGGElement>(null), list = useRef<HTMLDivElement>(null);
  const [names, setNames] = useState<string[] | null>(null);
  const inside = s.open || s.connecting || !!names;
  const now = useRef({ inside, port: null as null | [number, number], held: null as null | { id: number; dx: number; dy: number }, near: false, x: at(0), y: at(0), k: at(0), raf: 0, last: 0, placed: false });
  now.current.inside = inside;

  const draw = () => {
    const n = now.current, el = svg.current;
    if (!el || !n.port) return;
    const { clientWidth: w, clientHeight: h } = el, [px, py] = n.port, x1 = w + 8, y1 = h - 72;
    lead.current?.place({ x: n.x.x, y: n.y.x, x1, y1, sag: Math.max(0, 150 - 0.2 * Math.hypot(x1 - n.x.x, y1 - n.y.x)), k: Math.max(0, Math.min(1, n.k.x / 100)) });
    plug.current!.setAttribute("transform", `translate(${n.x.x.toFixed(1)} ${n.y.x.toFixed(1)})`);
    const l = list.current; // beside the socket, but always whole
    if (l) Object.assign(l.style, { left: `${Math.max(l.offsetWidth / 2 + 12, Math.min(w - l.offsetWidth / 2 - 12, px))}px`, top: `${Math.max(l.offsetHeight + 12, py - 36)}px` });
  };
  const wake = () => {
    const n = now.current;
    if (n.raf) return;
    n.last = performance.now();
    const tick = (t: number) => {
      const el = svg.current;
      n.raf = 0;
      if (!el || !n.port) return;
      const dt = Math.min(0.04, (t - n.last) / 1000);
      n.last = t;
      if (!n.held) {
        n.x.to = n.inside ? n.port[0] : el.clientWidth - 150;
        n.y.to = n.inside ? n.port[1] : el.clientHeight * 0.62;
      }
      n.k.to = n.inside || (n.held && n.near) ? 100 : 0; // how far it is in, %
      if (!n.placed || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        for (const s of [n.x, n.y, n.k]) { s.x = s.to; s.v = 0; }
        n.placed = true;
      }
      const moving = [n.x, n.y, n.k].map((s) => step(s, dt)).some(Boolean);
      draw();
      if (moving || n.held) n.raf = requestAnimationFrame(tick);
    };
    n.raf = requestAnimationFrame(tick);
  };
  useImperativeHandle(ref, () => ({
    port(x, y) {
      const n = now.current, old = n.port;
      if (old && Math.abs(old[0] - x) < 0.1 && Math.abs(old[1] - y) < 0.1) return;
      n.port = [x, y];
      // A plug that sits in the robot turns with it, with no lag.
      if (old && n.inside && !n.held && Math.hypot(n.x.x - old[0], n.y.x - old[1]) < 1) { n.x = at(x); n.y = at(y); }
      draw();
      wake();
    },
  }), []);
  useEffect(wake, [inside]);
  useLayoutEffect(draw, [names]); // the ports can arrive after the plug has settled
  useEffect(() => {
    const o = new ResizeObserver(wake);
    o.observe(svg.current!);
    return () => { o.disconnect(); cancelAnimationFrame(now.current.raf); now.current.raf = 0; };
  }, []);
  const ask = () => {
    setNames([]);
    void ports().then((p) => setNames((n) => n && [...p, "Demo"]), (e) => { setNames(null); link.report(e); });
  };
  useEffect(() => {
    if (!names) return;
    if (names.length) list.current?.querySelector("button")?.focus({ focusVisible: false } as FocusOptions);
    const out = (e: PointerEvent) => { if (!list.current?.contains(e.target as Node)) setNames(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setNames(null); };
    window.addEventListener("pointerdown", out, true);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", out, true); window.removeEventListener("keydown", esc); };
  }, [names]);

  const drop = (done: boolean) => {
    const n = now.current;
    if (!n.held) return;
    n.held = null;
    if (done && n.near && !n.inside) ask();
    n.near = false;
    wake();
  };
  const fixed = s.open || s.connecting;
  return (
    <>
      <svg className="plug-air" ref={svg}>
        <g ref={plug} className="plug" data-fixed={fixed} role="button" tabIndex={fixed ? -1 : 0} aria-label="Plug in" {...tip}
          onKeyDown={(e) => { if (e.key !== "Enter" && e.key !== " ") return; e.preventDefault(); if (!fixed && !e.repeat) ask(); }}
          onPointerDown={(e) => {
            if (fixed || e.button) return;
            const n = now.current;
            e.currentTarget.setPointerCapture(e.pointerId);
            n.held = { id: e.pointerId, dx: n.x.x - e.clientX, dy: n.y.x - e.clientY };
            n.x.to = n.x.x;
            n.y.to = n.y.x;
            wake();
          }}
          onPointerMove={(e) => {
            const n = now.current;
            if (n.held?.id !== e.pointerId || !n.port) return;
            const x = e.clientX + n.held.dx, y = e.clientY + n.held.dy;
            n.near = Math.hypot(x - n.port[0], y - n.port[1]) < REACH;
            if (n.near) { n.x.to = n.port[0]; n.y.to = n.port[1]; } // it springs home, and out again if you keep pulling
            else { n.x = at(x); n.y = at(y); }
          }}
          onPointerUp={() => drop(true)} onPointerCancel={() => drop(false)}>
          <rect x="-26" y="-26" width="56" height="52" fill="transparent" />
          <rect className="plug-body" x="-17" y="-19" width="34" height="38" rx={corner(9)} />
        </g>
      </svg>
      {!!names?.length && (
        <div className="plug-list" ref={list} role="menu" aria-label="Choose a port"
          onKeyDown={(e) => { if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault(); }}> {/* the key held to plug in must not also pick */}
          {names.map((p) => <button key={p} type="button" role="menuitem" className="btn" onClick={() => { setNames(null); void link.connect(transport(p)); }}>{p.replace("/dev/cu.", "")}</button>)}
        </div>
      )}
    </>
  );
}
