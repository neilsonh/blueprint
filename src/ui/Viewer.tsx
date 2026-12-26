import { useEffect, useMemo, useRef, useState } from "react";
import { fit, pan, toPage, toScreen, zoomAt, type Camera } from "../engine/camera";
import { grow, type PagePoint, type Rect } from "../engine/geometry";
import { PAPER, PRIORITY, RenderCancelled, type Picture, type Rendering } from "../engine/renderer";
import { enterPage } from "../markup/paint";
import { onPicture } from "../markup/pictures";
import { writeCamera, readCamera } from "../state/cameras";
import { focusPane, goToPage } from "../state/documents";
import { get, paneDoc, set, useSlice, useStore, type Focus } from "../state/store";
import { clickAt, cursorFor, hover as hoverTool, learnPage, linkAt, move, press, release, selectUnder, type Input } from "../state/tools";
import { Readings } from "./Readings";
import { InlineEditor } from "./InlineEditor";
import { drawScene } from "./scene";
import { openContextMenu } from "./ContextMenu";

const SHARP_DELAY_MS = 60;
const SHARP_MARGIN = 0.25;
const SHARP_MAX_PIXELS = 20_000_000;
const SETTLE_MS = 40;
const ZOOM_STEP = 1.25;
const CLICK_SLOP_PX = 4;
const LEGIBLE_PX = 16;
const FIT_MARGIN = 2;

type Sharp = { camera: Camera; mx: number; my: number; width: number; height: number };

const fitWidth = (page: { width: number; height: number }, view: { width: number; height: number }): Camera => {
  const zoom = (view.width - FIT_MARGIN * 2) / page.width;
  return { zoom, x: FIT_MARGIN, y: Math.max(FIT_MARGIN, (view.height - page.height * zoom) / 2) };
};

export function Viewer({ pane }: { pane: number }) {
  const s = useSlice((st) => ({ docId: st.panes[pane]?.docId ?? null, page: st.panes[pane]?.page ?? 1, revision: paneDoc(st, pane)?.revision ?? 0, tool: st.tool.kind, dimmed: st.settings.dimmed, focused: st.focused === pane }));
  const containerRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const sharpRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const renderer = useMemo(() => paneDoc(get(), pane)?.renderer ?? null, [s.docId, s.revision, pane]);

  useEffect(() => {
    const doc = paneDoc(get(), pane);
    const size = doc?.pages[s.page - 1];
    if (!renderer || !doc || !size) return;
    const pageNumber = s.page;
    const container = containerRef.current!;
    const base = baseRef.current!;
    const sharp = sharpRef.current!;
    const overlay = overlayRef.current!;
    const layer = layerRef.current!;
    const sharpContext = sharp.getContext("2d")!;
    const overlayContext = overlay.getContext("2d")!;
    let view = { width: container.clientWidth, height: container.clientHeight };
    let dpr = window.devicePixelRatio || 1;
    let camera: Camera = { zoom: 1, x: 0, y: 0 };
    let backdrop = 0;
    let baseScale = 1;
    let shown: Sharp | null = null;
    let pending: Sharp | null = null;
    let task: Rendering | null = null;
    let sharpTimer = 0;
    let settleTimer = 0;
    let frame = 0;
    let disposed = false;
    let hovering: Input | null = null;
    let linked = "";
    let overlayCamera = camera;
    setFailed(false);
    sharp.style.visibility = "hidden";

    const paintBase = (picture: Picture | null) => {
      if (picture) {
        baseScale = picture.scale;
        base.width = picture.bitmap.width;
        base.height = picture.bitmap.height;
        base.getContext("2d")!.drawImage(picture.bitmap, 0, 0);
      } else {
        baseScale = 0.05;
        base.width = Math.max(1, Math.ceil(size.width * baseScale));
        base.height = Math.max(1, Math.ceil(size.height * baseScale));
        const ctx = base.getContext("2d")!;
        ctx.fillStyle = PAPER;
        ctx.fillRect(0, 0, base.width, base.height);
      }
    };

    const placeBase = () => {
      base.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${(size.width * camera.zoom) / base.width}, ${(size.height * camera.zoom) / base.height})`;
      layer.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    };

    const placeSharp = () => {
      if (!shown || (shown.camera.zoom < camera.zoom && shown.camera.zoom * dpr < backdrop)) return void (sharp.style.visibility = "hidden");
      const k = camera.zoom / shown.camera.zoom;
      sharp.style.transform = `translate(${camera.x - (shown.camera.x + shown.mx) * k}px, ${camera.y - (shown.camera.y + shown.my) * k}px) scale(${k})`;
      sharp.style.visibility = "visible";
    };

    const covers = (area: Sharp) => {
      if (area.camera.zoom !== camera.zoom) return false;
      const left = camera.x - area.camera.x - area.mx;
      const top = camera.y - area.camera.y - area.my;
      return left <= 0 && top <= 0 && left + area.width >= view.width && top + area.height >= view.height;
    };

    const renderSharp = () => {
      if (disposed || !view.width || !view.height) return;
      const target = { ...camera };
      const room = Math.min(SHARP_MARGIN, Math.max(0, (Math.sqrt(SHARP_MAX_PIXELS / (view.width * view.height * dpr * dpr)) - 1) / 2));
      const [mx, my] = [Math.round(view.width * room), Math.round(view.height * room)];
      const next: Sharp = { camera: target, mx, my, width: view.width + mx * 2, height: view.height + my * 2 };
      const [width, height] = [Math.round(next.width * dpr), Math.round(next.height * dpr)];
      const current = renderer.render({ page: pageNumber, scale: target.zoom * dpr, offsetX: (target.x + mx) * dpr, offsetY: (target.y + my) * dpr, width, height, background: PAPER, priority: PRIORITY.view });
      task = current;
      pending = next;
      current.promise.then(
        (bitmap) => {
          if (disposed || task !== current) return bitmap.close();
          task = null;
          pending = null;
          sharp.width = width;
          sharp.height = height;
          sharp.style.width = `${next.width}px`;
          sharp.style.height = `${next.height}px`;
          sharpContext.beginPath();
          sharpContext.rect((target.x + mx) * dpr, (target.y + my) * dpr, size.width * target.zoom * dpr, size.height * target.zoom * dpr);
          sharpContext.clip();
          sharpContext.drawImage(bitmap, 0, 0);
          bitmap.close();
          shown = next;
          placeSharp();
          if (!covers(next)) scheduleSharp();
        },
        (error: unknown) => {
          if (!(error instanceof RenderCancelled) && !disposed) setFailed(true);
        },
      );
    };

    const scheduleSharp = (force = false) => {
      if (!force && ((shown && covers(shown)) || (task && pending && covers(pending)))) return;
      task?.cancel();
      task = null;
      pending = null;
      window.clearTimeout(sharpTimer);
      sharpTimer = window.setTimeout(renderSharp, SHARP_DELAY_MS);
    };

    const drawOverlay = () => {
      frame = 0;
      window.clearTimeout(settleTimer);
      overlayCamera = { ...camera };
      overlay.style.transform = "";
      overlayContext.setTransform(1, 0, 0, 1, 0, 0);
      overlayContext.clearRect(0, 0, overlay.width, overlay.height);
      const live = paneDoc(get(), pane);
      if (!live) return;
      const visible: Rect = { ...toPage(camera, 0, 0), width: view.width / camera.zoom, height: view.height / camera.zoom };
      enterPage(overlayContext, camera, dpr);
      drawScene(overlayContext, { doc: live, page: pageNumber, pane, zoom: camera.zoom, visible: grow(visible, 20 / camera.zoom), hover: hovering, toScreen: (p: PagePoint) => toScreen(camera, p), dpr });
    };
    const requestOverlay = () => {
      frame ||= requestAnimationFrame(drawOverlay);
    };

    const placeOverlay = () => {
      const k = camera.zoom / overlayCamera.zoom;
      overlay.style.transform = `translate(${camera.x - overlayCamera.x * k}px, ${camera.y - overlayCamera.y * k}px) scale(${k})`;
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(requestOverlay, SETTLE_MS);
    };

    const update = (next: Camera, manual = true) => {
      camera = next;
      writeCamera(pane, camera, view);
      placeBase();
      placeSharp();
      placeOverlay();
      scheduleSharp();
      if (manual && get().fit) set({ fit: null });
    };

    const fitted = () => (get().fit === "width" ? fitWidth(size, view) : fit(size, view, FIT_MARGIN));

    const cameraFor = ({ rect, camera: exact }: Focus, resting: Camera): Camera => {
      if (exact || !rect) return exact ?? fitted();
      const zoom = Math.min(Math.max(resting.zoom, LEGIBLE_PX / Math.max(rect.height, rect.width / 6, 1)), view.width / (rect.width * 1.2 || 1), view.height / (rect.height * 1.2 || 1));
      const [a, b] = [toScreen(resting, rect), toScreen(resting, { x: rect.x + rect.width, y: rect.y + rect.height })];
      if (zoom === resting.zoom && a.x >= 0 && a.y >= 0 && b.x <= view.width && b.y <= view.height) return resting;
      return { zoom, x: view.width / 2 - (rect.x + rect.width / 2) * zoom, y: view.height / 2 - (rect.y + rect.height / 2) * zoom };
    };

    const sizeCanvases = () => {
      view = { width: container.clientWidth, height: container.clientHeight };
      dpr = window.devicePixelRatio || 1;
      overlay.width = Math.round(view.width * dpr);
      overlay.height = Math.round(view.height * dpr);
      overlay.style.width = `${view.width}px`;
      overlay.style.height = `${view.height}px`;
    };

    const ready = renderer.readyOverview(pageNumber);
    paintBase(ready ?? renderer.readyThumbnail(pageNumber) ?? null);
    if (ready) backdrop = ready.scale;
    sizeCanvases();
    const kept = readCamera(pane);
    const wanted = get().focus[pane];
    const resting = get().fit || !kept ? fitted() : kept;
    const start = wanted ? cameraFor(wanted, resting) : resting;
    update(start, !!wanted?.rect && start !== resting);
    drawOverlay();

    const observer = new ResizeObserver(() => {
      if (container.clientWidth === view.width && container.clientHeight === view.height) return;
      sizeCanvases();
      if (!view.width || !view.height) return;
      update(get().fit ? fitted() : camera, false);
      drawOverlay();
    });
    observer.observe(container);

    const loadBase = (first: boolean) =>
      renderer.overview(pageNumber, true).then((picture) => {
        if (disposed || !picture) return;
        paintBase(picture);
        backdrop = picture.scale;
        placeBase();
        placeSharp();
        if (!first) scheduleSharp(true);
        container.dataset.ready = "true";
        for (const neighbor of [pageNumber + 1, pageNumber - 1]) void renderer.overview(neighbor, false);
      });
    void loadBase(true);
    if (!ready) window.clearTimeout(sharpTimer), renderSharp();
    if (pane === get().focused) learnPage(pageNumber);

    const stopPictures = onPicture(requestOverlay);
    const stopRepaint = renderer.onRepaint((page) => page === pageNumber && void loadBase(false));

    let seenFocus = wanted?.key;
    let seenZoom = get().zoomRequest?.key;
    let seenFit = get().fit;
    const stopStore = useStore.subscribe((now, before) => {
      const focus = now.focus[pane];
      if (focus && focus.key !== seenFocus) {
        seenFocus = focus.key;
        const next = cameraFor(focus, camera);
        if (next !== camera) update(next, !!focus.rect);
      }
      const request = now.zoomRequest;
      if (request && request.pane === pane && request.key !== seenZoom) {
        seenZoom = request.key;
        if (request.kind !== "fit") update(zoomAt(camera, request.kind === "in" ? ZOOM_STEP : 1 / ZOOM_STEP, view.width / 2, view.height / 2));
        else update(fitted(), false);
      }
      if (now.fit !== seenFit) {
        seenFit = now.fit;
        if (now.fit) update(fitted(), false);
      }
      if (now.focused === pane && before.focused !== pane) learnPage(pageNumber);
      requestOverlay();
    });
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const inputOf = (event: MouseEvent): Input => {
      const at = local(event);
      return { pane, page: pageNumber, raw: toPage(camera, at.x, at.y), zoom: camera.zoom, shift: event.shiftKey, alt: event.altKey, toggle: event.ctrlKey || event.metaKey };
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.height : 1;
      const pinch = event.ctrlKey || event.metaKey;
      if (event.shiftKey && !pinch) return update(pan(camera, -(event.deltaX || event.deltaY) * unit, 0));
      if (get().settings.wheel === "scroll" && !pinch) return update(pan(camera, -event.deltaX * unit, -event.deltaY * unit));
      update(zoomAt(camera, Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0018)), at.x, at.y));
    };

    let gesture: { id: number; grip: "pan" | "tool" | "zoom"; startX: number; startY: number; x: number; y: number; moved: boolean; button: number } | null = null;
    const band = container.querySelector<HTMLDivElement>(".zoom-band")!;

    let held = false;

    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".inline-editor, .readings")) return;
      focusPane(pane);
      if (event.button !== 0 && event.button !== 1) return;
      if (event.button === 1) event.preventDefault();
      container.setPointerCapture(event.pointerId);
      const grip = event.button === 1 || held ? "pan" : (press(inputOf(event)) ?? "pan");
      gesture = { id: event.pointerId, grip, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false, button: event.button };
      if (grip === "pan") container.style.cursor = "grabbing";
    };

    const onMove = (event: PointerEvent) => {
      const input = inputOf(event);
      hovering = input;
      if (!gesture || gesture.id !== event.pointerId) {
        container.style.cursor = held ? "grab" : cursorFor(input);
        if (get().focused === pane) hoverTool(input);
        const link = linkAt(input.page, input.raw);
        const under = link ? `${link.rect.x},${link.rect.y},${link.url},${link.page}` : "";
        if (get().draft || get().tool.kind !== "pan" || under !== linked) requestOverlay();
        linked = under;
        return;
      }
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > CLICK_SLOP_PX) gesture.moved = true;
      if (gesture.grip === "pan") {
        if (gesture.moved) update(pan(camera, event.clientX - gesture.x, event.clientY - gesture.y));
        gesture.x = event.clientX;
        gesture.y = event.clientY;
      } else if (gesture.grip === "zoom") {
        const [a, b] = [local({ clientX: gesture.startX, clientY: gesture.startY }), local(event)];
        band.style.cssText = `display:block;left:${Math.min(a.x, b.x)}px;top:${Math.min(a.y, b.y)}px;width:${Math.abs(b.x - a.x)}px;height:${Math.abs(b.y - a.y)}px`;
      } else {
        move(input);
        requestOverlay();
      }
    };

    const onUp = (event: PointerEvent) => {
      if (gesture?.id !== event.pointerId) return;
      const done = gesture;
      gesture = null;
      const input = inputOf(event);
      if (done.grip === "tool") release(input);
      else if (done.grip === "pan" && !done.moved && done.button === 0) clickAt(input);
      else if (done.grip === "zoom") {
        band.style.display = "none";
        const [a, b] = [local({ clientX: done.startX, clientY: done.startY }), local(event)];
        if (!done.moved) update(zoomAt(camera, event.altKey ? 0.5 : 2, b.x, b.y));
        else {
          const zoom = Math.min(64, camera.zoom * Math.min(view.width / Math.max(4, Math.abs(b.x - a.x)), view.height / Math.max(4, Math.abs(b.y - a.y))));
          const middle = toPage(camera, (a.x + b.x) / 2, (a.y + b.y) / 2);
          update({ zoom, x: view.width / 2 - middle.x * zoom, y: view.height / 2 - middle.y * zoom });
        }
      }
      container.style.cursor = held ? "grab" : cursorFor(input);
      requestOverlay();
    };

    const onLeave = () => {
      if (gesture) return;
      hovering = null;
      linked = "";
      requestOverlay();
    };

    const onMenu = (event: MouseEvent) => {
      event.preventDefault();
      focusPane(pane);
      const input = inputOf(event);
      selectUnder(input);
      openContextMenu(event.clientX, event.clientY, input);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.code === "Space" && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) {
        event.preventDefault();
        held = event.type === "keydown";
        if (!gesture) container.style.cursor = held ? "grab" : hovering ? cursorFor(hovering) : "";
      }
      if (event.key === "Shift" && hovering) {
        hovering = { ...hovering, shift: event.type === "keydown" };
        requestOverlay();
      }
    };
    const onBlur = () => {
      held = false;
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("pointerdown", onDown);
    container.addEventListener("pointermove", onMove);
    container.addEventListener("pointerup", onUp);
    container.addEventListener("pointercancel", onUp);
    container.addEventListener("pointerleave", onLeave);
    container.addEventListener("contextmenu", onMenu);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      disposed = true;
      stopRepaint();
      stopPictures();
      stopStore();
      observer.disconnect();
      window.clearTimeout(sharpTimer);
      window.clearTimeout(settleTimer);
      cancelAnimationFrame(frame);
      task?.cancel();
      delete container.dataset.ready;
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("pointerdown", onDown);
      container.removeEventListener("pointermove", onMove);
      container.removeEventListener("pointerup", onUp);
      container.removeEventListener("pointercancel", onUp);
      container.removeEventListener("pointerleave", onLeave);
      container.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [renderer, s.page, pane]);

  return (
    <div ref={containerRef} className={`viewer${s.dimmed ? " dimmed" : ""}${s.focused ? " focused" : ""}`} data-page={s.page} data-pane={pane}>
      <canvas ref={baseRef} className="base" />
      <canvas ref={sharpRef} className="sharp" />
      <canvas ref={overlayRef} className="overlay" />
      <div ref={layerRef} className="page-layer">
        <InlineEditor pane={pane} page={s.page} />
      </div>
      <div className="zoom-band" />
      {s.focused && <Readings />}
      {failed && (
        <div className="viewer-failed">
          This page couldn't be drawn.
          <button className="button" onClick={() => goToPage(s.page + 1)}>
            Next page
          </button>
        </div>
      )}
    </div>
  );
}
