import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Link } from "../link/store";
import { Demo } from "../link/demo";
import { problem, SAVED, Tuner } from "./tuner";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function ready(baseline = true) {
  const link = new Link(), demo = new Demo(), tuner = new Tuner(link);
  tuner.watch(true);
  await link.connect(demo);
  await wait(50);
  await link.command(["L"]);
  await wait(16000);
  if (baseline) {
    await tuner.baseline();
    await wait(200);
  }
  return { link, demo, tuner };
}
const draft = (pos: string, vel: string, velInt: string) => ({ pos, vel, velInt });

it("does not know the gains until the user writes a baseline, then reads them back", async () => {
  const { link, tuner } = await ready(false);
  expect(tuner.get().live).toBeUndefined();
  expect(link.get().gains).toBeUndefined(); // nothing was written by connecting
  expect(tuner.applyReason()).toBeTruthy();
  await tuner.baseline();
  await wait(200);
  expect(tuner.get().live).toEqual([SAVED, SAVED]);
});
it("keeps a quiet change after the watch, on one joint only", async () => {
  const { tuner } = await ready();
  tuner.edit(draft("25", "0.3", "0.5"));
  await tuner.apply();
  await wait(1000);
  expect(tuner.get().outcome).toBeUndefined();
  expect(tuner.get().live).toEqual([SAVED, SAVED]); // still on trial, not claimed as live
  await wait(2500);
  expect(tuner.get().outcome).toMatchObject({ kind: "kept", joint: 1 });
  expect(tuner.get().live).toEqual([{ pos: 25, vel: 0.3, velInt: 0.5 }, SAVED]);
  expect(tuner.get().drafts[0]).toBeUndefined();
});
it("shows a revert with its reason, keeps the old gains live and the draft editable", async () => {
  const { link, tuner } = await ready();
  tuner.edit(draft("100", "0.01", "0.1"));
  await tuner.apply();
  await wait(3500);
  expect(tuner.get().outcome).toMatchObject({ kind: "revert", detail: "velocity RMS above 0.3 turns/s" });
  expect(tuner.get().live).toEqual([SAVED, SAVED]);
  expect(tuner.get().drafts[0]).toEqual(draft("100", "0.01", "0.1"));
  expect(link.get().error).toContain("velocity RMS"); // reading gains must not wipe the error
});
it("records runs with the gains that made them, and better damping measures better", async () => {
  const { tuner } = await ready();
  await tuner.step(0.01);
  await wait(1500);
  tuner.edit(draft("20", "0.4", "0.5"));
  await tuner.apply();
  await wait(3500);
  await tuner.step(0.01);
  await wait(1500);
  const [b, a] = tuner.get().runs;
  expect(tuner.get().runs).toHaveLength(2);
  expect(a).toMatchObject({ joint: 1, delta: 0.01, demo: true, gains: SAVED });
  expect(b.gains?.vel).toBe(0.4);
  expect(b.metrics!.overshoot).toBeLessThan(a.metrics!.overshoot);
  expect(tuner.get().selected).toBe(b.id);
  expect(tuner.get().compare).toBe(a.id);
});
it("restoring a run only fills the draft, never writes to the robot", async () => {
  const { link, tuner } = await ready();
  await tuner.step(0.01);
  await wait(1500);
  const spy = vi.spyOn(link, "command");
  tuner.use(tuner.get().runs[0]);
  expect(tuner.get().drafts[0]).toEqual(draft("20", "0.25", "0.5"));
  expect(spy).not.toHaveBeenCalled();
});
it("drops an interrupted step and forgets gains after Stop", async () => {
  const { link, tuner } = await ready();
  await tuner.step(0.01);
  await wait(400);
  link.stop();
  await wait(2000);
  expect(tuner.get().runs).toHaveLength(0);
  expect(tuner.get().live).toBeUndefined();
  expect(tuner.stepReason("0.01")).toBeTruthy();
});
it("does not query the robot while Tune is closed", async () => {
  const link = new Link(), demo = new Demo();
  const tuner = new Tuner(link), spy = vi.spyOn(link, "command");
  await link.connect(demo);
  await wait(50);
  await link.command(["L"]);
  await wait(16000);
  await link.command(["BASELINE", 20, 0.25, 0.5]);
  await wait(2000);
  expect(spy.mock.calls.some(([c]) => c[0] === "GAINS")).toBe(false);
  tuner.watch(true);
  await wait(200);
  expect(tuner.get().live).toEqual([SAVED, SAVED]);
});
it("reads the firmware's 32-bit gains as the numbers the user typed", async () => {
  const link = new Link(), demo = new Demo(), tuner = new Tuner(link), open = demo.open.bind(demo);
  demo.open = (emit, lost) => open((s) => emit(s.replace("GAINS 1 1 20 0.25 0.5", "GAINS 1 1 22.2999992 0.300000012 0.5")), lost);
  tuner.watch(true);
  await link.connect(demo);
  await wait(50);
  await link.command(["L"]);
  await wait(16000);
  await tuner.baseline();
  await wait(200);
  expect(tuner.draft()).toEqual(draft("22.3", "0.3", "0.5"));
  tuner.edit(draft("22.3", "0.30", "0.5"));
  expect(tuner.applyReason()).toContain("already live");
});
it("checks the same bounds as the firmware", () => {
  expect(problem(draft("20", "0.25", "0.5"))).toBe("");
  for (const d of [draft("0", "0.2", "0"), draft("101", "0.2", "0"), draft("20", "1.1", "0"), draft("20", "0", "0"), draft("20", "0.1", "1.1"), draft("20", "0.1", "-1"), draft("", "0.1", "0"), draft("1e1", "0.1", "0")])
    expect(problem(d)).toBeTruthy();
});
it("limits the step size and direction to what the firmware takes", async () => {
  const { tuner } = await ready();
  for (const ok of ["0.01", "-0.025", ".001"]) expect(tuner.stepReason(ok)).toBe("");
  for (const bad of ["", "0", "0.03", "-0.0005", "x"]) expect(tuner.stepReason(bad)).toBeTruthy();
});

it("still reports the restore when the release is announced first", async () => {
  const { demo, tuner } = await ready();
  tuner.edit(draft("25", "0.3", "0.5"));
  await tuner.apply();
  const seq = (tuner as any).trial.seq;
  (demo as any).send(`EV ${seq} release encoder lost`);
  expect(tuner.get().outcome).toMatchObject({ kind: "abort" });
  (demo as any).send(`EV ${seq} revert gain watch interrupted`);
  expect(tuner.get().outcome).toMatchObject({ kind: "revert", detail: "gain watch interrupted" });
});
it("shows the kept gains as live at once, and forgets the result with the session", async () => {
  const { link, tuner } = await ready();
  tuner.edit(draft("25", "0.3", "0.5"));
  let first: unknown;
  tuner.subscribe(() => { if (!first && tuner.get().outcome?.kind === "kept") first = tuner.get().live?.[0]; });
  await tuner.apply();
  await wait(3500);
  expect(first).toEqual({ pos: 25, vel: 0.3, velInt: 0.5 });
  link.stop();
  await wait(100);
  expect(tuner.get().outcome).toBeUndefined();
});

it("round-trips small decimal gains through Apply and the next edit", async () => {
  const { tuner } = await ready();
  for (const value of [".000000000001", "0.0000001", ".123456789012"]) {
    tuner.edit(draft("20", "0.25", value));
    expect(tuner.applyReason()).toBe("");
    await tuner.apply();
    await wait(3500);
    expect(tuner.get().outcome?.kind).toBe("kept");
    expect(problem(tuner.draft())).toBe("");
    expect(+tuner.draft().velInt).toBe(Number((+value).toPrecision(6)));
  }
});

it("runs steps that use all twelve fractional digits without a leading zero", async () => {
  const { tuner } = await ready();
  const value = "-.012345678912";
  expect(tuner.stepReason(value)).toBe("");
  await tuner.step(+value);
  await wait(1500);
  expect(tuner.get().runs[0].delta).toBe(+value);
});

it("keeps the typed step size while the view is closed", async () => {
  const { tuner } = await ready();
  tuner.resize("-0.025");
  tuner.watch(false);
  tuner.watch(true);
  expect(tuner.get().size).toBe("-0.025");
});
