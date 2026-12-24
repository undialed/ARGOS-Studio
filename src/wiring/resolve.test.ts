import { describe, expect, it } from "vitest";
import { part } from "./library";
import { diff, resolve, nodeId, DEFAULT_PICKS, SetupId } from "./resolve";

const pinOf = (r: ReturnType<typeof resolve>, fn: string) => r.pins.find((p) => p.fn === fn)?.pin;
const errors = (r: ReturnType<typeof resolve>) => r.checks.filter((c) => c.level === "error");

describe("wiring resolver", () => {
  it("full robot (modules) reproduces PCB/full_robot_wiring.html's Teensy pin map", () => {
    const r = resolve("full-modules", DEFAULT_PICKS["full-modules"]);
    expect([pinOf(r, "CAN1 TX"), pinOf(r, "CAN1 RX")]).toEqual(["22", "23"]);
    expect([pinOf(r, "CAN2 TX"), pinOf(r, "CAN2 RX")]).toEqual(["1", "0"]);
    expect([pinOf(r, "CAN3 TX"), pinOf(r, "CAN3 RX")]).toEqual(["31", "30"]);
    expect([pinOf(r, "SPI0 CS"), pinOf(r, "SPI0 MOSI"), pinOf(r, "SPI0 MISO"), pinOf(r, "SPI0 SCK")]).toEqual(["10", "11", "12", "13"]);
    expect(pinOf(r, "CAN4 INT")).toBe("9");
    expect([pinOf(r, "I²C SDA"), pinOf(r, "I²C SCL")]).toEqual(["18", "19"]);
    expect([pinOf(r, "IMU INT"), pinOf(r, "IMU RST")]).toEqual(["2", "3"]);
    expect(errors(r)).toEqual([]);
  });
  it("node IDs: 3 × leg + (ab/ad 0, hip 1, knee 2); hip ends every bus", () => {
    const r = resolve("full-modules", DEFAULT_PICKS["full-modules"]);
    expect(r.nodes.map((n) => n.node)).toEqual([0, 2, 1, 3, 5, 4, 6, 8, 7, 9, 11, 10]);
    expect(r.nodes.filter((n) => n.term).every((n) => n.joint === "hip")).toBe(true);
    expect(nodeId("FL", "hip")).toBe(1);
  });
  it("bench matches the bench sheet: CAN1 22/23, hip 1 then knee 2 (terminated)", () => {
    const r = resolve("bench", DEFAULT_PICKS.bench);
    expect([pinOf(r, "CAN1 TX"), pinOf(r, "CAN1 RX")]).toEqual(["22", "23"]);
    expect(r.nodes.map((n) => [n.joint, n.node, n.term])).toEqual([["hip", 1, false], ["knee", 2, true]]);
    expect(r.buses[0].ends[0]).toMatch(/on-board 120/);
    expect(errors(r)).toEqual([]);
  });
  it("hub PCB: Pi over Serial2 pins 7/8, transceivers fixed to TJA1051", () => {
    const r = resolve("full-hub", DEFAULT_PICKS["full-hub"]);
    expect([pinOf(r, "Serial2 RX"), pinOf(r, "Serial2 TX")]).toEqual(["7", "8"]);
    expect(r.parts.transceiver!.id).toBe("tja1051");
    expect(r.buses[3].via).toBe("spi");
    expect(errors(r)).toEqual([]);
  });
  it("swapping in a 5 V transceiver is an error (Teensy pins are not 5 V tolerant)", () => {
    const r = resolve("full-modules", { ...DEFAULT_PICKS["full-modules"], transceiver: "tja1050-module" });
    expect(errors(r).some((c) => /not 5 V tolerant/.test(c.text))).toBe(true);
    expect(errors(r).some((c) => /T4 .* RXCAN/.test(c.text))).toBe(true);
  });
  it("no 4th controller: rear-right shares CAN3 and is flagged", () => {
    const r = resolve("full-modules", { ...DEFAULT_PICKS["full-modules"], canctrl: "no-canctrl" });
    expect(r.buses[3].via).toBe("shared");
    expect(pinOf(r, "SPI0 CS")).toBeUndefined();
    expect(r.checks.some((c) => c.level === "warn" && /shares CAN3/.test(c.text))).toBe(true);
    // one bus, two ends: the 120 Ω moves from the RL hip to the RR hip
    const terms = r.nodes.filter((n) => n.bus === "CAN3" && n.term).map((n) => `${n.leg} ${n.joint}`);
    expect(terms).toEqual(["RR hip"]);
    expect(r.nodes.find((n) => n.leg === "RL" && n.joint === "hip")!.to).toBe("RR ab/ad J16");
    const link = r.wires.find((w) => w.id === "C4.1")!;
    expect([link.from, link.to]).toEqual(["RL hip ODrive S1 J17", "RR ab/ad ODrive S1 J16"]);
  });
  it("each BNO08x board keeps its own pad names and address; INT is not optional", () => {
    const ada = resolve("full-modules", DEFAULT_PICKS["full-modules"]);
    const sf = resolve("full-modules", { ...DEFAULT_PICKS["full-modules"], imu: "sparkfun-bno086" });
    const w = (r: typeof ada, id: string) => r.wires.find((x) => x.id === id)!;
    expect([ada.parts.imu!.imu!.addr, sf.parts.imu!.imu!.addr]).toEqual(["0x4A", "0x4B"]);
    expect([w(ada, "I3").to, w(sf, "I3").to]).toEqual(["Adafruit BNO085 VIN", "SparkFun BNO086 3V3"]);
    expect(w(ada, "I5").note).toMatch(/10 ms/);
    expect(ada.checks.some((c) => c.level === "warn")).toBe(false);
    const hub = resolve("full-hub", DEFAULT_PICKS["full-hub"]);
    expect(hub.checks.some((c) => /Qwiic cable has no INT or RST.*pin 2 to INT, pin 3 to RST/.test(c.text))).toBe(true);
    for (const id of ["bno085", "sparkfun-bno086"]) {
      const im = part(id).imu!, pads = [...(im.header!.top ?? []), ...im.header!.bottom];
      for (const p of Object.values(im.pins)) expect(pads).toContain(p);
    }
  });
  it("a CAN FD-only driver is refused on classic buses", () => {
    const r = resolve("full-hub", { ...DEFAULT_PICKS["full-hub"], driver: "moteus-r411" });
    // hub: CAN1/CAN2 classic → errors; CAN3 + MCP2518FD with TJA1051 are FD
    const fdErr = errors(r).filter((c) => /needs CAN FD/.test(c.text));
    expect(fdErr.length).toBe(2);
  });
  it("diff reports the moved pins when the 4th controller is removed", () => {
    const a = resolve("full-modules", DEFAULT_PICKS["full-modules"]);
    const b = resolve("full-modules", { ...DEFAULT_PICKS["full-modules"], canctrl: "no-canctrl" });
    const d = diff(a, b);
    expect(d.pins.filter((c) => c.kind === "removed").map((c) => c.before!.pin).sort()).toEqual(["10", "11", "12", "13", "9"].sort());
    // unrelated wires stay put: the IMU keeps pins 2 / 3
    expect(d.pins.some((c) => /IMU/.test(c.after?.fn ?? c.before?.fn ?? ""))).toBe(false);
    expect(d.pins.find((c) => c.before?.pin === "9")?.kind).toBe("removed");
    expect(d.newIssues.some((c) => /shares CAN3/.test(c.text))).toBe(true);
  });
});

it("the 4th bus has every supply and ground the other three have", () => {
  for (const transceiver of ["sn65-waveshare", "tja1051", "mcp2562fd"]) {
    const { wires } = resolve("full-modules", { ...DEFAULT_PICKS["full-modules"], transceiver });
    const pins = (t: string) => wires.filter((w) => w.kind === "power" || w.kind === "gnd")
      .filter((w) => w.to.startsWith(t + " ")).map((w) => `${w.from} > ${w.to.slice(3)}`).sort();
    expect(pins("T1").length).toBeGreaterThan(1);
    expect(pins("T4")).toEqual(pins("T1"));
    expect(wires.some((w) => w.kind === "gnd" && w.to === "MCP2518FD (SPI) GND")).toBe(true);
  }
});

it("the 3.3 V pin lists only what the setup has", () => {
  const to = (id: SetupId) => resolve(id, DEFAULT_PICKS[id]).pins.find((p) => p.pin === "3.3V")!.to;
  expect(to("bench")).toBe("transceivers");
  expect(to("full-modules")).toBe("transceivers, IMU, 4th controller");
});
