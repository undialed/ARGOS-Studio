import { expect, it, vi, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { decode, encode } from "./codec";
import { crc32, prepare, validate } from "./path";
import { Demo } from "./demo";
import { gate, Link, moving, released } from "./store";
import { defaultPath } from "../gait/path";
import { forward } from "../view3d/pose";
import { legFK, thighRad, crankRad } from "../robot/kinematics";

for (const file of readdirSync("firmware/fixtures")) {
  it("reads " + file, () => {
    for (const line of readFileSync("firmware/fixtures/" + file, "utf8")
      .trim()
      .split("\n")) {
      const raw = line.slice(2);
      if (line.startsWith("< ")) expect(decode(raw).type).toBe(raw.split(" ")[0]);
      else if (raw !== "!") {
        const [seq, ...args] = raw.split(" ");
        if (args.includes("nan")) expect(() => encode(+seq, args as never)).toThrow();
        else expect(encode(+seq, args as never)).toBe(raw);
      }
    }
  });
}
it("hashes transmitted spelling, checks box and repeats the first relative point", () => {
  expect(crc32("3 1000\n0 0\n10 10\n0 0\n")).toBe(3416088654);
  const plan = prepare(defaultPath());
  expect(plan.reason).toBeFalsy();
  expect(plan.points.length).toBe(501);
  expect(plan.points[0].map(Number)).toEqual([-30, 0]);
  expect(plan.points.at(-1)).toEqual(plan.points[0]);
  expect(
    validate(
      [
        { x: 0, y: 61 },
        { x: 1, y: 61 },
        { x: 0, y: 61 },
      ],
      1000,
    ),
  ).toContain("120");
  expect(prepare({ ...defaultPath(), stepTime: 5.001 }).reason).toBeTruthy();
});
it("places the four-bar foot at legFK throughout travel", () => {
  let checked = 0;
  for (let h = -2.58; h < -0.05; h += 0.09)
    for (let k = -2.4; k < -0.05; k += 0.09) {
      const a = thighRad(h),
        b = crankRad(k),
        f = legFK(a, b);
      if (!f) continue;
      const p = forward(a, b)!;
      expect(Math.hypot(p.F.x - f.x, p.F.y - f.y)).toBeLessThan(0.000001);
      checked++;
    }
  expect(checked).toBeGreaterThan(200);
});
afterEach(() => vi.useRealTimers());
async function connect() {
  vi.useFakeTimers();
  const link = new Link(),
    demo = new Demo();
  await link.connect(demo);
  await vi.advanceTimersByTimeAsync(50);
  expect(link.get().ready).toBe(true);
  return { link, demo };
}
async function home() {
  const pair = await connect();
  await pair.link.command(["L"]);
  await vi.advanceTimersByTimeAsync(16000);
  expect(pair.link.get().frame?.mode).toBe("standing");
  return pair;
}
it("refuses, homes, starts, blends an explicit update, eases and lowers", async () => {
  const { link } = await home();
  await expect(link.command(["START"])).rejects.toThrow("commit a valid path first");
  const plan = prepare(defaultPath());
  await link.upload(plan, false);
  await vi.advanceTimersByTimeAsync(2100);
  expect(link.get().frame?.steadyWalk).toBe(true);
  await link.upload(plan, true);
  await vi.advanceTimersByTimeAsync(60);
  expect(link.get().frame?.steadyWalk).toBe(false);
  await link.command(["x"]);
  await vi.advanceTimersByTimeAsync(2600);
  await link.command(["R"]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(released(link.get())).toBe(true);
});
it("interrupts home, never trusts OK 0, latches failed disarm across unplug", async () => {
  const { link, demo } = await connect();
  await link.command(["L"]);
  await vi.advanceTimersByTimeAsync(300);
  demo.failDisarm(2);
  link.stop();
  expect(released(link.get())).toBe(false);
  await vi.advanceTimersByTimeAsync(800);
  expect(link.get().frame?.homed).toBe(false);
  expect(link.get().failed).toContain(2);
  demo.unplug();
  expect(link.get().failed).toContain(2);
  expect(link.get().open).toBe(false);
});
it("gates stale CAN and expires without heartbeat", async () => {
  const { link, demo } = await connect();
  demo.stale(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(link.reason("L")).toBeTruthy();
  demo.stale(0);
  await vi.advanceTimersByTimeAsync(100);
  await link.command(["L"]);
  demo.pauseHeartbeat = true;
  await vi.advanceTimersByTimeAsync(1300);
  expect(link.get().ready).toBe(false);
  expect(link.get().frame?.mode).toBe("holding");
});
it("changes real step dynamics, keeps and reverts watched gains", async () => {
  const { link } = await home();
  const run = async () => {
    await link.command(["STEP", 1, 0.01]);
    await vi.advanceTimersByTimeAsync(1400);
    expect(link.get().step?.records.length).toBeGreaterThan(100);
    return link.get().step?.records[65].pos;
  };
  const first = await run();
  await link.command(["BASELINE", 20, 0.25, 0.5]);
  await vi.advanceTimersByTimeAsync(100);
  await link.command(["GAIN", 1, 24, 0.3, 0.6]);
  await vi.advanceTimersByTimeAsync(3200);
  expect(link.get().event?.kind).toBe("kept");
  expect(await run()).not.toBe(first);
  await link.command(["GAIN", 1, 100, 0.01, 0]);
  await vi.advanceTimersByTimeAsync(3200);
  expect(link.get().event?.kind).toBe("revert");
  await link.command(["GAINS"]);
  expect(link.get().gains?.[0].pos).toBe(24);
});

it("does not accept malformed device records or out-of-range input", () => {
  expect(() => decode("T 2 standing")).toThrow();
  expect(() => decode("END 9 4294967296")).toThrow();
  expect(() => encode(2, ["P", 0, "2e5", "0"])).toThrow();
  expect(() => encode(9, ["STEP", 2, 1e-14])).toThrow();
});
it("checks version and joint order and keeps Stop available", async () => {
  vi.useFakeTimers();
  for (const hello of ["HELLO 3 2 1 2", "HELLO 2 2 2 1"]) {
    const link = new Link(),
      d = new Demo(),
      writes: string[] = [];
    const open = d.open.bind(d);
    d.open = (emit, lost) => open((s) => emit(s.replace("HELLO 2 2 1 2", hello)), lost);
    const write = d.write.bind(d);
    d.write = (s) => {
      writes.push(s);
      return write(s);
    };
    await link.connect(d);
    expect(link.get().open).toBe(true);
    expect(link.get().ready).toBe(false);
    expect(writes.length).toBe(1);
    await link.disconnect();
  }
});
it("waits for fresh telemetry after completion and refuses repeated actions", async () => {
  const { link } = await connect();
  await link.command(["L"]);
  await vi.advanceTimersByTimeAsync(8999);
  expect(link.reason("L")).toBeTruthy();
  await vi.advanceTimersByTimeAsync(21);
  expect(link.reason("R")).toBe("");
});
it("does not retry a lost reply, reuses no sequence on reconnect", async () => {
  const { link, demo } = await connect();
  const seen: string[] = [];
  const original = demo.write.bind(demo);
  demo.write = async (line) => {
    if (line.endsWith(" HB")) return original(line);
    seen.push(line);
  };
  const lost = expect(link.command(["L"])).rejects.toThrow("No reply");
  await vi.advanceTimersByTimeAsync(2600);
  await lost;
  expect(link.get().open).toBe(false);
  expect(seen.filter((l) => l.endsWith(" L"))).toHaveLength(1);
  const other = new Demo(),
    write = other.write.bind(other);
  other.write = async (line) => {
    seen.push(line);
    return write(line);
  };
  await link.connect(other);
  expect(new Set(seen.map((l) => l.split(" ")[0])).size).toBe(seen.length);
});
it("discards step data on count mismatch", async () => {
  vi.useFakeTimers();
  const link = new Link(),
    demo = new Demo(),
    open = demo.open.bind(demo);
  demo.open = (emit, lost) => open((s) => emit(s.replace(/^(END [0-9]+) [0-9]+$/, "$1 1")), lost);
  await link.connect(demo);
  await vi.advanceTimersByTimeAsync(50);
  await link.command(["L"]);
  await vi.advanceTimersByTimeAsync(16000);
  await link.command(["STEP", 1, 0.01]);
  await vi.advanceTimersByTimeAsync(1400);
  expect(link.get().step).toBeUndefined();
});
it("keeps failed disarm and the responsible source visible on link changes", async () => {
  const { link, demo } = await connect();
  demo.failDisarm(1);
  link.stop();
  await vi.advanceTimersByTimeAsync(700);
  demo.unplug();
  const other = new Demo();
  Object.defineProperty(other, "name", { value: "Other" });
  await link.connect(other);
  expect(link.get().unresolved).toEqual(["Demo · Hip"]);
});
it("cancels a transfer immediately, never commits or starts after Stop", async () => {
  const { link, demo } = await home();
  const write = demo.write.bind(demo),
    sent: string[] = [];
  demo.write = async (line) => {
    sent.push(line);
    if (line.includes(" P 2 ")) link.stop();
    else await write(line);
  };
  await expect(link.upload(prepare(defaultPath()), false)).rejects.toThrow("Stop");
  expect(sent.some((l) => /COMMIT|START/.test(l))).toBe(false);
  await vi.advanceTimersByTimeAsync(50);
  expect(released(link.get())).toBe(true);
});
it("rejects every path protocol fault in the refusal transcript", async () => {
  const { demo } = await home();
  const replies: string[] = [];
  await demo.close();
  await demo.open(
    (line) => replies.push(line),
    () => {},
  );
  const lines = readFileSync("firmware/fixtures/refusal.txt", "utf8").trim().split("\n");
  for (const line of lines) {
    if (line.startsWith("> ")) await demo.write(line.slice(2));
    if (line.startsWith("< ERR")) expect(replies.at(-1)).toBe(line.slice(2));
  }
});
it("requires both fresh confirmations and invalidates release on stale telemetry", async () => {
  const { link, demo } = await connect();
  link.stop();
  await vi.advanceTimersByTimeAsync(40);
  expect(released(link.get())).toBe(true);
  const state = link.get();
  for (const index of [0, 1])
    for (const changes of [{ heartbeatFresh: false }, { state: 8 }, { disarm: "pending" as const }]) {
      const f = structuredClone(state.frame!);
      Object.assign(f.joints[index], changes);
      expect(released({ ...state, frame: f })).toBe(false);
    }
  await demo.close();
  await vi.advanceTimersByTimeAsync(400);
  expect(released(link.get())).toBe(false);
});
it("cannot start again from a pre-interruption reference when the UI eases home", async () => {
  const { link } = await connect();
  await link.command(["L"]);
  await vi.advanceTimersByTimeAsync(500);
  await link.command(["x"]);
  await vi.advanceTimersByTimeAsync(200);
  expect(link.get().frame?.mode).toBe("holding");
  expect(link.reason("S")).toBeTruthy();
});
it("interrupting the gain watch restores the baseline and reports the revert", async () => {
  const { link } = await home();
  await link.command(["BASELINE", 20, 0.25, 0.5]);
  await vi.advanceTimersByTimeAsync(50);
  await link.command(["GAIN", 1, 25, 0.3, 0.6]);
  await vi.advanceTimersByTimeAsync(250);
  await link.command(["x"]);
  await vi.advanceTimersByTimeAsync(50);
  expect(link.get().event?.kind).toBe("revert");
  await link.command(["GAINS"]);
  expect(link.get().gains?.[0].pos).toBe(20);
});

it("blocks only stand beyond the measured opening limit, like the firmware", async () => {
  const { link } = await home();
  const frame = structuredClone(link.get().frame!);
  // 145.32 degrees, with both motors individually inside their soft limits.
  frame.joints[0].pos = -2;
  frame.joints[1].pos = -1;
  expect(gate(frame, "S")).toContain("dead point");
  expect(gate({ ...frame, mode: "idle" }, "S")).toContain("dead point");
  expect(gate(frame, "R")).toBe("");
  expect(gate({ ...frame, mode: "walk", steadyWalk: true }, "UPDATE")).toBe("");
  await link.disconnect();
});

it("stays connecting through HELLO and HB, with Stop available as soon as the port opens", async () => {
  vi.useFakeTimers();
  const link = new Link(), demo = new Demo();
  const write = demo.write.bind(demo);
  demo.write = async (line) => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await write(line);
  };
  const connecting = link.connect(demo);
  await vi.advanceTimersByTimeAsync(10);
  expect(link.get()).toMatchObject({ open: true, connecting: true, ready: false });
  expect(link.reason("L")).toMatch(/connecting/i);
  await vi.advanceTimersByTimeAsync(50);
  expect(link.get().connecting).toBe(true);
  link.stop();
  await connecting;
  await vi.advanceTimersByTimeAsync(100);
  expect(link.get()).toMatchObject({ open: true, connecting: false, ready: false });
  expect(released(link.get())).toBe(true);
});

it("does not lose the port or start a handshake if native Stop arrives during open", async () => {
  vi.useFakeTimers();
  const link = new Link(), demo = new Demo();
  const write = vi.spyOn(demo, "write");
  await link.connect({
    name: demo.name, demo: true,
    async open(line, lost, interrupted) {
      await demo.open(line, lost);
      interrupted();
      await demo.stop();
    },
    write, stop: () => demo.stop(), close: () => demo.close(),
  });
  await vi.advanceTimersByTimeAsync(50);
  expect(write).not.toHaveBeenCalled();
  expect(link.get()).toMatchObject({ open: true, ready: false, connecting: false });
  expect(released(link.get())).toBe(true);
  await link.disconnect();
  await link.connect(demo);
  expect(link.get().ready).toBe(true);
});

it("can connect again when Stop arrives during an open that then fails", async () => {
  const link = new Link(), demo = new Demo();
  await link.connect({
    name: "port", demo: false,
    async open(_line, _lost, interrupted) {
      interrupted();
      throw Error("port busy");
    },
    write: async () => {}, stop: async () => {}, close: async () => {},
  });
  expect(link.get()).toMatchObject({ open: false, connecting: false });
  expect(link.get().error).toContain("port busy");
  await link.connect(demo);
  expect(link.get().ready).toBe(true);
  await link.disconnect();
});
it("tells whether the robot moves", async () => {
  const { link } = await connect(), s = link.get(), f = s.frame!;
  expect(moving(s)).toBe(false);
  expect(moving({ ...s, busy: "STEP" })).toBe(true);
  expect(moving({ ...s, frame: { ...f, mode: "walk" } })).toBe(true);
  expect(moving({ ...s, stopping: true, busy: "STEP" })).toBe(false);
  await link.disconnect();
});
