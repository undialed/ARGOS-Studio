// From one look to the other. The live app puts the new look on at once, under a picture of the old one, and an effect takes
// the picture away. The picture is not the app, so nobody may act on it or be misled by it:
// - There is none while a robot is connected (`atOnce` instead), and it goes as soon as one is being connected.
// - A press never goes through it. It ends the change, and only STOP, the tabs and the look switch, which have the same place in
//   both looks, get the press as well.
// - It goes as soon as a key is pressed or something is scrolled.
import { flushSync } from "react-dom";
import { link } from "../link/store";
import { getLook, Look, setLook } from "../themes";
import { still } from "./still";

export type Stage = {
  w: number; h: number; x: number; y: number; // the window and the middle of the button, px
  retro: boolean; // Retro comes; else the original comes back
  old: HTMLElement; // the picture of the old look
  lay(el: HTMLElement, z: number): void; // puts something over the window until the effect is over
};
/** `frame` draws the effect at `t`, from 0 to 1. */
export type Effect = { ms: number; start(s: Stage): { frame(t: number): void; end?(): void } };

/** The quiet one, for who wants less motion. */
export const fade: Effect = { ms: 200, start: ({ old }) => ({ frame(t) { old.style.opacity = `${1 - t * t * (3 - 2 * t)}`; } }) };

/** The new look all at once: nothing fades from one to the other, and panels that are there already don't arrive again. */
export function wear(look: Look) {
  const quiet = document.createElement("style");
  quiet.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(quiet);
  try {
    flushSync(() => setLook(look));
    void document.body.offsetWidth;
  } finally { quiet.remove(); }
  for (const a of document.getAnimations()) if (/^retro-(blind|raise|sweep)$/.test((a as CSSAnimation).animationName)) a.finish();
  // WebKit gives a list that scrolls already the new look's scrollbar only when it gets a new one.
  for (const el of document.querySelectorAll<HTMLElement>("#root *")) {
    if (el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    const { scrollTop, scrollLeft } = el, was = el.style.overflow;
    el.style.overflow = "hidden";
    void el.offsetWidth;
    el.style.overflow = was;
    el.scrollTo(scrollLeft, scrollTop);
  }
}
/** Each look's letters, from the app's own files. Loaded before they show, but never waited for long. */
export const letters = (look: Look) => Promise.race([document.fonts.load(look === "retro" ? '13px "Departure Mono"' : '13px "Victor Mono Variable"', "aΩ→"), new Promise((r) => setTimeout(r, 250))]);

let end: (() => void) | undefined, up = false; // up: the picture is there
let gone = -1e9; // since when the new look is there to be seen; Infinity: not drawn yet
let before: DOMRect | undefined; // where Stop was in the look before
/** Nobody can aim at what is not drawn yet, so the time starts with the second frame: the first one is on the screen by then. */
const turn = (look: Look) => {
  before = document.querySelector("#root .stop-slot")?.getBoundingClientRect();
  gone = Infinity;
  wear(look);
  requestAnimationFrame(() => requestAnimationFrame(() => { gone = performance.now(); }));
};
const NONE = { at: -1e9, x: 0, y: 0 };
let missed = NONE; // the last that was seen of the press before this one, if it was for nobody
let begun = false, eating = false; // eating: this press is for nobody, up to its click
const onStop = (e: MouseEvent) => !!document.elementFromPoint(e.clientX, e.clientY)?.closest("#root .stop");
/** Whether a press is meant for Stop, whatever gets the event: the pointer is on it, or where it was in the look before and the new one
 * has not been there for 0.6 s. The looks draw it in different sizes. */
export const atStop = (e: MouseEvent) =>
  onStop(e) || (!!before && e.timeStamp - gone < 600 && e.clientX >= before.left && e.clientX < before.right && e.clientY >= before.top && e.clientY < before.bottom);
/** Every part of a press comes by here first. What was aimed at the look before reaches nothing: neither the press that took its picture
 * away, nor the clicks that go on from it, nor one that comes too soon after to be aimed at what lies there now. With a robot connected
 * that is every press until the new look has been there for 0.6 s and the pointer has been still as long, wherever it is. */
const gate = (e: Event) => {
  const { type, detail, clientX: x, clientY: y } = e as MouseEvent, now = e.timeStamp, on = (what: string) => !!(e.target as Element).closest?.(`#root :is(${what})`);
  if (type === "click" && !detail) return; // it comes from a key
  const second = type === "mousedown" && !begun; // a second button gets no pointerdown while one is held
  begun = type === "pointerdown" || (begun && type !== "mousedown");
  const stop = on(".stop") || onStop(e as MouseEvent), same = on(".rail-tabs, .look-switch");
  if (type === "pointerdown" || second) {
    const { open, connecting } = link.get(), robot = open || connecting, hit = up || now - gone < (robot ? 600 : 250);
    if (end) up && !stop ? end() : setTimeout(end); // STOP never waits for a look, and before the picture is up everything is what it looks like
    if (stop) return;
    const goesOn = missed !== NONE && (detail > 1 || (now - missed.at < 600 && (robot || Math.hypot(x - missed.x, y - missed.y) < 24))); // detail: which click of a double or triple one
    eating = (second && eating) || (!same && (hit || goesOn));
    if (!eating && !same) missed = NONE;
  }
  if (stop || !eating) return;
  missed = { at: now, x, y };
  if (type !== "pointerdown") e.preventDefault(); // without a mousedown there would be no telling where a press begins
  e.stopPropagation(); // not from other listeners on the window: Stop has to hear every press, whichever of the two came first
};
const GATED = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "auxclick", "contextmenu"];

const guard = () => { for (const type of GATED) window.addEventListener(type, gate, true); }; // adding it again changes nothing

/** The new look with no effect: for a key press, and always with a robot connected. What shows then has to be the real thing, since one
 * click can move the robot, and it has to change with the click, not some time after it, under a pointer that has moved on. */
export function atOnce(look: Look) {
  end?.();
  guard();
  turn(look);
}

/** `button`: where it starts. */
export function change(effect: Effect, button: Element) {
  end?.();
  guard();
  const look: Look = getLook() === "retro" ? "original" : "retro", layers: Element[] = [];
  let raf = 0, over = false, late = 0, show: ReturnType<Effect["start"]> | undefined;
  const done = () => {
    if (over) return;
    over = true;
    end = undefined;
    up = false;
    cancelAnimationFrame(raf);
    clearTimeout(late);
    document.removeEventListener("visibilitychange", early);
    window.removeEventListener("resize", early);
    window.removeEventListener("keydown", typed, true);
    window.removeEventListener("wheel", scrolled, true);
    unwatch();
    layers.forEach((l) => l.remove());
    show?.end?.();
    if (getLook() !== look) turn(look);
  };
  const early = () => { if (up) gone = performance.now(); done(); }, soon = () => void setTimeout(early); // soon: after what is going on now
  const typed = (e: KeyboardEvent) => { if (!/^(Shift|Control|Alt|Meta)$/.test(e.key)) up ? early() : soon(); };
  const scrolled = () => { if (up) early(); }; // or the app would scroll away under the picture
  const unwatch = link.subscribe(() => { layers.forEach((l) => l.remove()); soon(); });
  end = early;
  document.addEventListener("visibilitychange", early); // no frames are drawn while the window is hidden
  window.addEventListener("resize", early);
  window.addEventListener("keydown", typed, true);
  window.addEventListener("wheel", scrolled, { capture: true, passive: true });
  const lay = (el: HTMLElement, z: number) => { el.style.zIndex = `${z}`; layers.push(el); document.body.append(el); };

  const run = async () => {
    await letters(look);
    if (over) return;
    const { copy: old, settle } = still(), b = button.getBoundingClientRect(), { ms } = effect;
    late = window.setTimeout(done, ms + 2000); // whatever happens, the picture never stays
    lay(old, 41);
    up = true;
    settle();
    wear(look);
    show = effect.start({ w: innerWidth, h: innerHeight, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), retro: look === "retro", old, lay });
    const { frame } = show, film = import.meta.env.DEV && (window as { film?: (frame: (t: number) => void, ms: number, done: () => void) => void }).film; // tests step through it by hand
    if (film) { clearTimeout(late); return film(frame, ms, done); }
    let shown = 0, last = 0;
    const tick = () => {
      const now = performance.now();
      if (last) shown += Math.min(34, now - last); // a late frame holds it up, but never makes it jump
      last = now;
      if (shown >= ms) return done();
      try { frame(shown / ms); } catch (e) { done(); throw e; }
      raf = requestAnimationFrame(tick);
    };
    tick();
  };
  void run().catch((e) => { done(); console.error(e); });
}
