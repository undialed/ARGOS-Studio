// Pan/zoom SVG viewport in mm. Trackpad: two-finger scroll pans, pinch (ctrl+wheel) zooms around
// the cursor. Mouse: drag empty space to pan. Camera moves 1:1 with input (no smoothing): this is a
// precision drawing surface.
import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type View = { cx: number; cy: number; scale: number }; // centre in world mm (y up), px per mm

/** World box to keep in view (mm, y up), plus px kept clear on each side for floating panels, and at least so many px
    under a height, for what is written there. */
export type Fit = { x0: number; x1: number; y0: number; y1: number; right?: number; pad?: number; under?: readonly [y: number, px: number] };

export type ViewportApi = {
  toWorld: (clientX: number, clientY: number) => { x: number; y: number };
  scale: number;
};

export function Viewport({
  fit, children, onBackgroundPointerDown, className,
}: {
  fit: Fit;
  children: (api: ViewportApi) => ReactNode;
  onBackgroundPointerDown?: (e: React.PointerEvent) => void;
  className?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View>({ cx: 0, cy: -130, scale: 1.6 });
  const touched = useRef(false); // once you pan or zoom, resizing leaves your view alone
  const viewRef = useRef(view);
  viewRef.current = view;

  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (touched.current) return;
    const pad = fit.pad ?? 28, right = fit.right ?? 0;
    const w = Math.max(80, size.w - 2 * pad - right), h = Math.max(80, size.h - 2 * pad);
    const scale = Math.min(w / (fit.x1 - fit.x0), h / (fit.y1 - fit.y0), 3);
    const cy = (fit.y0 + fit.y1) / 2, short = fit.under ? Math.max(0, fit.under[1] - (size.h / 2 + (fit.under[0] - cy) * scale)) : 0;
    setView({ scale, cx: (fit.x0 + fit.x1) / 2 + right / 2 / scale, cy: cy - short / scale });
  }, [size, fit.x0, fit.x1, fit.y0, fit.y1, fit.right, fit.pad, fit.under]);

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const r = ref.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: v.cx + (clientX - r.left - r.width / 2) / v.scale, y: v.cy - (clientY - r.top - r.height / 2) / v.scale };
  }, []);

  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const k = Math.exp(-e.deltaY * 0.01);
        const scale = Math.min(12, Math.max(Math.min(0.6, v.scale), v.scale * k));
        const p = toWorld(e.clientX, e.clientY);
        // keep the point under the cursor fixed
        setView({ scale, cx: p.x - (p.x - v.cx) * (v.scale / scale), cy: p.y - (p.y - v.cy) * (v.scale / scale) });
      } else {
        setView({ ...v, cx: v.cx + e.deltaX / v.scale, cy: v.cy - e.deltaY / v.scale });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [toWorld]);

  const pan = useRef<{ id: number; x: number; y: number; v: View } | null>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.target !== e.currentTarget && !(e.target as Element).hasAttribute("data-bg")) return;
    onBackgroundPointerDown?.(e);
    if (e.button !== 0 && e.button !== 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: viewRef.current };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pan.current;
    if (!p || p.id !== e.pointerId) return;
    touched.current = true;
    setView({ ...p.v, cx: p.v.cx - (e.clientX - p.x) / p.v.scale, cy: p.v.cy + (e.clientY - p.y) / p.v.scale });
  };
  const onPointerUp = (e: React.PointerEvent) => { if (pan.current?.id === e.pointerId) pan.current = null; };

  const vw = size.w / view.scale, vh = size.h / view.scale;
  return (
    <svg
      ref={ref}
      className={className}
      viewBox={`${view.cx - vw / 2} ${-view.cy - vh / 2} ${vw} ${vh}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ display: "block", width: "100%", height: "100%", touchAction: "none" }}
    >
      <rect data-bg x={view.cx - vw / 2} y={-view.cy - vh / 2} width={vw} height={vh} fill="transparent" />
      {children({ toWorld, scale: view.scale })}
    </svg>
  );
}
