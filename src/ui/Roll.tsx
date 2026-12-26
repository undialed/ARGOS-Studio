import { useLayoutEffect, useRef } from "react";
import { Reel } from "./reel";
import "./roll.css";

/** A number that turns like a slot machine when it jumps to a new value. Pass the finished text, unit included.
    Not for numbers that change all the time, like a clock or a sensor: those are plain text. */
export function Roll({ children }: { children: string }) {
  const root = useRef<HTMLSpanElement>(null), view = useRef<HTMLSpanElement>(null), reel = useRef<Reel>(null);
  useLayoutEffect(() => {
    reel.current = new Reel(root.current!, view.current!, children);
    return () => reel.current!.rest();
  }, []);
  useLayoutEffect(() => reel.current!.set(children), [children]);
  return <span className="roll" ref={root}><span className="roll-t">{children}</span><span className="roll-v" ref={view} aria-hidden /></span>;
}

/** The same for a number in a text box. Goes right before the input; the box itself shows whenever nothing turns. */
export const RollOver = ({ children }: { children: string }) => <span className="roll-over" aria-hidden><Roll>{children}</Roll></span>;
