// 5 · Wiring: pick a build setup, swap any part, and the pin map, wire list, CAN node table and
// checks are re-derived. A swap shows exactly what changes before you apply it.
import { Roll } from "../ui/Roll";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { part, partsFor, Part, ROLE_LABEL, Role } from "./library";
import { DEFAULT_PICKS, diff, Picks, resolve, SETUPS, SetupId, Check } from "./resolve";
import { Diagram, Pick } from "./Diagram";
import { sheetHtml } from "./export";
import { saveTextFile } from "../platform/host";
import { IconBtn, InfoDot, More, useOpen, useTip } from "../ui/Tip";
import { ArrowLeftRight, ArrowRight, Check as Tick, Info, OctagonX, Printer, RotateCcw, TriangleAlert, X } from "../ui/icons";
import { ImuPinout, Thumb } from "./Art";
import { InLook, useLook } from "../themes";
import "./wiring.css";

type Saved = { setup: SetupId; picks: Record<SetupId, Picks> };
const KEY = "argos.wiring";
function load(): Saved {
  const base: Saved = { setup: "full-modules", picks: structuredClone(DEFAULT_PICKS) };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!s || !SETUPS.some((x) => x.id === s.setup)) return base;
    for (const id of Object.keys(base.picks) as SetupId[]) {
      for (const [role, pid] of Object.entries(s.picks?.[id] ?? {})) {
        // drop anything the library no longer knows
        if (typeof pid === "string" && partsFor(role as Role).some((p) => p.id === pid)) base.picks[id][role as Role] = pid;
      }
    }
    return { ...base, setup: s.setup };
  } catch { return base; }
}

type Tab = "pins" | "wires" | "nodes" | "checks";

export function Wiring() {
  const look = useLook(), [saved, setSaved] = useState<Saved>(load);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [tab, setTab] = useState<Tab>("pins");
  const [tablesOpen, setTablesOpen] = useOpen("wiring.tables");
  const tip = useTip();
  const showTab = (id: Tab) => { if (tablesOpen && tab === id) setTablesOpen(false); else { setTab(id); setTablesOpen(true); } };
  const [swapRole, setSwapRole] = useState<Role | null>(null);
  const [candidate, setCandidate] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const svgWrap = useRef<HTMLDivElement>(null);

  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(saved)); }, [saved]);

  const setupId = saved.setup;
  const picks = saved.picks[setupId];
  const r = useMemo(() => resolve(setupId, picks), [setupId, picks]);
  const errors = r.checks.filter((c) => c.level === "error").length;
  const warns = r.checks.filter((c) => c.level === "warn").length;

  const pick = picked && r.parts[picked.role] && (picked.bus === undefined || r.buses[picked.bus]?.nodes[picked.at ?? 0]) ? picked : null;
  const sel = pick?.role ?? null;
  /** Rows in the tables that belong to the picked part's cable. */
  const bus = pick?.bus !== undefined ? r.buses[pick.bus] : undefined;
  const mine = bus ? `${bus.leg} · ${bus.name}` : sel === "imu" ? "IMU" : sel === "host" ? "Host" : "";
  const swappable = (role: Role) => r.setup.roles.includes(role);

  // swap preview
  const preview = useMemo(() => {
    if (!swapRole || !candidate || candidate === r.parts[swapRole]?.id) return null;
    const next = resolve(setupId, { ...picks, [swapRole]: candidate });
    return { next, d: diff(r, next) };
  }, [swapRole, candidate, setupId, picks, r]);

  // The drawer keeps showing its last content while it slides out (swapRole is already null then).
  const [shownRole, setShownRole] = useState<Role | null>(null);
  const lastPreview = useRef(preview);
  if (swapRole) lastPreview.current = preview;
  const drawerRole = swapRole ?? shownRole;
  const drawerPreview = swapRole ? preview : lastPreview.current;

  const openSwap = (role: Role) => { setSwapRole(role); setShownRole(role); setCandidate(r.parts[role]?.id ?? null); };
  const closeSwap = () => setSwapRole(null);
  const apply = () => {
    if (!swapRole || !candidate) return;
    const name = part(candidate).name;
    setSaved((s) => ({ ...s, picks: { ...s.picks, [setupId]: { ...s.picks[setupId], [swapRole]: candidate } } }));
    setSwapRole(null);
    setToast(`${ROLE_LABEL[swapRole]} is now ${name}`);
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!swapRole) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeSwap(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!pick || swapRole) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPicked(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [!pick, swapRole]);
  const main = useRef<HTMLElement>(null);
  useEffect(() => { if (mine && tablesOpen) main.current?.querySelector("tr.on")?.scrollIntoView({ block: "nearest" }); }, [mine, pick?.at, tab, tablesOpen, look]);
  // The picture moves over for the card, and only shrinks if it has to.
  useEffect(() => {
    const el = svgWrap.current!, svg = el.querySelector("svg")!;
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight, ratio = svg.viewBox.baseVal.width / svg.viewBox.baseVal.height;
      const wide = Math.min(w, h * ratio), room = w - 316, k = sel ? Math.min(1, room / wide) : 1;
      const x = sel ? Math.min(0, (room - wide * k) / 2 - ((w - wide) / 2) * k) : 0;
      if (wide > 0 && k > 0) { // names keep their size when the picture gets small
        const scale = (wide * k) / svg.viewBox.baseVal.width;
        if (scale < 1) el.dataset.small = scale < 0.7 ? "tiny" : "yes"; else delete el.dataset.small;
        el.style.setProperty("--type", `${Math.min(24, 12 / scale)}px`);
      }
      el.style.transform = sel ? `translate(${x}px, ${(h * (1 - k)) / 2}px) scale(${k})` : "";
    };
    fit();
    const o = new ResizeObserver(fit);
    o.observe(el);
    return () => o.disconnect();
  }, [!sel, setupId]);

  // keyboard focus moves into the drawer, and back to where it was
  const drawer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!swapRole) return;
    const back = document.activeElement as HTMLElement | null;
    drawer.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    return () => back?.focus({ preventScroll: true });
  }, [swapRole]);

  const resetSetup = () => {
    setSaved((s) => ({ ...s, picks: { ...s.picks, [setupId]: structuredClone(DEFAULT_PICKS[setupId]) } }));
    setToast("Parts reset to what's on ARGOS");
  };
  const isDefault = r.setup.roles.every((role) => r.parts[role]?.id === (DEFAULT_PICKS[setupId][role] ?? r.parts[role]?.id));

  const doExport = async () => {
    try {
      const name = await saveTextFile(`argos-wiring-${setupId}.html`, sheetHtml(r, onPaper(r, errorRoles)), "html", "Wiring sheet");
      if (name) setToast(`Saved ${name}`);
    } catch (e) { setToast(`Save failed: ${(e as Error).message}`); }
  };

  const issuesFor = (role: Role) => r.checks.filter((c) => c.role === role && (c.level === "error" || c.level === "warn"));

  const count = errors ? `${errors} error${errors > 1 ? "s" : ""}` : `${warns} to check`;
  const errorRoles = new Set(r.checks.filter((c) => c.level === "error" && c.role).map((c) => c.role!));

  return (
    <div className="wr look">
      <header className="wr-top" data-tauri-drag-region>
        <h1>Wiring</h1>
        <div className="seg wr-setups" role="group" aria-label="Build setup">
          {SETUPS.map((x) => (
            <button key={x.id} aria-pressed={x.id === setupId} onClick={() => setSaved((v) => ({ ...v, setup: x.id }))}
              {...tip(<><span className="label">{x.name}</span>{x.summary}</>)}>{x.short}</button>
          ))}
        </div>
        <div className="wr-tools">
          {errors + warns > 0 && (
            <button className={`btn wr-count${errors ? " bad" : ""}`} aria-label={count} onClick={() => { setTab("checks"); setTablesOpen(true); }} {...tip(<><strong>{count}</strong><br />Opens the list of checks</>)}>
              {errors ? <OctagonX size={18} strokeWidth={1.5} aria-hidden /> : <TriangleAlert size={18} strokeWidth={1.5} aria-hidden />}
              <span className="num"><Roll>{String(errors || warns)}</Roll></span>
            </button>
          )}
          {!isDefault && <IconBtn name="Reset parts" tip="Back to what's on ARGOS" icon={RotateCcw} onClick={resetSetup} />}
          <button className="btn ghost icon" aria-label="Export" onClick={doExport} {...tip(<><strong>Export</strong><br />Saves a printable sheet with every pin, wire and check</>)}><Printer size={18} strokeWidth={1.5} aria-hidden /></button>
        </div>
      </header>

      {/* ---------------- centre */}
      <section className="wr-main" ref={main} data-tables={tablesOpen}>
        <div className="wr-diagram">
          <div className="wr-canvas" ref={svgWrap} onClick={() => setPicked(null)}>
            <Diagram r={r} picked={pick} onSelect={(p) => setPicked(pick && p.role === pick.role && p.bus === pick.bus && p.at === pick.at ? null : p)} errors={errorRoles} />
          </div>
          {sel && (
            <aside className="wr-info" key={sel} aria-label={ROLE_LABEL[sel]}>
              <div className="wr-info-h">
                <Thumb p={r.parts[sel]!} />
                <span className="wr-part-txt"><span className="wr-role">{ROLE_LABEL[sel]}</span><span className="wr-part-name">{r.parts[sel]!.name}</span></span>
                {swappable(sel) && <button className="btn icon" aria-label="Swap" onClick={() => openSwap(sel)} {...tip(<><strong>Swap</strong><br />Use a different part here</>)}><ArrowLeftRight size={18} strokeWidth={1.5} aria-hidden /></button>}
              </div>
              <PartCard p={r.parts[sel]!} r={r} n={qty(sel, r)} onHub={!swappable(sel)} issues={issuesFor(sel)} />
            </aside>
          )}
          <div className="wr-help">
            <InfoDot icon={Info} label="Diagram key" tip={<>
              <span className="label">Reading the diagram</span>
              <span className="wr-key">Click a part to follow its cable</span>
              <span className="wr-key"><i className="lg can" />CAN bus, a twisted pair</span>
              <span className="wr-key"><i className="lg logic" />Signals and USB</span>
              <span className="wr-key"><i className="lg term" />120 Ω at the end of a bus</span>
              <p>Teensy pin numbers are on its right edge. Each ODrive shows its CAN node number.</p>
            </>} />
          </div>
        </div>

        <div className="wr-tables">
          <div className="wr-tabs">
            {([["pins", "Pins"], ["wires", "Wires"], ["nodes", "Nodes"], ["checks", "Checks"]] as const).map(([id, name]) => (
              <button key={id} aria-expanded={tablesOpen && tab === id} onClick={() => showTab(id)}>{name}</button>
            ))}
          </div>
          {tablesOpen && <div className="wr-table">
            {tab === "pins" && (
              <Grouped rows={r.pins} cols={["Pin", "Function", "Goes to"]}
                cells={(p) => [p.pin, p.fn, p.to]} rowClass={(p) => (p.conflict ? "bad" : "")} mine={mine} />
            )}
            {tab === "wires" && (
              <Grouped rows={r.wires} cols={["Wire", "From", "To"]} note={(w) => w.note}
                cells={(w) => [w.id, w.from, w.to]} rowClass={(w) => (w.kind === "can" || w.kind === "canbus" ? "can" : "")} mine={mine} />
            )}
            {tab === "nodes" && (
              <table>
                <thead><tr><th>Node</th><th>Joint</th><th>Bus</th><th>120 Ω</th></tr></thead>
                <tbody>
                  {r.nodes.map((n) => (
                    <tr key={`${n.leg}${n.joint}`} className={bus && n.leg === bus.leg && (pick!.at === undefined || bus.nodes[pick!.at] === n) ? "on" : ""} {...tip(<><span className="label">{n.leg} {n.joint}</span><dl><dt>In</dt><dd>{n.from}</dd><dt>Out</dt><dd>{n.to}</dd></dl></>)}>
                      <td className="num">{n.node}</td><td>{n.leg} {n.joint}</td><td>{n.bus}</td>
                      <td>{n.term && <span className="wr-on">On</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "checks" && (
              <div className="wr-checks">
                {errors + warns === 0 && <p className="wr-clear">Nothing to fix</p>}
                {r.checks.filter(isIssue).map((c, i) => <CheckRow key={i} c={c} />)}
                <More id="wiring.notes" label="Notes">{r.checks.filter((c) => !isIssue(c)).map((c, i) => <CheckRow key={i} c={c} />)}</More>
              </div>
            )}
          </div>}
        </div>
      </section>

      {/* ---------------- swap drawer (always mounted so it can animate out) */}
      <div className="wr-scrim" data-open={!!swapRole} onClick={closeSwap} />
      <aside ref={drawer} className="wr-drawer" data-open={!!swapRole} aria-hidden={!swapRole} inert={!swapRole}
        onTransitionEnd={(e) => { if (e.target === e.currentTarget && !swapRole) setShownRole(null); }}>
        {drawerRole && (
          <>
            <div className="wr-drawer-h">
              <h2>Swap {ROLE_LABEL[drawerRole].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}</h2>
              <button className="btn ghost icon" aria-label="Close" onClick={closeSwap}><X size={18} strokeWidth={1.5} aria-hidden /></button>
            </div>
            <div className="wr-drawer-body">
              <div className="wr-alts" role="radiogroup">
                {partsFor(drawerRole).map((p) => (
                  <button key={p.id} role="radio" aria-checked={candidate === p.id} className="wr-alt" onClick={() => setCandidate(p.id)}>
                    <Thumb p={p} />
                    <span className="wr-alt-txt">
                      <span className="wr-alt-name">{p.name}</span>
                      {p.id === r.parts[drawerRole]?.id && <span className="wr-alt-sum">In use</span>}
                      {candidate === p.id && <span className="wr-alt-sum">{p.summary}</span>}
                    </span>
                  </button>
                ))}
              </div>
              {drawerPreview && <DiffView d={drawerPreview.d} />}
            </div>
            <div className="wr-drawer-f">
              <button className="btn" onClick={closeSwap}>Cancel</button>
              <button className="btn primary" disabled={!preview} onClick={apply}>Swap part</button>
            </div>
          </>
        )}
      </aside>

      {toast && <div className="wr-toast" role="status">{toast}</div>}
    </div>
  );
}

/** The diagram for the printed sheet: always in the original look, with nothing picked and nothing to press. */
function onPaper(r: ReturnType<typeof resolve>, errors: Set<Role>) {
  const el = document.createElement("div"), root = createRoot(el);
  flushSync(() => root.render(<InLook value="original"><Diagram r={r} picked={null} onSelect={() => {}} errors={errors} /></InLook>));
  el.querySelectorAll(".dg-item").forEach((e) => { for (const a of ["role", "tabindex", "aria-pressed"]) e.removeAttribute(a); });
  const svg = el.innerHTML;
  root.unmount();
  return svg;
}

function qty(role: Role, r: ReturnType<typeof resolve>) {
  const joints = r.setup.legs.length * r.setup.chain.length;
  if (role === "driver" || role === "motor") return joints;
  if (role === "transceiver") return r.buses.filter((b) => b.transceiver).length;
  return 1;
}

const isIssue = (c: Check) => c.level === "error" || c.level === "warn";

function PartCard({ p, r, n, onHub, issues }: { p: Part; r: ReturnType<typeof resolve>; n: number; onHub: boolean; issues: Check[] }) {
  const im = p.imu;
  const pad = (fn: string) => r.pins.find((x) => x.fn === fn)?.pin ?? "";
  return (
    <div className="wr-card">
      <p>{p.summary}</p>
      {im?.header && (
        <figure className="wr-pinout">
          <ImuPinout id={p.id} header={im.header} to={{
            [im.pins.vin]: "3.3V", [im.pins.gnd]: "GND", [im.pins.sda]: pad("I²C SDA"), [im.pins.scl]: pad("I²C SCL"),
            ...(im.pins.int && { [im.pins.int]: pad("IMU INT") }), ...(im.pins.rst && { [im.pins.rst]: pad("IMU RST") }),
          }} />
          <figcaption className="hint">Chip side up, with Teensy pins outside</figcaption>
        </figure>
      )}
      <p className="hint">{n} on the robot{onHub ? ", fixed on the hub board" : ""}</p>
      {issues.map((c, i) => <CheckRow key={i} c={c} />)}
      <More id="wiring.part" label="Notes and source">
        {p.notes?.map((x, i) => <p key={i}>{x}</p>)}
        <p className="hint">{p.source}</p>
      </More>
    </div>
  );
}

function CheckRow({ c }: { c: Check }) {
  return (
    <div className={`wr-chk ${c.level}`}>
      {c.level === "error" ? <OctagonX size={18} strokeWidth={1.5} aria-label="Error" /> : c.level === "warn" ? <TriangleAlert size={18} strokeWidth={1.5} aria-label="Check" />
        : c.level === "ok" ? <Tick size={18} strokeWidth={1.5} aria-label="OK" /> : <Info size={18} strokeWidth={1.5} aria-label="Note" />}
      <p>{c.text}</p>
    </div>
  );
}

function Grouped<T extends { group: string }>({ rows, cols, cells, rowClass, note, mine }: {
  rows: T[]; cols: string[]; cells: (x: T) => string[]; rowClass: (x: T) => string; note?: (x: T) => string | undefined; mine?: string;
}) {
  const tip = useTip();
  const groups = [...new Set(rows.map((x) => x.group))];
  return (
    <table>
      <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      {groups.map((g) => (
        <tbody key={g}>
          <tr className="g"><th colSpan={cols.length}>{g}</th></tr>
          {rows.filter((x) => x.group === g).map((x, i) => (
            <tr key={i} className={`${rowClass(x)}${mine && g === mine ? " on" : ""}`} {...(note?.(x) ? tip(note(x)) : {})}>
              {cells(x).map((c, j) => <td key={j} className={j === 0 ? "num" : ""}>{c}{note?.(x) && j === cols.length - 1 && <Info className="wr-has-note" size={14} strokeWidth={1.5} aria-label={note(x)} />}</td>)}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

const count = (n: number, w: string) => `${n || "No"} ${w}${n === 1 ? "" : "s"}`;

const To = () => <ArrowRight className="wr-to" size={14} strokeWidth={1.5} aria-label="to" />;

function DiffView({ d }: { d: ReturnType<typeof diff> }) {
  const sign = { added: "+", removed: "−", changed: "~" } as const;
  return (
    <div className="wr-diff">
      {d.newIssues.length > 0 && (
        <section>{d.newIssues.map((c, i) => <CheckRow key={i} c={c} />)}</section>
      )}
      {d.fixed.length > 0 && (
        <section>{d.fixed.map((c, i) => <div key={i} className="wr-chk ok"><Tick size={18} strokeWidth={1.5} aria-label="Fixed" /><p><b>Fixed</b> {c.text}</p></div>)}</section>
      )}
      <section>
        <p>{count(d.pins.length, "pin")} and {count(d.wires.length, "wire")} change</p>
        {d.pins.length + d.wires.length > 0 && <More id="wiring.diff" label="Show changes">
        {d.pins.map((c, i) => {
          const p = (c.after ?? c.before)!;
          return (
            <div key={i} className={`wr-d ${c.kind}`}>
              <span className="wr-d-k num">{sign[c.kind]} {p.pin}</span>
              <span>{c.kind === "changed" ? <><s>{c.before!.to}</s> <To /> {c.after!.to}</> : <>{p.fn} <To /> {p.to}</>}</span>
            </div>
          );
        })}
        {d.wires.map((c, i) => {
          const w = (c.after ?? c.before)!;
          return (
            <div key={i} className={`wr-d ${c.kind}`}>
              <span className="wr-d-k num">{sign[c.kind]} {w.id}</span>
              <span>{w.from} <To /> {w.to}</span>
            </div>
          );
        })}
        </More>}
      </section>
    </div>
  );
}
