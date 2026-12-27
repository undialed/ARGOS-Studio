import { RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import * as T from "three";
import { strands } from "../ui/strand";
import { lead, SEAT } from "./lead";
import { model, ModelProps } from "./model";
import { axes, level, mix, near, orbit, View } from "./orbit";
import { TipWrap } from "../ui/Tip";
import { ViewCube } from "./ViewCube";
import { perLook, useLook } from "../themes";
import "./panes.css";

const HOME: View = { yaw: -29.3, pitch: 16, roll: 0 };
const INK = perLook((s) => s.view3d);
const FOV = 44; // degrees, for views with a floor
const FAR = 5; // m from the robot to a camera without perspective, so a long cable never reaches behind it
const TURN = 320; // ms for a move started from the cube
const GLIDE = 260; // ms for the picture to settle after a panel opens or closes
/** The hand-held end of the cable: middle of the plug and the cable's far end, px in this view, its droop, and how far it is into the socket, 0 to 1. */
export type Lead = { x: number; y: number; x1: number; y1: number; sag: number; k: number };
export type LeadApi = { place(l: Lead): void };
/** Pull the robot by its body: ready, or why not, and what letting go does. Direction is level, x rear and z left. */
export type Pull = { ready: boolean; max: number; release(newton: number, way: readonly [number, number]): void };
/** Force for a pull of so many px. Under 12 px it is a click, not a pull. */
export const newtons = (px: number, max: number) => (px < 12 ? 0 : Math.min(max, 10 + 5 * Math.floor((px - 12) / 7)));
/** Fixed views beside the main one, in a 2 by 2 grid. Top sits above Left with the front on the same side, so they line up. */
const PANES: readonly { name: string; view: View }[] = [
  { name: "Top", view: { yaw: 0, pitch: 90, roll: 0 } },
  { name: "Front", view: { yaw: -90, pitch: 0, roll: 0 } },
  { name: "Left", view: { yaw: 0, pitch: 0, roll: 0 } },
];
type Rig = { go(to: (from: View) => View, animate: boolean): void; drag(right: number, up: number): void; home(animate: boolean): void };

export function RobotView({ panes = false, pull, cable, onPort, ...props }: ModelProps & {
  panes?: boolean; pull?: Pull;
  cable?: { shown: boolean; api: RefObject<LeadApi | null> }; // give it from the first render, or never
  onPort?: (x: number, y: number) => void; // where the plug sits when it is in, px in this view
}) {
  const rope = useRef<SVGSVGElement>(null);
  const hooks = useRef({ pull, onPort, cable, panes });
  hooks.current = { pull, onPort, cable, panes };
  const host = useRef<HTMLDivElement>(null);
  const update = useRef<(p: ModelProps) => void>(undefined);
  const rig = useRef<Rig>(undefined);
  const small = useRef<(HTMLCanvasElement | null)[]>([]);
  const look = useLook(), kept = useRef<{ view: View; zoom: number; target: T.Vector3; hand?: Lead }>(undefined); // for the scene of the next look
  const [view, setView] = useState(HOME);
  const [error, setError] = useState(false);
  const go = useCallback<Rig["go"]>((to, animate) => rig.current?.go(to, animate), []);
  const drag = useCallback<Rig["drag"]>((right, up) => rig.current?.drag(right, up), []);
  const home = useCallback<Rig["home"]>((animate) => rig.current?.home(animate), []);
  useLayoutEffect(() => {
    const el = host.current!;
    const canvas = document.createElement("canvas");
    const ink = INK[look], antialias = !ink, was = kept.current;
    const context = canvas.getContext("webgl2", { alpha: true, antialias });
    if (!context) {
      setError(true);
      return;
    }
    const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias });
    el.appendChild(canvas);
    setError(false); // it may have gone wrong in the look before
    renderer.setPixelRatio(ink?.ratio ?? Math.min(window.devicePixelRatio, 2));
    // A floor needs perspective: without it there is no horizon and the floor fills every view.
    const scene = new T.Scene(), floor = !!props.ground;
    const camera = floor ? new T.PerspectiveCamera(FOV, 1, 0.01, 1000) : new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12);
    let zoom = was?.zoom ?? 1, half = 0.43, wide = 0.43; // half the height and width of the picture at the robot, m, before zoom
    /** Zooming out moves a perspective camera back, so the picture never gets a fisheye look. */
    const lens = () => {
      camera.zoom = floor ? Math.max(1, zoom) : zoom;
      camera.updateProjectionMatrix();
    };
    const distance = () => (floor ? half / Math.tan((FOV * Math.PI) / 360) / Math.min(1, zoom) : FAR);
    const robot = model(ink),
      sun = new T.DirectionalLight(0xffffff, 2);
    sun.position.set(-0.6, 1, 0.8);
    const wire = cable && lead(ink);
    if (wire) scene.add(wire.root);
    let hand = was?.hand, busy = false;
    /** Puts the cable where the hand or the socket has it. The loose end floats nearer than the robot, so nothing hides it. */
    const layCable = () => {
      const h = hooks.current;
      if (!wire || !h.cable) return;
      wire.root.visible = h.cable.shown && (h.panes || !!hand);
      if (!wire.root.visible) return;
      if (h.panes || !hand || hand.k >= 1) return wire.pose(1);
      const [right, up, out] = axes(now).map((a) => new T.Vector3(...a)), px = (2 * wide) / zoom / el.clientWidth;
      const at = (x: number, y: number) => target.clone().addScaledVector(out, 0.8).addScaledVector(right, (x - el.clientWidth / 2) * px).addScaledVector(up, (el.clientHeight / 2 - y) * px);
      wire.pose(hand.k, { plug: at(hand.x, hand.y), end: at(hand.x1, hand.y1), right, up, out, px, sag: hand.sag });
    };
    if (cable) cable.api.current = { place(l) { hand = l; if (!busy) render(); } };
    scene.add(robot.root, robot.floor, new T.HemisphereLight(0xffffff, 0xd2d2ce, 1.7), sun);
    let raf = 0, drawn = [0, 0]; // drawn: canvas size, px
    const paint = () => {
      raf = 0;
      if (document.hidden || !el.clientWidth) return;
      if (wire) {
        camera.updateMatrixWorld();
        busy = true; // the plug may answer with a new place, which this frame still draws
        hooks.current.onPort?.(...spot(SEAT));
        busy = false;
        layCable();
      }
      if (PANES.map(drawPane).some(Boolean)) {
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, drawn[0], drawn[1]);
      }
      renderer.render(scene, camera);
      if (tug.id >= 0) drawRope();
    };
    const render = () => { if (!raf && !document.hidden && el.clientWidth) raf = requestAnimationFrame(paint); };
    /** Drawn right now, because someone is about to copy the canvas: a 3D picture can only be read just after it was drawn. */
    const now3d = () => { cancelAnimationFrame(raf); paint(); };
    /** Where a point on the body is on screen, px from this view's corner. */
    const spot = (local: T.Vector3): [number, number] => {
      const p = robot.root.localToWorld(local.clone()).project(camera), a = canvas.getBoundingClientRect(), b = el.getBoundingClientRect();
      return [a.left - b.left + ((p.x + 1) / 2) * a.width, a.top - b.top + ((1 - p.y) / 2) * a.height];
    };
    // ---- pulling the robot
    const tug = { id: -1, at: new T.Vector3(), x: 0, y: 0, x0: 0, y0: 0 }, ray = new T.Raycaster();
    const touch = (e: PointerEvent) => {
      const a = canvas.getBoundingClientRect();
      ray.setFromCamera(new T.Vector2(((e.clientX - a.left) / a.width) * 2 - 1, 1 - ((e.clientY - a.top) / a.height) * 2), camera);
      return ray.intersectObject(robot.root, true)[0]?.point;
    };
    /** Force and level direction of the pull. */
    const aim = () => {
      const [x, y] = spot(tug.at), dx = tug.x - x, dy = tug.y - y;
      // Only a hand that moved can pull: the robot walking away under a still pointer is not one.
      const moved = Math.hypot(tug.x - tug.x0, tug.y - tug.y0) >= 12;
      return { x, y, newton: !moved ? 0 : newtons(Math.hypot(dx, dy), hooks.current.pull?.max ?? 0), way: level(now, dx, -dy) };
    };
    const drawRope = () => {
      const svg = rope.current;
      if (!svg) return;
      const a = tug.id >= 0 ? aim() : null, on = !!a?.newton;
      svg.style.display = on ? "" : "none";
      if (!a || !on) return;
      const [low, high] = strands(a.x, a.y, tug.x, tug.y), [p, q, end, label] = svg.children;
      p.setAttribute("d", low);
      q.setAttribute("d", high);
      end.setAttribute("cx", `${tug.x}`);
      end.setAttribute("cy", `${tug.y}`);
      label.setAttribute("x", `${tug.x}`);
      label.setAttribute("y", `${tug.y - 20}`);
      label.textContent = `${a.newton} N`;
    };
    const letGo = (fire: boolean) => {
      if (tug.id < 0) return;
      const a = aim();
      tug.id = -1;
      canvas.style.cursor = "";
      drawRope();
      if (fire && a.newton && hooks.current.pull?.ready) hooks.current.pull.release(a.newton, a.way);
    };
    const quit = (e: KeyboardEvent) => { if (e.key === "Escape") letGo(false); };
    /** Draws a fixed view in a corner of the main canvas and copies it out, so all views share one model. */
    const side = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12);
    const drawPane = ({ view }: (typeof PANES)[number], i: number) => {
      const to = small.current[i], w = to?.clientWidth, h = to?.clientHeight, ratio = renderer.getPixelRatio();
      if (!to || !w || !h) return false;
      const W = Math.round(w * ratio), H = Math.round(h * ratio);
      if (to.width !== W || to.height !== H) Object.assign(to, { width: W, height: H });
      const tall = Math.max(0.24, (0.31 * h) / w), across = (tall * w) / h;
      Object.assign(side, { left: -across, right: across, top: tall, bottom: -tall });
      side.updateProjectionMatrix();
      const [r, u, out] = axes(view).map((a) => new T.Vector3(...a));
      side.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(r, u, out));
      side.position.copy(middle).addScaledVector(out, FAR);
      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      renderer.setScissorTest(true);
      renderer.render(scene, side);
      const c = to.getContext("2d")!;
      c.clearRect(0, 0, W, H);
      c.drawImage(canvas, 0, canvas.height - H, W, H, 0, 0, W, H);
      return true;
    };
    // ---- camera: `now` is drawn, `goal` is where a cube click is taking it
    const middle = new T.Vector3(0, -0.085, 0), target = was?.target ?? middle.clone();
    let now = was?.view ?? HOME, goal = now, turning = 0, land: (() => void) | undefined; // land: end a turn at once
    const place = () => {
      const [right, up, out] = axes(now).map((a) => new T.Vector3(...a));
      camera.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, out));
      camera.position.copy(target).addScaledVector(out, distance());
      setView(now);
      render();
    };
    const fly = (to: View, animate: boolean, recenter = false) => {
      cancelAnimationFrame(turning);
      goal = to;
      const from = now, pan = target.clone(), zoomed = zoom, began = performance.now();
      const still = !animate || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const tick = () => {
        const t = still ? 1 : Math.min(1, (performance.now() - began) / TURN), k = 1 - (1 - t) ** 4;
        now = mix(from, to, k);
        if (recenter) {
          target.lerpVectors(pan, middle, k);
          zoom = zoomed + (1 - zoomed) * k;
          lens();
        }
        place();
        if (t < 1) turning = requestAnimationFrame(tick);
        else land = undefined;
      };
      land = () => { now = to; if (recenter) { target.copy(middle); zoom = 1; } };
      tick();
    };
    const drag = (right: number, up: number) => {
      cancelAnimationFrame(turning);
      land = undefined;
      now = goal = orbit(now, right, up);
      place();
    };
    rig.current = { go: (to, animate) => fly(to(goal), animate), drag, home: (animate) => fly(near(HOME, now), animate, true) };
    const grip = { id: -1, x: 0, y: 0, pan: false };
    const down = (e: PointerEvent) => {
      if (grip.id >= 0 || tug.id >= 0 || e.button > 2) return;
      const hit = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && hooks.current.pull?.ready && touch(e);
      if (hit) {
        const b = el.getBoundingClientRect();
        Object.assign(tug, { id: e.pointerId, at: robot.root.worldToLocal(hit.clone()), x: e.clientX - b.left, y: e.clientY - b.top, x0: e.clientX - b.left, y0: e.clientY - b.top });
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = "grabbing";
        return;
      }
      Object.assign(grip, { id: e.pointerId, x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey });
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (tug.id === e.pointerId) {
        const b = el.getBoundingClientRect();
        tug.x = e.clientX - b.left;
        tug.y = e.clientY - b.top;
        return drawRope();
      }
      if (grip.id < 0 && tug.id < 0 && hooks.current.pull) canvas.style.cursor = hooks.current.pull.ready && touch(e) ? "grab" : "";
      if (grip.id !== e.pointerId) return;
      const dx = e.clientX - grip.x, dy = e.clientY - grip.y;
      Object.assign(grip, { x: e.clientX, y: e.clientY });
      if (!grip.pan) return drag((-dx * 360) / el.clientHeight, (dy * 360) / el.clientHeight);
      const [right, up] = axes(now).map((a) => new T.Vector3(...a)), k = (2 * wide) / zoom / el.clientWidth;
      target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      place();
    };
    const lift = (e: PointerEvent) => {
      if (grip.id === e.pointerId) grip.id = -1;
      if (tug.id === e.pointerId) letGo(e.type === "pointerup");
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (tug.id >= 0) return; // zooming would stretch the pull
      const by = e.deltaY * (e.deltaMode === 1 ? 16 : 1) * (e.ctrlKey ? 10 : 1);
      zoom = Math.max(0.45, Math.min(6, zoom * Math.exp(-0.0005 * by)));
      lens();
      place();
    };
    const menu = (e: Event) => e.preventDefault();
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("contextmenu", menu);
    window.addEventListener("keydown", quit);
    place();
    const stage = floor || cable ? el.closest<HTMLElement>(".stage") : null;
    // The frame the robot is composed in: width, height, and where the canvas starts in it. Glides when a panel moves its edges.
    let frame = [0, 0, 0, 0], gliding = 0;
    const compose = ([w, h, x, y]: number[]) => {
      frame = [w, h, x, y];
      wide = Math.max(0.35, (0.43 * w) / h);
      half = (wide * h) / w;
      if (camera instanceof T.PerspectiveCamera) camera.aspect = w / h;
      else Object.assign(camera, { left: -wide, right: wide, top: half, bottom: -half });
      camera.setViewOffset(w, h, x, y, drawn[0], drawn[1]);
      lens();
    };
    const resize = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      wide = Math.max(0.35, ((el.dataset.panes === "true" ? 0.33 : 0.43) * w) / h);
      half = (wide * h) / w;
      if (camera instanceof T.PerspectiveCamera) camera.aspect = w / h;
      else Object.assign(camera, { left: -wide, right: wide, top: half, bottom: -half });
      drawn = [w, h];
      if (stage && el.dataset.panes !== "true") {
        // Same picture, continued under the panels to the edges of the stage, so the floor and the cable have no cut edge.
        const a = el.getBoundingClientRect(), b = stage.getBoundingClientRect(), x = b.left - a.left, y = b.top - a.top;
        const same = drawn[0] === b.width && drawn[1] === b.height && frame[0] > 0, from = frame, to = [w, h, x, y], began = performance.now();
        drawn = [b.width, b.height];
        Object.assign(canvas.style, { position: "absolute", left: `${x}px`, top: `${y}px` });
        cancelAnimationFrame(gliding);
        if (same && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          const tick = () => {
            const t = Math.min(1, (performance.now() - began) / GLIDE), k = 1 - (1 - t) ** 4;
            compose(from.map((v, i) => v + (to[i] - v) * k));
            place();
            if (t < 1) gliding = requestAnimationFrame(tick);
          };
          return tick();
        }
        compose(to);
      } else {
        camera.clearViewOffset();
        frame = [0, 0, 0, 0];
        canvas.removeAttribute("style");
        Object.assign(canvas.style, { touchAction: "none" });
      }
      lens();
      renderer.setSize(drawn[0], drawn[1]);
      place();
    });
    resize.observe(el);
    if (stage) resize.observe(stage);
    const lost = () => setError(true), back = () => { setError(false); render(); };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", back);
    document.addEventListener("visibilitychange", render);
    window.addEventListener("argos-still", now3d);
    update.current = (p) => {
      robot.update(p);
      render();
    };
    return () => {
      land?.();
      kept.current = { view: now, zoom, target, hand };
      cancelAnimationFrame(raf);
      cancelAnimationFrame(turning);
      cancelAnimationFrame(gliding);
      window.removeEventListener("keydown", quit);
      rig.current = undefined;
      if (cable) cable.api.current = null;
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", back);
      document.removeEventListener("visibilitychange", render);
      window.removeEventListener("argos-still", now3d);
      scene.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.LineSegments) {
          o.geometry.dispose();
          (o.material as T.MeshBasicMaterial).map?.dispose();
          o.material.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      update.current = undefined;
    };
  }, [look]);
  useLayoutEffect(() => update.current?.(props));
  return (
    <>
      <div className="view-main" data-panes={panes}>
        <div ref={host} className="view-host" data-panes={panes}>
          {error && <div className="soon">3D view unavailable</div>}
        </div>
        {pull && (
          <svg className="pull" ref={rope} style={{ display: "none" }} aria-hidden>
            <path stroke="#c2410c" /><path stroke="var(--capstan)" /><circle r="8" /><text textAnchor="middle" />
          </svg>
        )}
        {!error && <ViewCube view={view} go={go} drag={drag} home={home} />}
      </div>
      {panes && !error && (
        <div className="panes" role="group" aria-label="Other views">
          {PANES.map((p, i) => (
            <TipWrap key={p.name} tip="Click to look from here in the main view">
              <button type="button" className="pane" aria-label={`Look from ${p.name.toLowerCase()} in the main view`} onClick={(e) => go((v) => near(p.view, v), e.detail > 0)}>
                <canvas ref={(c) => { small.current[i] = c; }} />
                <span>{p.name}</span>
              </button>
            </TipWrap>
          ))}
        </div>
      )}
    </>
  );
}
