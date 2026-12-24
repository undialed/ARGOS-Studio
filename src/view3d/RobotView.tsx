import { useCallback, useLayoutEffect, useRef, useState } from "react";
import * as T from "three";
import { model, ModelProps } from "./model";
import { axes, mix, near, orbit, View } from "./orbit";
import { TipWrap } from "../ui/Tip";
import { ViewCube } from "./ViewCube";
import "./panes.css";

const HOME: View = { yaw: -29.3, pitch: 16, roll: 0 };
const FOV = 44; // degrees, for views with a floor
const TURN = 320; // ms for a move started from the cube
/** Fixed views beside the main one, in a 2 by 2 grid. Top sits above Left with the front on the same side, so they line up. */
const PANES: readonly { name: string; view: View }[] = [
  { name: "Top", view: { yaw: 0, pitch: 90, roll: 0 } },
  { name: "Front", view: { yaw: -90, pitch: 0, roll: 0 } },
  { name: "Left", view: { yaw: 0, pitch: 0, roll: 0 } },
];
type Rig = { go(to: (from: View) => View, animate: boolean): void; drag(right: number, up: number): void; home(animate: boolean): void };

export function RobotView({ panes = false, ...props }: ModelProps & { panes?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const update = useRef<(p: ModelProps) => void>(undefined);
  const rig = useRef<Rig>(undefined);
  const small = useRef<(HTMLCanvasElement | null)[]>([]);
  const [view, setView] = useState(HOME);
  const [error, setError] = useState(false);
  const go = useCallback<Rig["go"]>((to, animate) => rig.current?.go(to, animate), []);
  const drag = useCallback<Rig["drag"]>((right, up) => rig.current?.drag(right, up), []);
  const home = useCallback<Rig["home"]>((animate) => rig.current?.home(animate), []);
  useLayoutEffect(() => {
    const el = host.current!;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
    if (!context) {
      setError(true);
      return;
    }
    const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    el.appendChild(canvas);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // A floor needs perspective: without it there is no horizon and the floor fills every view.
    const scene = new T.Scene(), floor = !!props.ground;
    const camera = floor ? new T.PerspectiveCamera(FOV, 1, 0.01, 1000) : new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
    let zoom = 1, half = 0.43, wide = 0.43; // half the height and width of the picture at the robot, m, before zoom
    /** Zooming out moves a perspective camera back, so the picture never gets a fisheye look. */
    const lens = () => {
      camera.zoom = floor ? Math.max(1, zoom) : zoom;
      camera.updateProjectionMatrix();
    };
    const distance = () => (floor ? half / Math.tan((FOV * Math.PI) / 360) / Math.min(1, zoom) : 1.36);
    const robot = model(),
      sun = new T.DirectionalLight(0xffffff, 2);
    sun.position.set(-0.6, 1, 0.8);
    scene.add(robot.root, robot.floor, new T.HemisphereLight(0xffffff, 0xd2d2ce, 1.7), sun);
    let raf = 0, drawn = [0, 0]; // drawn: canvas size, px
    const render = () => {
      if (raf || document.hidden || !el.clientWidth) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (document.hidden || !el.clientWidth) return;
        if (PANES.map(drawPane).some(Boolean)) {
          renderer.setScissorTest(false);
          renderer.setViewport(0, 0, drawn[0], drawn[1]);
        }
        renderer.render(scene, camera);
      });
    };
    /** Draws a fixed view in a corner of the main canvas and copies it out, so all views share one model. */
    const side = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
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
      side.position.copy(middle).addScaledVector(out, 1.36);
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
    const middle = new T.Vector3(0, -0.085, 0), target = middle.clone();
    let now = HOME, goal = HOME, turning = 0;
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
      };
      tick();
    };
    const drag = (right: number, up: number) => {
      cancelAnimationFrame(turning);
      now = goal = orbit(now, right, up);
      place();
    };
    rig.current = { go: (to, animate) => fly(to(goal), animate), drag, home: (animate) => fly(near(HOME, now), animate, true) };
    const grip = { id: -1, x: 0, y: 0, pan: false };
    const down = (e: PointerEvent) => {
      if (grip.id >= 0 || e.button > 2) return;
      Object.assign(grip, { id: e.pointerId, x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey });
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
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
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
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
    place();
    const stage = floor ? el.closest<HTMLElement>(".stage") : null;
    const resize = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      wide = Math.max(0.35, ((el.dataset.panes === "true" ? 0.33 : 0.43) * w) / h);
      half = (wide * h) / w;
      if (camera instanceof T.PerspectiveCamera) camera.aspect = w / h;
      else Object.assign(camera, { left: -wide, right: wide, top: half, bottom: -half });
      drawn = [w, h];
      if (stage && camera instanceof T.PerspectiveCamera) {
        // Same picture, continued under the panels to the edges of the stage, so the floor has no cut edge.
        const a = el.getBoundingClientRect(), b = stage.getBoundingClientRect(), x = b.left - a.left, y = b.top - a.top;
        drawn = [b.width, b.height];
        camera.setViewOffset(w, h, x, y, b.width, b.height);
        Object.assign(canvas.style, { position: "absolute", left: `${x}px`, top: `${y}px` });
      }
      lens();
      renderer.setSize(drawn[0], drawn[1]);
      place();
    });
    resize.observe(el);
    if (stage) resize.observe(stage);
    const lost = () => setError(true);
    canvas.addEventListener("webglcontextlost", lost);
    document.addEventListener("visibilitychange", render);
    update.current = (p) => {
      robot.update(p);
      render();
    };
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(turning);
      rig.current = undefined;
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      document.removeEventListener("visibilitychange", render);
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      update.current = undefined;
    };
  }, []);
  useLayoutEffect(() => update.current?.(props));
  return (
    <>
      <div className="view-main" data-panes={panes}>
        <div ref={host} className="view-host" data-panes={panes}>
          {error && <div className="soon">3D view unavailable</div>}
        </div>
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
