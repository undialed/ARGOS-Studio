// A picture of the whole window as it looks now: a dead copy of the page, in the look it wears. It lies over the live app while
// that puts on the other look, so an effect can show both at once. change.ts sees to it that no press goes through it.

const FINISH = /^retro-(blind|raise|sweep)$/;
const FORGETS = "canvas, input, textarea, select"; // a copy of these comes without what is drawn or typed in it
const USES = ["fill", "stroke", "clip-path", "mask"];

export function still() {
  const app = document.getElementById("root")!;
  window.dispatchEvent(new Event("argos-still")); // the 3D view draws itself, so its canvas can be read
  const copy = app.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.classList.add("look-still");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.querySelector<HTMLElement>(".stop-slot")!.style.visibility = "hidden"; // the real one is always there to be seen
  const mine = copy.querySelectorAll<HTMLElement>(FORGETS);
  app.querySelectorAll<HTMLElement>(FORGETS).forEach((el, i) => {
    const to = mine[i];
    if (el instanceof HTMLCanvasElement) { if (el.width && el.height) (to as HTMLCanvasElement).getContext("2d")!.drawImage(el, 0, 0); }
    else (to as HTMLInputElement).value = (el as HTMLInputElement).value;
  });
  // The pointer is never on the copy, so the button it is on keeps how it looks.
  const buttons = copy.querySelectorAll<HTMLElement>("button");
  app.querySelectorAll("button").forEach((el, i) => {
    if (!el.matches(":hover")) return;
    const { backgroundColor, borderColor, boxShadow, color } = getComputedStyle(el);
    Object.assign(buttons[i].style, { backgroundColor, borderColor, boxShadow, color });
  });
  // Patterns and fades are found by their id. The copy brings its own, or it would show those of the new look.
  const ids = new Set<string>();
  for (const el of copy.querySelectorAll("svg [id]")) { ids.add(el.id); el.id = `still-${el.id}`; }
  for (const el of copy.querySelectorAll(USES.map((a) => `[${a}^="url(#"]`).join())) for (const a of USES) {
    const id = /^url\(#(.+)\)$/.exec(el.getAttribute(a) ?? "")?.[1];
    if (id && ids.has(id)) el.setAttribute(a, `url(#still-${id})`);
  }
  const moved: [number, number, number][] = [];
  app.querySelectorAll("*").forEach((el, i) => { if (el.scrollTop || el.scrollLeft) moved.push([i, el.scrollTop, el.scrollLeft]); });
  return {
    copy,
    /** Once it is on the page. */
    settle() {
      if (moved.length) { const all = copy.querySelectorAll("*"); for (const [i, top, left] of moved) { all[i].scrollTop = top; all[i].scrollLeft = left; } }
      for (const a of copy.getAnimations({ subtree: true })) if (FINISH.test((a as CSSAnimation).animationName)) a.finish();
    },
  };
}
