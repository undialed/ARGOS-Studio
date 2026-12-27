/** A panel draws itself in only when its own button opens it. After a key, or together with its page, it is simply there. */
export function atOnce(names: RegExp) {
  let quick = false;
  window.addEventListener("keydown", () => { quick = true; }, true);
  window.addEventListener("pointerdown", (e) => { quick = !!(e.target as Element).closest?.(".rail-btn"); }, true);
  window.addEventListener("animationstart", (e) => {
    if (quick && names.test(e.animationName)) for (const a of (e.target as Element).getAnimations()) if ((a as CSSAnimation).animationName === e.animationName) a.finish();
  }, true);
}
