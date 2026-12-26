import { X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { choosePdf } from "../bridge";
import { fit, pan, toPage, toScreen, zoomAt, type Camera } from "../engine/camera";
import type { PagePoint } from "../engine/geometry";
import { lineUp, UNMOVED } from "../engine/overlay";
import type { Matrix } from "../bridge";
import { createOverlay, openPath, showDoc } from "../state/documents";
import { activeDoc, activePage, get, set, useStore, type Doc } from "../state/store";
import { Shell } from "./Dialogs";
import { ColorButton } from "./StyleControls";

type Layer = { key: number; doc: number; page: number; color: string; matrix: Matrix };
type Tinted = { sizes: OffscreenCanvas[]; scale: number };
type Aligning = { layer: number; points: PagePoint[] };

const COLORS = ["#ff0000", "#0000ff", "#00a651", "#ff7f00", "#7030a0", "#008080"];
const SNAP_PX = 12;
const SMALLEST = 400;
const MARK = "#ff8f00";

let keys = 0;

function firstLayers(): Layer[] {
  const { docs } = get();
  const doc = activeDoc(get())!;
  const page = activePage(get());
  const other = docs.find((one) => one.id !== doc.id);
  const layer = (from: Doc, sheet: number, color: string): Layer => ({ key: ++keys, doc: from.id, page: Math.min(from.pages.length, sheet), color, matrix: UNMOVED });
  return [layer(doc, page, COLORS[0]!), other ? layer(other, page, COLORS[1]!) : layer(doc, page < doc.pages.length ? page + 1 : Math.max(1, page - 1), COLORS[1]!)];
}

async function tint(doc: Doc, page: number, color: string): Promise<Tinted> {
  const { bitmap, scale } = await doc.renderer.bare(page);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (const [mode, fill] of [["saturation", "#000000"], ["screen", color]] as const) {
    ctx.globalCompositeOperation = mode;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const sizes = [canvas];
  for (let last = canvas; Math.max(last.width, last.height) > SMALLEST; ) {
    const half = new OffscreenCanvas(Math.ceil(last.width / 2), Math.ceil(last.height / 2));
    half.getContext("2d")!.drawImage(last, 0, 0, half.width, half.height);
    sizes.push((last = half));
  }
  return { sizes, scale };
}

const sheetOf = (docs: Doc[], layer: Layer) => docs.find((doc) => doc.id === layer.doc)?.pages[layer.page - 1];

function Sheets({ layers, docs, aligning, onPoint }: { layers: Layer[]; docs: Doc[]; aligning: Aligning | null; onPoint: (point: PagePoint) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tints = useRef(new Map<string, Promise<Tinted>>());
  const ready = useRef(new Map<string, Tinted>());
  const camera = useRef<Camera | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [, repaint] = useState(0);
  const again = () => repaint((n) => n + 1);
  const nameOf = (layer: Layer) => `${layer.doc}:${layer.page}:${layer.color}`;
  const only = aligning ? layers[aligning.points.length < 2 ? 0 : aligning.layer]! : null;

  useEffect(() => {
    const wanted = new Set(layers.map(nameOf));
    for (const name of tints.current.keys()) if (!wanted.has(name)) tints.current.delete(name), ready.current.delete(name);
    for (const layer of layers) {
      const [name, doc] = [nameOf(layer), docs.find((one) => one.id === layer.doc)];
      if (!doc || tints.current.has(name)) continue;
      const drawing = tint(doc, layer.page, layer.color);
      tints.current.set(name, drawing);
      drawing.then((made) => { if (tints.current.get(name) === drawing) ready.current.set(name, made), again(); }, () => tints.current.delete(name));
    }
  }, [layers, docs]);

  useEffect(() => {
    const canvas = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    const view = { width: canvas.clientWidth, height: canvas.clientHeight };
    [canvas.width, canvas.height] = [Math.round(view.width * dpr), Math.round(view.height * dpr)];
    const base = sheetOf(docs, layers[0]!);
    const ctx = canvas.getContext("2d")!;
    if (!base) return;
    camera.current ??= fit(base, view, 8);
    const { zoom, x, y } = camera.current;
    const sheet = only ? sheetOf(docs, only)! : base;
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, x * dpr, y * dpr);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.beginPath();
    ctx.rect(0, 0, sheet.width, sheet.height);
    ctx.clip();
    ctx.globalCompositeOperation = "multiply";
    ctx.imageSmoothingQuality = "high";
    for (const layer of only ? [only] : layers) {
      const picture = ready.current.get(nameOf(layer));
      if (!picture) continue;
      ctx.save();
      if (!only) ctx.transform(...layer.matrix);
      const [full] = picture.sizes;
      const shown = (full!.width / picture.scale) * zoom * dpr;
      ctx.drawImage(picture.sizes.findLast((size) => size.width >= shown) ?? full!, 0, 0, full!.width / picture.scale, full!.height / picture.scale);
      ctx.restore();
    }
    if (!aligning) return;
    ctx.resetTransform();
    ctx.scale(dpr, dpr);
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = ctx.fillStyle = MARK;
    ctx.lineWidth = 2;
    ctx.font = "bold 13px Roboto, sans-serif";
    const from = aligning.points.length < 2 ? 0 : 2;
    aligning.points.slice(from).forEach((point, i) => {
      const at = toScreen(camera.current!, point);
      ctx.beginPath();
      ctx.arc(at.x, at.y, 7, 0, Math.PI * 2);
      ctx.moveTo(at.x - 12, at.y);
      ctx.lineTo(at.x + 12, at.y);
      ctx.moveTo(at.x, at.y - 12);
      ctx.lineTo(at.x, at.y + 12);
      ctx.stroke();
      ctx.fillText(String(i + 1), at.x + 10, at.y - 8);
    });
  });

  useEffect(() => {
    const canvas = ref.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!camera.current) return;
      const box = canvas.getBoundingClientRect();
      camera.current = zoomAt(camera.current, Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)), event.clientX - box.left, event.clientY - box.top);
      again();
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  const pick = async (event: React.PointerEvent) => {
    const doc = docs.find((one) => one.id === only?.doc);
    if (!only || !doc || !camera.current) return;
    const box = ref.current!.getBoundingClientRect();
    const [raw, reach] = [toPage(camera.current, event.clientX - box.left, event.clientY - box.top), SNAP_PX / camera.current.zoom];
    onPoint((await doc.renderer.snapIndex(only.page))?.find(raw, reach)?.point ?? raw);
  };
  return (
    <canvas
      ref={ref}
      className={`overlay-sheets${aligning ? " aligning" : ""}`}
      aria-label="Preview"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMove={(event) => {
        const held = press.current;
        if (!held || !camera.current) return;
        const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
        if (!held.moved && Math.hypot(dx, dy) < 4) return;
        press.current = { x: event.clientX, y: event.clientY, moved: true };
        camera.current = pan(camera.current, dx, dy);
        again();
      }}
      onPointerUp={(event) => {
        const held = press.current;
        press.current = null;
        if (held && !held.moved) void pick(event);
      }}
    />
  );
}

export function OverlayDialog() {
  const docs = useStore((s) => s.docs);
  const [layers, setLayers] = useState(firstLayers);
  const [aligning, setAligning] = useState<Aligning | null>(null);
  const change = (index: number, next: Partial<Layer>) => setLayers((now) => now.map((layer, i) => (i === index ? { ...layer, ...next } : index === 0 && "page" in next ? { ...layer, matrix: UNMOVED } : layer)));
  const label = (layer: Layer) => sheetOf(docs, layer)?.label ?? "";

  const browse = async (index: number) => {
    const home = activeDoc(get())?.id;
    const path = await choosePdf();
    if (!path) return;
    await openPath(path);
    const opened = get().docs.find((doc) => doc.path === path);
    if (home) showDoc(home);
    if (opened) change(index, { doc: opened.id, page: 1, matrix: UNMOVED });
  };
  const take = (point: PagePoint) => {
    if (!aligning) return;
    const points = [...aligning.points, point];
    if (points.length < 4) return setAligning({ ...aligning, points });
    const matrix = lineUp([points[0]!, points[1]!], [points[2]!, points[3]!]);
    if (matrix) change(aligning.layer, { matrix });
    setAligning(null);
  };
  const step = aligning && `Point ${(aligning.points.length % 2) + 1} on ${label(layers[aligning.points.length < 2 ? 0 : aligning.layer]!)}`;

  return (
    <Shell title="Overlay Pages" wide>
      <form
        className="overlay-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (aligning) return;
          set({ dialog: null });
          void createOverlay(layers.map(({ doc, page, color, matrix }) => ({ id: doc, page, color, matrix })));
        }}
      >
        <fieldset className="overlay-layers" disabled={!!aligning}>
          {layers.map((layer, i) => (
            <div key={layer.key} className="overlay-layer" role="group" aria-label={`Layer ${i + 1}`}>
              <ColorButton label={`Color ${i + 1}`} value={layer.color} onPick={(color) => color && change(i, { color })} />
              <select aria-label={`PDF ${i + 1}`} value={layer.doc} onChange={(event) => (event.target.value ? change(i, { doc: Number(event.target.value), page: 1, matrix: UNMOVED }) : void browse(i))}>
                {docs.map((doc) => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
                <option value="">Open another PDF…</option>
              </select>
              <select aria-label={`Page ${i + 1}`} value={layer.page} onChange={(event) => change(i, { page: Number(event.target.value), matrix: UNMOVED })}>
                {docs.find((doc) => doc.id === layer.doc)?.pages.map((page, n) => <option key={n} value={n + 1}>{page.label}</option>)}
              </select>
              {i > 0 && <button type="button" className="button outlined" onClick={() => setAligning({ layer: i, points: [] })}>Align</button>}
              {i > 0 && layers.length > 2 && <button type="button" className="toggle" aria-label={`Remove layer ${i + 1}`} onClick={() => setLayers((now) => now.filter((_, n) => n !== i))}><X size={13} /></button>}
            </div>
          ))}
          {layers.length < COLORS.length && (
            <button type="button" className="button" onClick={() => setLayers((now) => [...now, { ...now.at(-1)!, key: ++keys, color: COLORS.find((color) => !now.some((layer) => layer.color === color))!, matrix: UNMOVED }])}>Add Page</button>
          )}
        </fieldset>
        <Sheets layers={layers} docs={docs} aligning={aligning} onPoint={take} />
        <div className="dialog-buttons">
          {step && <span role="status">{step}</span>}
          <span className="spacer" />
          <button type="button" className="button" onClick={() => (aligning ? setAligning(null) : set({ dialog: null }))}>Cancel</button>
          <button className="button primary" disabled={!!aligning}>Create…</button>
        </div>
      </form>
    </Shell>
  );
}
