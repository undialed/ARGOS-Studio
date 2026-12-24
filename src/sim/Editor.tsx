// A small Python editor: a textarea over the same text in color.
import { memo, useEffect, useMemo, useRef } from "react";
import { paint, Piece } from "./paint";

/** macOS can turn quotes curly, which Python refuses. */
function straight(el: HTMLTextAreaElement) {
  const text = el.value.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'"), { selectionStart, selectionEnd } = el;
  if (text !== el.value) { el.value = text; el.setSelectionRange(selectionStart, selectionEnd); }
  return text;
}
/** How deep the line after this one starts. */
const indent = (line: string) => /^ */.exec(line)![0] + (/:\s*(#.*)?$/.test(line) ? "    " : "");

const Line = memo(({ pieces, now, bad }: { pieces: Piece[]; now: boolean; bad: boolean }) => (
  <div className="seq-line" data-now={now} data-bad={bad}>
    {pieces.map(([kind, words], k) => kind ? <span key={k} data-kind={kind}>{words}</span> : words)}{"\n"}
  </div>
), (a, b) => a.now === b.now && a.bad === b.bad && a.pieces.length === b.pieces.length && a.pieces.every((p, i) => p[0] === b.pieces[i][0] && p[1] === b.pieces[i][1]));

export type EditorApi = {
  /** Put other text in, like typing, so Undo can take it back. */
  replace: (text: string) => void;
  /** The same, with the view and the cursor's line kept where they were. */
  write: (text: string) => void;
  /** Add lines under the one the cursor is on, as deep as it. */
  add: (lines: string) => void;
  /** Show a line, counted from 0. */
  go: (line: number) => void;
};
export const Editor = memo(({ api, name, text, onText, onRun, hidden, now = 0, bad = 0, wide = false }: {
  api: React.RefObject<EditorApi | null>; name: string; text: string; onText: (text: string) => void; onRun: () => void; hidden: boolean; now?: number; bad?: number; wide?: boolean;
}) => {
  const area = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => paint(text), [text]);
  useEffect(() => { if (now) box.current?.querySelector('[data-now="true"]')?.scrollIntoView({ block: "nearest" }); }, [now]);

  const type = (words: string) => {
    const el = area.current!;
    if (!document.execCommand(words ? "insertText" : "delete", false, words)) { el.setRangeText(words, el.selectionStart, el.selectionEnd, "end"); onText(el.value); }
  };
  api.current = {
    replace(words) {
      area.current!.focus();
      area.current!.select();
      type(words.replace(/\r\n?/g, "\n"));
      area.current!.setSelectionRange(0, 0);
      box.current!.scrollTo(0, 0);
    },
    write(words) {
      const el = area.current!, focus = document.activeElement as HTMLElement | null, top = box.current!.scrollTop, end = el.value.length - el.selectionEnd;
      el.focus({ preventScroll: true });
      el.select();
      type(words);
      const at = Math.max(0, words.length - end);
      el.setSelectionRange(at, at);
      box.current!.scrollTop = top;
      if (focus !== el) focus?.focus({ preventScroll: true });
    },
    add(words) {
      const el = area.current!;
      el.focus();
      const end = el.value.indexOf("\n", el.selectionStart), at = end < 0 ? el.value.length : end, line = el.value.slice(el.value.lastIndexOf("\n", at - 1) + 1, at);
      el.setSelectionRange(at, at);
      const pad = indent(line), more = words.split("\n").map((l) => l && pad + l).join("\n");
      type(line.trim() ? "\n" + more : more.slice(line.length));
    },
    go(line) {
      const el = area.current!, at = el.value.split("\n").slice(0, line).reduce((n, l) => n + l.length + 1, 0);
      el.focus({ preventScroll: true });
      el.setSelectionRange(at, at);
      box.current!.scrollTo(0, (box.current!.querySelectorAll(".seq-line")[line] as HTMLElement).offsetTop);
    },
  };
  /** Tab moves whole lines when several are picked. Shift Tab on a line with no indent leaves the editor. */
  const tab = (e: React.KeyboardEvent) => {
    const el = area.current!, { selectionStart: a, selectionEnd: b, value } = el;
    const from = value.lastIndexOf("\n", a - 1) + 1, many = value.slice(a, b).includes("\n");
    if (!e.shiftKey && !many) { e.preventDefault(); return type(" ".repeat(4 - ((a - from) % 4))); }
    const stop = many && value[b - 1] === "\n" ? b - 1 : b, end = value.indexOf("\n", stop), to = end < 0 ? value.length : end;
    const old = value.slice(from, to), moved = e.shiftKey ? old.replace(/^ {1,4}/gm, "") : old.replace(/^(?=.)/gm, "    ");
    if (moved === old) return;
    e.preventDefault();
    el.setSelectionRange(from, to);
    type(moved);
    if (many) el.setSelectionRange(from, from + moved.length);
    else { const at = Math.max(from, a + moved.length - old.length); el.setSelectionRange(at, at); }
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) return tab(e);
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) return onRun();
    const el = area.current!;
    type("\n" + indent(el.value.slice(el.value.lastIndexOf("\n", el.selectionStart - 1) + 1, el.selectionStart)));
  };
  return (
    <div className="seq-code" data-wide={wide} hidden={hidden} ref={box} onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); area.current?.focus(); } }}>
      <div className="seq-page">
        <pre aria-hidden>{lines.map((l, i) => <Line key={i} pieces={l} now={now === i + 1} bad={bad === i + 1} />)}</pre>
        <textarea ref={area} aria-label={name} aria-invalid={bad > 0} aria-describedby="seq-say" value={text} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off"
          onChange={(e) => onText(straight(e.target))} onKeyDown={keys} />
      </div>
    </div>
  );
}, (a, b) => a.text === b.text && a.hidden === b.hidden && a.now === b.now && a.bad === b.bad && a.onText === b.onText && a.onRun === b.onRun);
