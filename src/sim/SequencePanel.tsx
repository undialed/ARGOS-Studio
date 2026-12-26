// The window under Sim where a Python program is written, played and sent to desktop MuJoCo.
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ExternalLink, FileCode, FolderOpen, LoaderCircle, Play, RotateCcw, Save, Square, TriangleAlert } from "../ui/icons";
import type { GaitPath } from "../gait/path";
import { isTauri, mujocoStatus, openMujoco, openTextFile, saveTextFile } from "../platform/host";
import { IconBtn, More, TipWrap } from "../ui/Tip";
import { setup } from "./bundle";
import { Editor, EditorApi } from "./Editor";
import { FileKey, ORIGINALS, Program } from "./program";
import type { Move } from "./sequence";
import type { Settings } from "./settings";
import walk from "../../mujoco/examples/walk.py?raw";
import thrust from "../../mujoco/examples/thrust.py?raw";
import paw from "../../mujoco/examples/paw.py?raw";
import pace from "../../mujoco/examples/pace.py?raw";
import "./sequence.css";

const icon = { size: 18, strokeWidth: 1.5, "aria-hidden": true } as const;
const EXAMPLES = [
  { name: "Walk", tip: "One foot at a time", text: walk },
  { name: "Thrust", tip: "Crouch, push off, land. Higher each time", text: thrust },
  { name: "Paw", tip: "Lift a paw and wave it, with your own math", text: paw },
  { name: "Own gait", tip: "Choose which leg steps when", text: pace },
];
export const FIRST = EXAMPLES[0].text;

const MOVES: [name: string, line: string, tip: string][] = [
  ["Stand", "stand(1)", "Go back to the stand pose. The number is seconds."],
  ["Walk", "walk(4, step=0.6, stance=0.75)", "One foot at a time, on the path from Motion. Optional: step, seconds per step. stance, share of it on the ground. length and lift, mm. turn, degrees a second to the left. A minus length walks backward."],
  ["Trot", "trot(4, step=0.5)", "Two feet at a time. Takes the same settings as walk."],
  ["Own gait", "gait(4, FL=0, RR=0.25, FR=0.5, RL=0.75, step=0.6, stance=0.75)", "Your own leg order. Each leg's number is how far ahead it is, from 0 to 1. Takes the same settings as walk."],
  ["Body", "body(0.5, height=-40)", "Move the body over its feet, in mm from the stand pose: height, forward, left."],
  ["Thrust", "thrust(0.12, up=80)", "Push off with all four legs. up is how far they push, mm, from where the body is now. Crouch first. Shorter is harder. forward leans the push."],
  ["Feet", "feet(0.5, FL=(0, 40))", "Move feet, in mm: forward, up, then left if you need it. FL FR RL RR. Feet you leave out go back down. Lean off a foot before you lift it."],
  ["Follow", "def bounce(t):\n    return {\"height\": -20 + 20 * math.cos(4 * t)}\n\nfollow(4, bounce)", "Any motion you can write as a function of time. Return height, forward, left, FL, FR, RL or RR, in mm."],
  ["Repeat", "for i in range(3):\n    body(0.3, height=-40)\n    body(0.3)", "A Python loop. Everything indented under it plays that many times."],
];
const FILES: { key: FileKey; name: string; tip: string }[] = [
  { key: "argos", name: "argos.py", tip: "Every move and setting a program can use. Your changes work here and in desktop MuJoCo." },
  { key: "player", name: "argos_mujoco.py", tip: "How the moves become motion: leg math, gait timing, balance and motor control. Your changes work only in desktop MuJoCo. The simulation here has the same math built in." },
];
/** Functions and classes, by line. */
const parts = (text: string) => text.split("\n").flatMap((l, i) => { const m = /^( {4})?(?:def|class) (\w+)/.exec(l); return m ? [{ line: i, name: (m[1] ? "\u2003" : "") + m[2] }] : []; });

export function SequencePanel({ program, gait, settings, now, ended, play, stop }: {
  program: Program; gait: GaitPath; settings: Settings; now: Move | null; ended: string; play: (moves: Move[]) => void; stop: () => void;
}) {
  const { text, setText, result, moves, problem, fresh, burned, changes } = program;
  const [name, setName] = useState("program");
  const [note, setNote] = useState(""), [opening, setOpening] = useState(false);
  const [file, setFile] = useState<FileKey | null>(null); // open instead of the program
  const wanted = useRef(false), alive = useRef(true), watch = useRef(0), ready = !(fresh && problem);
  useEffect(() => {
    if (!fresh || !wanted.current) return;
    wanted.current = false;
    if (!problem) play(moves);
  }, [fresh, moves]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const open = file && FILES.find((f) => f.key === file)!, mine = file && program.files[file];
  // The editors keep the first handler they get, so typing in one doesn't repaint the others.
  const main = useRef<EditorApi>(null), argosApi = useRef<EditorApi>(null), playerApi = useRef<EditorApi>(null), apis = { argos: argosApi, player: playerApi };
  const latest = useRef<{ run: () => void; edited: () => void }>(undefined!);
  const edited = () => { setNote(""); wanted.current = false; if (now || ended) stop(); };
  const on = useMemo(() => ({
    run: () => latest.current.run(),
    text: (words: string) => {
      setText(words);
      if (words === burned.current) return; // the run already has these numbers
      burned.current = null;
      latest.current.edited();
    },
    argos: (words: string) => { program.files.argos.set(words); latest.current.edited(); },
    player: (words: string) => { program.files.player.set(words); setNote(""); },
  }), []);
  const show = (key: FileKey | null) => flushSync(() => setFile(key));
  program.write.current = (words) => { show(null); main.current!.write(words); };
  useEffect(() => () => { program.write.current = null; }, []);
  const jumps = useMemo(() => (mine ? parts(mine.text) : []), [mine?.text]);
  const attempt = (job: () => Promise<string | null>) => job().then((n) => n && setNote(n), (e) => setNote((e as Error).message));
  const openFile = () => attempt(async () => {
    const f = await openTextFile("py", "Python program");
    if (!f) return null;
    const own = FILES.find((o) => o.name === f.name);
    show(own?.key ?? null);
    if (own) apis[own.key].current!.replace(f.text);
    else { stop(); setName(f.name.replace(/\.[^.]*$/, "")); main.current!.replace(f.text); }
    return `Opened ${f.name}`;
  });
  const saveAs = () => attempt(async () => {
    const f = await saveTextFile(open?.name ?? `${name}.py`, mine?.text ?? text, "py", "Python program");
    if (f && !file) setName(f.replace(/\.[^.]*$/, ""));
    return f && `Saved ${f}`;
  });
  const mujoco = async () => {
    const mineNow = ++watch.current;
    setOpening(true);
    setNote("Opening MuJoCo. The first time takes a minute");
    try {
      await openMujoco([["argos_mujoco.py", program.files.player.text], ["argos.py", program.files.argos.text], ["argos.json", setup(settings, gait)], ["program.py", text]]);
      for (let ready = false, i = 0; ready || i < 600; i++) {
        const s = await mujocoStatus();
        if (!alive.current || watch.current !== mineNow) return;
        if (s.ready && !ready) { ready = true; setOpening(false); setNote(changes.some((c) => c.coded) ? "Playing the code in MuJoCo, without the changes you haven't burned" : "Playing in MuJoCo"); }
        if (!s.running) {
          if (ready && !s.log.includes("Traceback")) { setNote(""); return; } // closed by hand
          const at = [...s.log.matchAll(/(argos(?:_mujoco)?\.py)", line (\d+)/g)].pop(), last = s.log.trim().split("\n").pop();
          throw new Error(at ? `MuJoCo stopped. ${at[1]} line ${at[2]}: ${last}` : last || "MuJoCo closed before it opened a window");
        }
        await new Promise((r) => setTimeout(r, ready ? 1000 : 500));
      }
    } catch (e) { setNote((e as Error).message); }
    setOpening(false);
  };
  const run = () => { setNote(""); if (now) stop(); else if (!fresh) wanted.current = true; else if (ready) play(moves); };

  latest.current = { run, edited };

  const slip = fresh ? result!.mujoco : null; // a mistake in argos_mujoco.py stops only desktop MuJoCo
  const shown = file === "player" ? slip ?? problem : problem ?? slip, elsewhere = shown?.file && shown.file !== open?.name ? `${shown.file} line ${shown.line}: ` : shown?.line ? `${!shown.file && file ? "Your program, line" : "Line"} ${shown.line}: ` : "";
  const say = shown ? <><TriangleAlert {...icon} />{elsewhere}{shown.text}</> : now ? `Line ${now.line}, ${now.name}` : note || ended || (!result ? "Starting Python"
    : mine?.changed && mine.old ? "Your copy is from another version of the app. Reset it to get the new one" : file === "player" ? "Changes here work only in desktop MuJoCo" : "");
  const bad = (name?: string) => (shown && shown.file === name ? shown.line : 0);
  return (
    <aside className="seq-panel" aria-label="Sequence">
      <header>
        <strong>Sequence</strong>
        <div className="seq-examples" role="group" aria-label={file ? "Files" : "Examples"}>
          {file ? FILES.map((f) => (
            <TipWrap key={f.name} tip={f.tip}><button type="button" className="btn ghost" aria-pressed={file === f.key} onClick={() => setFile(f.key)}>{f.name}{program.files[f.key].changed && <i aria-label="changed" />}</button></TipWrap>
          )) : EXAMPLES.map((e) => (
            <TipWrap key={e.name} tip={<><strong>{e.name} example</strong><br />{e.tip}. Replaces the text. Undo brings it back.</>}>
              <button type="button" className="btn ghost" onClick={() => { stop(); setNote(""); setName(e.name.toLowerCase().replace(" ", "-")); main.current!.replace(e.text); }}>{e.name}</button>
            </TipWrap>
          ))}
        </div>
        <IconBtn name="Full code" tip={file ? "Back to your program." : "Read and change the Python behind the moves."} icon={FileCode} aria-pressed={!!file} onClick={() => setFile(file ? null : "argos")} />
        {file && <IconBtn name="Reset" tip={`Put back the original ${open!.name}. Undo brings your changes back.`} icon={RotateCcw} disabled={!mine!.changed} onClick={() => apis[file].current!.replace(ORIGINALS[file])} />}
        <IconBtn name="Open" tip="Open a .py file. It runs in the app, away from your files." icon={FolderOpen} onClick={openFile} />
        <IconBtn name="Save" tip={file ? `Save a copy of ${open!.name}` : "Save as a .py file"} icon={Save} onClick={saveAs} />
        <div className="seq-play">
          <TipWrap tip={now ? <><strong>Stop playing</strong><br />Goes back to standing</> : <><strong>Play</strong><kbd>⌘ ↵</kbd></>}>
            <button type="button" className="btn primary icon" aria-label={now ? "Stop playing" : "Play"} data-playing={!!now} disabled={!ready} onClick={run}>{now ? <Square {...icon} /> : <Play {...icon} />}</button>
          </TipWrap>
          <TipWrap tip={isTauri ? "Opens MuJoCo and plays this program with the same robot, floor and balance. Simulation only. There it runs as a normal Python program on your Mac, so only play files you trust." : "Only in the desktop app. Save the file and play it with argos_mujoco.py"}>
            <button type="button" className="btn icon" aria-label="MuJoCo" disabled={!fresh || !ready || !!slip || opening || !isTauri} onClick={mujoco}>{opening ? <LoaderCircle {...icon} className="seq-wait" /> : <ExternalLink {...icon} />}</button>
          </TipWrap>
        </div>
      </header>
      <Editor api={main} name="Python program" text={text} onText={on.text} onRun={on.run} hidden={!!file} now={now?.line} bad={bad()} />
      {FILES.map((f) => <Editor key={f.key} api={apis[f.key]} name={f.name} text={program.files[f.key].text} onText={on[f.key]} onRun={on.run} hidden={file !== f.key} bad={bad(f.name)} wide />)}
      {result?.printed && <pre className="seq-out" aria-label="Printed">{result.printed.trimEnd()}</pre>}
      <footer>
        {file && (
          <select className="seq-jump" aria-label={`Go to a part of ${open!.name}`} value="" onChange={(e) => apis[file].current!.go(+e.target.value)}>
            <option value="" disabled>Go to</option>
            {jumps.map((p) => <option key={p.line} value={p.line}>{p.name}</option>)}
          </select>
        )}
        {!file && <More id="sim.moves" label="Moves">
          <div className="seq-moves">
            {MOVES.map(([n, line, tip]) => (
              <TipWrap key={n} tip={<><strong>{n}</strong><br />{tip}</>}><button type="button" className="btn" onClick={() => main.current!.add(line)}>{n}</button></TipWrap>
            ))}
          </div>
        </More>}
        <p id="seq-say" role="status" data-bad={!!shown}>
          {say}
        </p>
      </footer>
    </aside>
  );
}
