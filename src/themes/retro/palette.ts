// Retro's colours for the drawings that are not reachable from CSS: black, white, one orange spot ink.
export { view3d } from "./view3d";

const INK = "#111111", PAPER = "#ffffff", SPOT = "#ff5a1f";

/** The wiring diagram (wiring/Art.tsx): the parts keep their real colours, printed flat inside black outlines. */
export const art = { ink: INK, line: INK, shadow: false, white: PAPER, paper: PAPER, steel: PAPER, grey: INK, faint: PAPER, orange: SPOT, orangeDark: INK };

/** The side-view leg (gait/draw.tsx): black outlines on white. The patterns live in retro/pixels.ts. A pattern that turns with its limb is
 *  slow to draw, so only the housing and the shadows are dithered, and both stand still. Faces that lean are left out. */
const part = (width: number, face = PAPER) => ({ tones: [face, "", "", ""], edge: INK, width, crease: INK });
export const leg = {
  paint: {
    print: part(2), plate: part(1.4, "url(#r-g12)"), wheel: part(1.4), steel: part(0.8), ball: part(0.6), dark: { tones: [INK, "", "", ""], edge: INK, width: 0.8 },
    bell: { tones: [INK, PAPER, INK, INK], edge: INK, width: 0.6 }, copper: { tones: [PAPER, PAPER, INK, INK], edge: INK, width: 0.5 },
  },
  inside: INK, light: [PAPER, PAPER, PAPER], wound: INK, rim: 1.8, shade: { fill: "url(#r-g50)", soft: 0, firm: 1, x: 3, y: 4 },
  raised: ["plate", "shin", "rodfront", "front"],
};
