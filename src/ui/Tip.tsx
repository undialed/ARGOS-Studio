// Hover / focus tips: details stay out of the way until you point at something.
// First tip waits a moment; moving straight to the next one shows it at once, with no fade
// (like macOS tooltips, and so scanning a row of items doesn't feel slow).
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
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

export function TipLayer({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<TipState>(null);
  const timer = useRef(0);
  const lastHide = useRef(0);
  const shown = useRef(false);
  const anchor = useRef<Element>(null);
  const words = useRef<ReactNode>(null);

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
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [hide]);

  // An item that goes away on its own never sends a mouse leave.
  useEffect(() => {
    if (!tip) return;
    const gone = new MutationObserver(() => { if (!anchor.current?.isConnected) hide(); });
    gone.observe(document.body, { childList: true, subtree: true });
    return () => gone.disconnect();
  }, [tip, hide]);

  const bind: Bind = useCallback((content) => ({
    onMouseEnter: (e) => show(e.currentTarget, content),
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
            // Centered on its item, but never past the window edge.
            const half = (el?.offsetWidth ?? 0) / 2 + 8;
            if (el && !tip.side) el.style.left = `${Math.max(half, Math.min(window.innerWidth - half, tip.x))}px`;
          }}>
          {tip.content}
        </div>
      )}
    </Ctx.Provider></Refresh.Provider>
  );
}

/** Small round button whose tip holds the explanation. */
export function InfoDot({ tip, glyph = "?", icon: Icon, label = "More information" }: { tip: ReactNode; glyph?: string; icon?: LucideIcon; label?: string }) {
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
  name: string; tip?: string; icon: LucideIcon; kind?: "ghost" | "primary" | "";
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
