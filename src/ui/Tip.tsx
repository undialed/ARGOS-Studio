// Hover / focus tips: details stay out of the way until you point at something.
// First tip waits a moment; moving straight to the next one shows it at once, with no fade
// (like macOS tooltips, and so scanning a row of items doesn't feel slow).
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Icon } from "./icons";
import "./tip.css";

type TipState = { content: ReactNode; x: number; y: number; above: boolean; side: boolean; instant: boolean } | null;
type Bind = (content: ReactNode) => {
  onMouseEnter: (e: React.MouseEvent<Element>) => void;
  onMouseLeave: () => void;
  onFocus: (e: React.FocusEvent<Element>) => void;
  onBlur: () => void;
};
/** Give the tip on screen new words when its item changes under a still pointer. */
const Refresh = createContext<(el: Element | null, content: ReactNode) => void>(() => {});
const Ctx = createContext<Bind>(() => ({ onMouseEnter() {}, onMouseLeave() {}, onFocus() {}, onBlur() {} }));
export const useTip = () => useContext(Ctx);

const DELAY = 350, GRACE = 300;
const still = (e: { clientX: number; clientY: number }, p: { x: number; y: number } | null) => !!p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4;

export function TipLayer({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<TipState>(null);
  const timer = useRef(0);
  const lastHide = useRef(0);
  const shown = useRef(false);
  const anchor = useRef<Element>(null);
  const words = useRef<ReactNode>(null);
  const pressed = useRef<{ x: number; y: number }>(null); // the last click, until the pointer moves away from it

  const show = useCallback((el: Element, content: ReactNode) => {
    clearTimeout(timer.current);
    anchor.current = el;
    words.current = content;
    const r = el.getBoundingClientRect();
    const side = !!el.closest(".rail"); // beside the rail, so it never covers the next icon
    const above = !side && r.bottom + 120 > window.innerHeight;
    const next = side
      ? { content, x: r.right + 8, y: r.top + r.height / 2, above, side }
      : { content, x: r.left + r.width / 2, y: above ? r.top - 8 : r.bottom + 8, above, side };
    const warm = shown.current || performance.now() - lastHide.current < GRACE;
    if (warm) { shown.current = true; setTip({ ...next, instant: true }); return; }
    timer.current = window.setTimeout(() => { if (!el.isConnected) return; shown.current = true; setTip({ ...next, content: words.current, instant: false }); }, DELAY);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    if (shown.current) lastHide.current = performance.now();
    shown.current = false;
    anchor.current = null;
    setTip(null);
  }, []);
  const refresh = useCallback((el: Element | null, content: ReactNode) => {
    if (!el || el !== anchor.current) return;
    words.current = content;
    setTip((t) => t && { ...t, content });
  }, []);

  // a click or key may remove the element under the pointer, so never leave a tip behind
  useEffect(() => {
    const press = (e: PointerEvent) => { pressed.current = { x: e.clientX, y: e.clientY }; hide(); };
    const move = (e: PointerEvent) => { if (!still(e, pressed.current)) pressed.current = null; };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [hide]);

  // The second half of a double click belongs to what the first half pressed, not to what that put under the pointer.
  useEffect(() => {
    let first: Element | null = null;
    const click = (e: MouseEvent) => {
      const on = (e.target as Element).closest?.("button, a, input, select, summary, [role=button], [role=menuitem]") ?? null;
      if (e.detail < 2) first = on;
      else if (on && on !== first && !on.matches(".stop")) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("click", click, true);
    return () => window.removeEventListener("click", click, true);
  }, []);

  // An item that goes away on its own never sends a mouse leave.
  useEffect(() => {
    if (!tip) return;
    const gone = new MutationObserver(() => { if (!anchor.current?.isConnected) hide(); });
    gone.observe(document.body, { childList: true, subtree: true });
    return () => gone.disconnect();
  }, [tip, hide]);

  const bind: Bind = useCallback((content) => ({
    onMouseEnter: (e) => {
      // What a click just put under a still pointer was not pointed at: its tip would only cover what the click opened.
      // A click on a "?" also comes by here, and does ask for its tip.
      if (e.type === "mouseenter" && still(e, pressed.current)) return;
      show(e.currentTarget, content);
    },
    onMouseLeave: hide,
    onFocus: (e) => { if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget, content); },
    onBlur: hide,
  }), [show, hide]);

  return (
    <Refresh.Provider value={refresh}><Ctx.Provider value={bind}>
      {children}
      {tip && (
        <div role="tooltip" className={`tip look${tip.above ? " above" : ""}${tip.side ? " side" : ""}${tip.instant ? " instant" : ""}`}
          style={{ left: tip.x, top: tip.y }}
          ref={(el) => {
            if (!el) return;
            // Centered on its item, but never past the window edge.
            const half = el.offsetWidth / 2 + 8, tall = el.offsetHeight, room = window.innerHeight - 8, rest = tip.side ? -tall / 2 : tip.above ? -tall : 0; // what its transform moves it by
            const from = anchor.current?.closest(".work")?.getBoundingClientRect().left ?? 0; // nor over the sidebar
            if (!tip.side) el.style.left = `${Math.max(from + half, Math.min(window.innerWidth - half, tip.x))}px`;
            // A tall one goes where there is room for all of it: over its item, or else a little higher or lower.
            const over = (anchor.current?.getBoundingClientRect().top ?? 0) - 8 - tall;
            const top = !tip.side && tip.y + rest + tall > room && over >= 8 ? over : tip.y + rest;
            el.style.top = `${Math.max(8, Math.min(room - tall, top)) - rest}px`;
          }}>
          {tip.content}
        </div>
      )}
    </Ctx.Provider></Refresh.Provider>
  );
}

/** Small round button whose tip holds the explanation. */
export function InfoDot({ tip, glyph = "?", icon: Icon, label = "More information" }: { tip: ReactNode; glyph?: string; icon?: Icon; label?: string }) {
  const b = useTip()(tip);
  return <button type="button" className={Icon ? "btn ghost icon" : "info-dot"} aria-label={label} {...b} onClick={b.onMouseEnter}>{Icon ? <Icon size={18} strokeWidth={1.5} aria-hidden /> : glyph}</button>;
}

/** Wrapper so disabled buttons (which get no pointer events) can still explain themselves. */
export function TipWrap({ tip, children }: { tip: ReactNode; children: ReactNode }) {
  const el = useRef<HTMLSpanElement>(null), refresh = useContext(Refresh);
  useEffect(() => refresh(el.current, tip));
  return <span className="tip-wrap" ref={el} {...useTip()(tip)}>{children}</span>;
}

/** A button that shows only its icon; hover or focus names it and says what it does. */
export function IconBtn({ name, tip, icon: Icon, kind = "ghost", children, ...rest }: {
  name: string; tip?: string; icon: Icon; kind?: "ghost" | "primary" | "";
} & React.ComponentProps<"button">) {
  tip = tip && tip[0].toUpperCase() + tip.slice(1);
  return (
    <TipWrap tip={<><strong>{name}</strong>{tip && <><br />{tip}</>}</>}>
      <button type="button" className={`btn icon ${kind}`} aria-label={name} aria-description={tip} {...rest}>
        {children ?? <Icon size={18} strokeWidth={1.5} aria-hidden />}
      </button>
    </TipWrap>
  );
}

/** Collapsed by default; remembers whether you left it open. */
export function useOpen(id: string): [boolean, (v: boolean) => void] {
  const key = `argos.open.${id}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) === "1");
  return [open, (v) => { setOpen(v); localStorage.setItem(key, v ? "1" : "0"); }];
}

export function More({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useOpen(id);
  return (
    <div className="more">
      <button type="button" className="more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron />{label}
      </button>
      {open && <div className="more-body">{children}</div>}
    </div>
  );
}
export const Chevron = () => (
  <svg className="chev" width="8" height="8" viewBox="0 0 8 8" aria-hidden><path d="M2.5 1 L5.5 4 L2.5 7" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
);
