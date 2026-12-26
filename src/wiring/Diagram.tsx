// Harness diagram generated from the resolved wiring: host → Teensy → one CAN bus per leg, each a chain
// of ODrives mounted on the back of their motors. CAN is the orange twisted pair; logic is thin grey.
// Pointing at anything shows its details, clicking selects the part.
import { ReactNode } from "react";
import { Role, ROLE_LABEL } from "./library";
import { Leg, Resolved } from "./resolve";
import { useTip } from "../ui/Tip";
import { C, CanCtrlArt, Chip, DriverArt, FONT, HostArt, ImuArt, MONO, MotorArt, PITCH, Resistor, TeensyArt, TransceiverArt, TwistedPair } from "./Art";

const LEG: Record<Leg, string> = { FL: "Front left", FR: "Front right", RL: "Rear left", RR: "Rear right" };
// ROW and the IMU offset are multiples of PITCH: each row centre falls midway between two pinholes.
const HOST_X = 64, TX = 176, TW = 144, STEP = 122, ROW = 11 * PITCH, TOP = 44, FIRST = 116, R = 38, D = [-PITCH / 2, PITCH / 2];

/** One part in the picture: which row (bus) it is on and which joint along it. */
export type Pick = { role: Role; bus?: number; at?: number };

export function Diagram({ r, picked, onSelect, errors }: {
  r: Resolved; picked: Pick | null; onSelect: (p: Pick) => void; errors: Set<Role>;
}) {
  const tip = useTip();
  const s = r.setup, nb = r.buses.length;
  // Loose modules on 4 buses need room for the 4th CAN controller between the Teensy and T4.
  const wide = !s.hub && nb > 3, IF = wide ? 482 : 442, J0 = wide ? 630 : 610, CX = (TX + TW + IF - 48) / 2;
  const by = (i: number) => FIRST + i * ROW;
  const imuY = by(nb - 1) + (nb > 1 ? 10 : 9) * PITCH;
  const teensyH = (r.parts.imu ? imuY + 39 : by(nb - 1) + 83) - TOP;
  const imuX = s.hub ? J0 : IF;
  const W = J0 + (s.chain.length - 1) * STEP + R + 34, H = TOP + teensyH + 26;
  const pinRows = (g: string) => r.pins.filter((p) => p.group === g);
  const ctl = r.parts.controller!, host = r.parts.host!, imu = r.parts.imu;
  /** The IMU gets one wire per pin; the CAN boards get a pair. */
  const imuD = pinRows("IMU").map((_, k) => (k - 1.5) * PITCH);
  const uart = pinRows("Host").length > 0;
  const chipName = (i: number) => (s.hub ? `U${4 + i}` : `T${i + 1}`);

  const selected = picked?.role;
  const item = (role: Role, body: ReactNode, bus?: number, at?: number) => {
    const go = () => onSelect({ role, bus, at });
    return {
      className: "dg-item", role: "button", tabIndex: 0, "aria-pressed": is(role, bus, at), "aria-label": [ROLE_LABEL[role], bus !== undefined && LEG[r.buses[bus].leg], at !== undefined && r.buses[bus!].nodes[at].joint].filter(Boolean).join(", "),
      onClick: (e: React.MouseEvent) => { e.stopPropagation(); go(); },
      onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } },
      ...tip(body),
    };
  };
  const is = (role: Role, bus?: number, at?: number) => selected === role && picked!.bus === bus && picked!.at === at;
  /** Everything that isn't on the picked part's own cable steps back. The controller belongs to every cable. */
  const away = (what: "host" | "imu" | number) => {
    if (!picked || picked.role === "controller") return undefined;
    const mine = picked.bus ?? (picked.role === "host" ? "host" : picked.role === "imu" ? "imu" : undefined);
    const shared = typeof what === "number" && typeof mine === "number" && (r.buses[what].via === "shared" ? what - 1 === mine : r.buses[mine].via === "shared" && mine - 1 === what);
    return mine === undefined || mine === what || shared ? undefined : true;
  };
  const mark = (role: Role, x: number, y: number) => errors.has(role) && (
    <g transform={`translate(${x} ${y})`}><circle r={9} fill={C.fault} stroke="#fff" strokeWidth={2} /><path d="M0 -4V1M0 4v0" stroke="#fff" strokeWidth={2} strokeLinecap="round" /></g>
  );
  const ring = (role: Role, w: number, h: number, rx: number, bus?: number, at?: number) => is(role, bus, at) &&
    <rect className="dg-ring" x={-w / 2} y={-h / 2} width={w} height={h} rx={rx} fill="none" stroke={C.orange} strokeWidth={2.5} />;
  const cap = (x: number, y: number, t: string, fill: string = C.ink) =>
    <text x={x} y={y} textAnchor="middle" fontFamily={FONT} fontSize={13} fill={fill}>{t}</text>;
  const logic = s.hub ? "#a9a9a3" : C.grey;
  const pinTip = (title: string, g: string) => <><span className="label">{title}</span><dl>{pinRows(g).map((p) => <Dt key={p.pin} a={`Pin ${p.pin}`} b={p.fn} />)}</dl></>;
  const pinText = (y: number, g: string, title: string, at = D) => {
    const pins = pinRows(g).map((p) => p.pin);
    return (
      <g {...tip(pinTip(title, g))}>
        <rect x={16} y={y - 14} width={TW - 16} height={28} fill="transparent" />
        {pins.length > 0 && at.map((d) => <circle key={d} cx={TW - 6} cy={y + d} r={2.6} fill={C.steel} />)}
        <text x={TW - 18} y={y + 4.5} textAnchor="end" fontFamily={MONO} fontSize={12} fill={C.white}>{compact(pins)}</text>
      </g>
    );
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="dg" role="img" aria-label={`Wiring diagram, ${s.name}`}>
      {s.hub && (
        <g {...tip(<><span className="label">CAN hub PCB</span>Carries the Teensy, transceivers U4 to U7, the MCP2518FD and the Pi socket. These can't be swapped.</>)}>
          <rect x={TX - 14} y={TOP - 14 + 3} width={IF + 62 - TX + 14} height={teensyH + 28} rx={12} fill={C.ink} opacity={0.12} />
          <rect x={TX - 14} y={TOP - 14} width={IF + 62 - TX + 14} height={teensyH + 28} rx={12} fill={C.hub} />
          <text x={IF + 44} y={TOP + teensyH - 2} textAnchor="end" fontFamily={FONT} fontSize={13} fill="#c9c9c4">CAN hub</text>
        </g>
      )}

      {/* host */}
      <g className="dg-part" data-away={away("host")} fill="none" stroke={C.grey} strokeWidth={2} strokeLinecap="round">
        {!uart && picked?.role === "host" && <path className="dg-trace" pathLength={1} d={`M${TX + TW / 2} 36V24Q${TX + TW / 2} 14 ${TX + TW / 2 - 10} 14H${HOST_X + 12}Q${HOST_X} 14 ${HOST_X} 26V${FIRST - 38}`} />}
        {!uart && <path strokeWidth={4} d={`M${HOST_X} ${FIRST - 38}V26Q${HOST_X} 14 ${HOST_X + 12} 14H${TX + TW / 2 - 10}Q${TX + TW / 2} 14 ${TX + TW / 2} 24V36`} />}
      </g>
      <g className="dg-part" data-away={away("host")}><g transform={`translate(${HOST_X} ${FIRST})`} {...item("host", <><span className="label">Host computer</span>{host.name}<p>{uart ? "UART through the hub's Pi socket, Teensy pins 7 and 8" : "Serial over USB"}</p></>)}>
        <HostArt id={host.id} />{ring("host", 126, 100, 10)}{mark("host", 54, -38)}
      </g>
      {cap(HOST_X, FIRST + 66, host.name)}</g>

      {/* controller */}
      <g transform={`translate(${TX} ${TOP})`}>
        <g {...item("controller", <><span className="label">Controller</span>{ctl.name}<p>{s.hub ? "Plugged into the hub" : "USB to the host"}</p></>)}>
          <TeensyArt w={TW} h={teensyH}>
            <Chip x={42} y={FIRST - TOP + 8} w={34} h={34} legs={6} />
          </TeensyArt>
          <text x={18} y={30} fontFamily={FONT} fontSize={14} fontWeight={500} fill={C.white}>{ctl.name}</text>
          <g transform={`translate(${TW / 2} ${teensyH / 2})`}>{ring("controller", TW + 12, teensyH + 12, 12)}</g>
        </g>
        {r.buses.map((b, i) => b.via !== "shared" && <g key={i}>{pinText(by(i) - TOP, `${b.leg} · ${b.name}`, `${LEG[b.leg]}, ${b.name}`)}</g>)}
        {imu && pinText(imuY - TOP, "IMU", "IMU, I²C", imuD)}
      </g>

      {/* buses */}
      {r.buses.map((b, i) => {
        const y = by(i), xs = b.nodes.map((_, j) => J0 + j * STEP), last = xs[xs.length - 1];
        const ended = b.nodes[b.nodes.length - 1].term;
        const missing = b.ends[0].includes("MISSING");
        const busInfo = <dl><Dt a="Bus" b={`${b.name}${b.fd ? ", FD" : ""}`} /><Dt a="Termination" b={missing ? "missing" : b.ends[0]} /></dl>;
        return (
          <g key={b.leg} className="dg-part" data-away={away(i)}>
            {/* the picked part's own cable lights up, from the Teensy out */}
            {picked?.bus === i && b.via !== "shared" && <path key={`${picked.role}${picked.at}`} className="dg-trace" pathLength={1}
              d={`M${PIN_R} ${y}H${picked.at !== undefined ? xs[picked.at] : picked.role === "canctrl" && b.transceiver && !s.hub ? CX : IF}`} />}
            {picked?.bus === i && b.via === "shared" && <path key={`${picked.role}${picked.at}`} className="dg-trace" pathLength={1} style={{ strokeLinejoin: "round" }}
              d={`M${PIN_R} ${y - ROW}H${last + R + 14}V${y - ROW + 69}H${J0 - 58}V${y}H${picked.at !== undefined ? xs[picked.at] : J0 - 20}`} />}
            {/* motors sit behind the cable, ODrives in front */}
            {b.nodes.map((n, j) => (
              <g key={j} transform={`translate(${xs[j]} ${y})`} {...item("motor", <><span className="label">{LEG[b.leg]} {n.joint}</span>{r.parts.motor!.name}</>, i, j)}>
                <MotorArt r={R} />{ring("motor", 2 * R + 12, 2 * R + 12, R + 6, i, j)}{j === 0 && i === 0 && mark("motor", 28, -28)}
              </g>
            ))}
            {b.via === "shared"
              ? <TwistedPair pts={[[last + 20, y - ROW], [last + R + 14, y - ROW], [last + R + 14, y - ROW + 69], [J0 - 58, y - ROW + 69], [J0 - 58, y], [J0 - 20, y]]} />
              : <TwistedPair pts={[[IF + (!s.hub ? 50 : b.via === "spi" ? 46 : 20), y], [J0 - 20, y]]} />}
            {xs.slice(1).map((x, j) => <TwistedPair key={j} pts={[[xs[j] + 20, y], [x - 20, y]]} />)}
            {ended && (
              <g {...tip(<><span className="label">120 Ω, end of bus</span>{b.ends[1]}</>)}>
                <TwistedPair pts={[[last + 20, y], [last + R + 16, y]]} />
                <g transform={`translate(${last + R + 16} ${y})`}><Resistor /></g>
              </g>
            )}

            {(b.via === "native" || (b.transceiver && !s.hub)) && (
              <g transform={`translate(${IF} ${y})`} {...item("transceiver", <><span className="label">{chipName(i)}, CAN transceiver</span>{b.transceiver!.name}{busInfo}</>, i)}>
                {s.hub ? <><TransceiverArt bare /><text y={4.5} textAnchor="middle" fontFamily={FONT} fontSize={12} fill={C.white}>{chipName(i)}</text></> : <><TransceiverArt label={chipName(i)} /><Leads x={35.5} dy={6.5} /></>}
                {ring("transceiver", s.hub ? 54 : 108, s.hub ? 44 : 56, 10, i)}{mark("transceiver", s.hub ? 22 : 48, -22)}
              </g>
            )}
            {b.via === "spi" && (b.transceiver && !s.hub ? (
              <g transform={`translate(${CX} ${y})`} {...item("canctrl", <><span className="label">4th CAN controller</span>{b.canctrl!.name}<p>SPI to the Teensy, CAN to {chipName(i)}</p></>, i)}>
                <CanCtrlArt id={b.canctrl!.id} />{ring("canctrl", 76, 56, 10, i)}{mark("canctrl", 32, -22)}
              </g>
            ) : (
              <g transform={`translate(${IF} ${y})`} {...item("canctrl", <><span className="label">4th CAN controller</span>{b.canctrl!.name}{b.transceiver && `, with ${chipName(i)} ${b.transceiver.name}`}{busInfo}</>, i)}>
                <CanCtrlArt id={b.canctrl!.id} bare={s.hub} />{!s.hub && <Leads x={41} dy={PITCH / 2} />}{ring("canctrl", 108, s.hub ? 44 : 56, 10, i)}{mark("canctrl", 48, -22)}
              </g>
            ))}
            {b.via === "shared" && (
              <g transform={`translate(${IF} ${y})`} {...item("canctrl", <><span className="label">No 4th CAN controller</span>{LEG[b.leg]} continues the {LEG[r.buses[i - 1].leg].toLowerCase()} bus, at about half the loop rate</>, i)}>
                <rect x={-48} y={-22} width={96} height={44} fill="transparent" />
                <CanCtrlArt id="no-canctrl" />{ring("canctrl", 108, 56, 10, i)}
              </g>
            )}
            {cap(IF, y + (s.hub ? 38 : 42), LEG[b.leg], s.hub ? C.white : C.ink)}
            {missing && <g transform={`translate(${IF + 74} ${y - 20})`} {...tip("120 Ω missing. Add one across CANH and CANL here")}><Resistor missing /></g>}

            {b.nodes.map((n, j) => (
              <g key={j}>
                <g transform={`translate(${xs[j]} ${y})`} {...item("driver", <><span className="label">{LEG[b.leg]} {n.joint}</span>{r.parts.driver!.name}<dl><Dt a="Node" b={String(n.node)} /><Dt a="Bus" b={n.bus} /><Dt a="In" b={n.from} /><Dt a="Out" b={n.to} /><Dt a="120 Ω" b={n.term ? "on" : "off"} /></dl></>, i, j)}>
                  <DriverArt id={r.parts.driver!.id}><text y={5} textAnchor="middle" fontFamily={MONO} fontSize={14} fontWeight={500} fill={C.white}>{n.node}</text></DriverArt>
                  {ring("driver", 56, 50, 9, i, j)}{i === 0 && j === 0 && mark("driver", 24, -22)}
                </g>
                {/* every leg is wired in the same order, so the first row names them all */}
                {i === 0 && cap(xs[j], y + R + 18, n.joint === "ab/ad" ? "Ab/ad" : n.joint === "hip" ? "Hip" : "Knee")}
              </g>
            ))}
          </g>
        );
      })}

      {imu && (
        <g className="dg-part" data-away={away("imu")}>
          {picked?.role === "imu" && !s.hub && <path className="dg-trace" pathLength={1} style={{ strokeWidth: 48, strokeLinecap: "butt" }} d={`M${PIN_R} ${imuY}H${imuX - 22}`} />}
          <g transform={`translate(${imuX} ${imuY})`} {...item("imu", <><span className="label">IMU</span>{imu.name}<dl><Dt a="Address" b={imu.imu!.addr} /></dl></>)}>
            <ImuArt />{ring("imu", 56, 56, 10)}{mark("imu", 22, -22)}
          </g>
          <text x={imuX + 34} y={imuY + 4.5} fontFamily={FONT} fontSize={13} fill={C.ink}>IMU</text>
        </g>
      )}

      {/* logic wires, over the boards so each one ends in its hole */}
      <g pointerEvents="none">
        {r.buses.map((b, i) => b.via === "spi" && b.transceiver && !s.hub ? D.map((d) => (
          <g key={`${i}${d}`} className="dg-part" data-away={away(i)}>
            <Wire pts={[[PIN_R, by(i) + d], [CX - 26, by(i) + d]]} stroke={logic} />
            <Wire pts={[[CX + 26, by(i) + d], [IF - 41, by(i) + d]]} stroke={logic} />
          </g>
        )) : b.via !== "shared" && D.map((d) => (
          <Wire key={`${i}${d}`} away={away(i)} pts={[[PIN_R, by(i) + d], [IF - (!s.hub ? 41 : b.via === "spi" ? 33 : 20), by(i) + d]]} stroke={logic} open={s.hub} />
        )))}
        {imu && s.hub && picked?.role === "imu" && <path className="dg-trace" pathLength={1} style={{ strokeWidth: 48, strokeLinecap: "butt" }} d={`M${PIN_R} ${imuY}H${imuX - 22}`} />}
        {imu && imuD.map((d) => <Wire key={d} away={away("imu")} pts={[[PIN_R, imuY + d], [imuX - 16, imuY + d]]} stroke={logic} />)}
        {imu && s.hub && imuD.map((d) => <path key={d} className="dg-part" data-away={away("imu")} d={`M${IF + 62} ${imuY + d}H${imuX - 22}`} stroke={C.grey} strokeWidth={1.75} />)}
        {/* Pi header pins 8 and 10 (GPIO14/15) to the hub */}
        {uart && picked?.role === "host" && <path className="dg-trace" pathLength={1} style={{ strokeLinejoin: "round" }}
          d={`M${TX + 6} ${TOP + 11.5 + PITCH / 2}H${HOST_X - 23.5}V${FIRST - 38}`} />}
        {uart && [0, 1].map((k) => {
          const x = HOST_X - 26 + k * 5, y = TOP + 11.5 + k * PITCH, y0 = FIRST - (host.id === "jetson-orin-nano" ? 38 : 31.6);
          return (
            <g key={k} className="dg-part" data-away={away("host")}>
              <Wire pts={[[x, y0], [x, y], [TX + 6, y]]} stroke={C.grey} />
              <path d={`M${TX - 14} ${y}H${TX + 6}`} stroke={logic} strokeWidth={1.75} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

const PIN_R = TX + TW - 6;

/** A thin wire with a solder joint at each end; `open` leaves the far end plain, for a trace meeting a chip. */
function Wire({ pts, stroke, open, away }: { pts: [number, number][]; stroke: string; open?: boolean; away?: boolean }) {
  const ends = open ? pts.slice(0, 1) : [pts[0], pts[pts.length - 1]];
  return (
    <g className="dg-part" data-away={away}>
      <path d={"M" + pts.map((p) => p.join(" ")).join("L")} fill="none" stroke={stroke} strokeWidth={1.75} strokeLinejoin="round" />
      {ends.map(([x, y]) => <circle key={`${x} ${y}`} cx={x} cy={y} r={2.6} fill={C.steel} />)}
    </g>
  );
}

/** The two bus leads leaving their terminals and meeting where the twist starts. */
const Leads = ({ x, dy }: { x: number; dy: number }) => (
  <g fill="none" strokeWidth={2.2} strokeLinecap="round" pointerEvents="none">
    {[C.orangeDark, C.orange].map((c, k) => <path key={c} d={`M${x} ${k ? dy : -dy}C${x + 7} ${k ? dy : -dy} 47 ${k ? 3 : -3} 51 0`} stroke={c} />)}
  </g>
);

/** 10, 11, 12, 13, 9 → "10–13 · 9" (runs of three or more). */
function compact(pins: string[]) {
  const out: string[] = [];
  for (let i = 0; i < pins.length;) {
    let j = i;
    while (j + 1 < pins.length && +pins[j + 1] === +pins[j] + 1) j++;
    if (j - i >= 2) { out.push(`${pins[i]}–${pins[j]}`); i = j + 1; } else out.push(pins[i++]);
  }
  return out.join(" · ");
}

const Dt = ({ a, b }: { a: string; b: string }) => <><dt>{a}</dt><dd>{b}</dd></>;
