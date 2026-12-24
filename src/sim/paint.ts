// Colors for the Python editor. Only words, numbers, strings and notes; Python itself finds the mistakes.
const WORDS = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" "));
const MOVES = new Set("stand walk trot gait body thrust feet follow balance ground robot".split(" "));
const PIECE = /("""|''')[\s\S]*?(?:\1|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|#[^\n]*|[A-Za-z_]\w*|\d[\w.]*/g;
export type Piece = [kind: "" | "word" | "move" | "text" | "note" | "num", words: string];

export function paint(text: string): Piece[][] {
  const lines: Piece[][] = [[]];
  const put = (kind: Piece[0], words: string) => words.split("\n").forEach((w, i) => { if (i) lines.push([]); if (w) lines[lines.length - 1].push([kind, w]); });
  let at = 0;
  for (const m of text.matchAll(PIECE)) {
    const w = m[0], c = w[0], kind = c === "#" ? "note" : c === '"' || c === "'" ? "text" : WORDS.has(w) ? "word" : MOVES.has(w) ? "move" : c >= "0" && c <= "9" ? "num" : "";
    put("", text.slice(at, m.index));
    put(kind, w);
    at = m.index + w.length;
  }
  put("", text.slice(at));
  return lines;
}
