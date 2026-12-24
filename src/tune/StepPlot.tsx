// Commanded against measured position, straight from the recorded samples.
import { useLayoutEffect, useRef, useState } from "react";
import { BAND } from "./metrics";
import type { Run } from "./tuner";

const PAD = { left: 64, right: 24, top: 72, bottom: 40 };
const END = 1200;
/** Round tick distance giving about five ticks. */
export function tick(span: number) {
  const raw = span / 5, p = 10 ** Math.floor(Math.log10(raw));
  return p * ([1, 2, 5].find((m) => m * p >= raw * 0.999) ?? 10);
}
export function StepPlot({ run, compare }: { run?: Run; compare?: Run }) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const o = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(host.current!);
    return () => o.disconnect();
  }, []);
  const m = run?.metrics;
  const shown = [run, compare].filter((r) => !!r);
  const values = shown.flatMap((r) => r.records.flatMap((p) => [p.pos - r.records[0].cmd, p.cmd - r.records[0].cmd]));
  const low = Math.min(0, ...values), high = Math.max(values.length ? 0 : 0.01, ...values);
  const span = high - low || 0.01, y0 = low - span * 0.08, y1 = high + span * 0.08;
  const { w, h } = size;
  const X = (ms: number) => PAD.left + (ms / END) * (w - PAD.left - PAD.right);
  const Y = (v: number) => h - PAD.bottom - ((v - y0) / (y1 - y0)) * (h - PAD.top - PAD.bottom);
  const line = (r: Run) => r.records.map((p, i) => `${i ? "L" : "M"}${X(p.us / 1000).toFixed(1)} ${Y(p.pos - r.records[0].cmd).toFixed(1)}`).join("");
  const step = tick(y1 - y0), ticks: number[] = [];
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) ticks.push(Math.abs(v) < step / 2 ? 0 : v);
  const near = at !== null && run?.records.length
    ? run.records.reduce((a, b) => (Math.abs(b.us / 1000 - at) < Math.abs(a.us / 1000 - at) ? b : a)) : null;
  return (
    <div className="tune-plot" ref={host}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={run ? "Commanded and measured position over time" : "Empty step plot"}
          onPointerMove={(e) => setAt(((e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left) / (w - PAD.left - PAD.right)) * END)}
          onPointerLeave={() => setAt(null)}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={w - PAD.right} y1={Y(v)} y2={Y(v)} stroke="var(--rule-strong)" strokeWidth={v ? 0.5 : 1} />
              <text x={PAD.left - 10} y={Y(v) + 4} textAnchor="end">{v.toFixed(Math.max(0, Math.min(5, -Math.floor(Math.log10(step)))))}</text>
            </g>
          ))}
          {[0, 200, 400, 600, 800, 1000, 1200].map((t) => (
            <text key={t} x={X(t)} y={h - PAD.bottom + 24} textAnchor={t === END ? "end" : "middle"}>{t}{t === END ? " ms" : ""}</text>
          ))}
          {m && <rect x={X(m.at)} width={X(m.end) - X(m.at)} y={Math.min(Y(m.delta * (1 - BAND)), Y(m.delta * (1 + BAND)))}
            height={Math.abs(Y(m.delta * (1 - BAND)) - Y(m.delta * (1 + BAND)))} fill="var(--ink)" opacity={0.07} />}
          {compare && <path d={line(compare)} fill="none" stroke="#a4a49e" strokeWidth={1.5} strokeLinejoin="round" />}
          {m && <path d={`M${X(0)} ${Y(0)}H${X(m.at)}V${Y(m.delta)}H${X(m.end)}V${Y(0)}H${X(END)}`} fill="none" stroke="var(--ink)" strokeWidth={1.5} />}
          {run && <path d={line(run)} fill="none" stroke="var(--capstan)" strokeWidth={2} strokeLinejoin="round" />}
          {near && run && (
            <g pointerEvents="none">
              <line x1={X(near.us / 1000)} x2={X(near.us / 1000)} y1={PAD.top} y2={h - PAD.bottom} stroke="var(--graphite-2)" strokeWidth={1} />
              <circle cx={X(near.us / 1000)} cy={Y(near.pos - run.records[0].cmd)} r={4} fill="#fff" stroke="var(--capstan)" strokeWidth={2} />
              <text className="tune-read" x={X(near.us / 1000) + (X(near.us / 1000) > w - 200 ? -10 : 10)} y={PAD.top + 12} textAnchor={X(near.us / 1000) > w - 200 ? "end" : "start"}>
                {(near.us / 1000).toFixed(0)} ms · {(near.pos - run.records[0].cmd).toFixed(4)}
              </text>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
