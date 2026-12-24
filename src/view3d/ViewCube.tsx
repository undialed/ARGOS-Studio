// View cube: click a face, edge or corner to look from there, drag it to orbit, arrows turn the view.
import { memo, useRef } from "react";
import { House } from "lucide-react";
import { TipWrap } from "../ui/Tip";
import { dot, facets, V3 } from "./cube";
import { axes, roll, step, toward, View } from "./orbit";
import "./cube.css";

const R = 34; // px from the cube's middle to a face
const arrows = [
  ["Look from higher", 0, 1, 0], ["Look from further right", 1, 0, 90], ["Look from lower", 0, -1, 180], ["Look from further left", -1, 0, 270],
] as const;

export const ViewCube = memo(function ViewCube({ view, go, drag, home }: {
  view: View; go: (to: (from: View) => View, animate: boolean) => void; drag: (right: number, up: number) => void; home: (animate: boolean) => void;
}) {
  const grip = useRef({ id: -1, x: 0, y: 0, moved: false });
  const [right, up, out] = axes(view);
  const at = (p: V3) => [R * dot(p, right), -R * dot(p, up)] as const;
  const press = (to: (from: View) => View) => ({
    // a click from the keyboard has detail 0 and moves at once
    onClick: (e: React.MouseEvent) => { if (!grip.current.moved) go(to, e.detail > 0); },
  });
  return (
    <div className="cube" role="group" aria-label="View">
      <svg viewBox="-72 -72 144 144" width="144" height="144"
        onPointerDown={(e) => { if (e.button === 0) grip.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e) => {
          const g = grip.current;
          if (g.id !== e.pointerId) return;
          const dx = e.clientX - g.x, dy = e.clientY - g.y;
          if (!g.moved && Math.hypot(dx, dy) < 4) return;
          if (!g.moved) e.currentTarget.setPointerCapture(e.pointerId);
          Object.assign(g, { x: e.clientX, y: e.clientY, moved: true });
          drag(-dx * 1.2, dy * 1.2);
        }}
        onPointerUp={() => { grip.current.id = -1; }} onPointerCancel={() => { grip.current.id = -1; }}>
        {facets.filter((f) => dot(f.dir, out) > 0.02).map((f) => {
          const [ux, uy] = at(f.right), [vx, vy] = at(f.up), [x, y] = at(f.dir);
          const face = f.kind === "face";
          return (
            <g key={f.name} className={`cube-${f.kind}`} role="button" aria-label={f.name} tabIndex={face ? 0 : -1}
              {...press((v) => toward(f.dir, v))}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault(); e.stopPropagation();
                go((v) => toward(f.dir, v), false);
              }}>
              <path d={`M${f.points.map((p) => at(p).map((n) => n.toFixed(2)).join(" ")).join("L")}Z`} />
              {face && <text transform={`matrix(${[ux, uy, -vx, -vy].map((n) => (n / R).toFixed(4)).join(" ")} ${x.toFixed(2)} ${y.toFixed(2)})`} dy="0.35em">{f.name}</text>}
            </g>
          );
        })}
        {arrows.map(([name, r, u, turn]) => (
          <g key={name} className="cube-arrow" role="button" aria-label={name} tabIndex={0} transform={`rotate(${turn})`} {...press((v) => step(v, r, u))}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); go((v) => step(v, r, u), false); } }}>
            <rect x="-13" y="-72" width="26" height="15" /><path d="M0 -69L6.5 -60H-6.5Z" />
          </g>
        ))}
        {([["Turn the picture left", -1], ["Turn the picture right", 1]] as const).map(([name, way]) => (
          <g key={name} className="cube-arrow" role="button" aria-label={name} tabIndex={0} transform={`scale(${way} 1)`} {...press((v) => roll(v, way))}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); go((v) => roll(v, way), false); } }}>
            <path className="cube-hit" d="M20.1 -61.8A65 65 0 0 1 56.3 -32.5" /><path className="cube-arc" d="M20.1 -61.8A65 65 0 0 1 50.6 -40.8" /><path d="M56.8 -32L45.6 -37.2L54.6 -44.9Z" />
          </g>
        ))}
      </svg>
      <TipWrap tip="Reset the view"><button className="btn ghost icon" aria-label="Reset the view" onClick={(e) => home(e.detail > 0)}><House size={16} strokeWidth={1.5} aria-hidden /></button></TipWrap>
    </div>
  );
});
