import { expect, it } from "vitest";
import { paint } from "./paint";

it("colors Python without changing a character", () => {
  const text = "def f(t):  # it's\n  s = 'a # b' + \"\"\"x\ny\"\"\"\n\n  walk(1)\n'open";
  const lines = paint(text);
  expect(lines.map((l) => l.map((p) => p[1]).join("")).join("\n")).toBe(text);
  const of = (kind: string) => lines.flat().filter((p) => p[0] === kind).map((p) => p[1]);
  expect(of("word")).toEqual(["def"]);
  expect(of("move")).toEqual(["walk"]);
  expect(of("num")).toEqual(["1"]);
  expect(of("note")).toEqual(["# it's"]);
  expect(of("text")).toEqual(["'a # b'", '"""x', 'y"""', "'open"]);
});
