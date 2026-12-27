import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import wasmUrl from "@embedpdf/pdfium/pdfium.wasm?url";
import { inkOf, pack, type Strip } from "./print";
import type { PageChars, PageSize, PdfLink, RenderJob, ToRenderer } from "./renderer";

const scope = self as unknown as { postMessage: (message: unknown, transfer?: Transferable[]) => void };

const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10;
const FPDF_PRINTING = 0x800;
const PROBE_SIDE = 2400;
const JPEG_QUALITY = 0.9;
const RENDER_TOBECONTINUED = 1;
const OBJECT_PATH = 2;
const OBJECT_FORM = 5;
const SEGMENT_LINETO = 0;
const SEGMENT_BEZIERTO = 1;
const SEGMENT_MOVETO = 2;
const CURVE_STEPS = 4;
const MAX_SEGMENTS = 3_000_000;
const SLICE_MS = 12;
const VIEW_PAGES = 3;
const DEVICE_SCALE = 1000;
const LABEL_BYTES = 1024;
const VIEW_PRIORITY = 2;
const ANNOT_LINK = 2;
const ANNOT_HIDDEN = 2;
const ACTION_GOTO = 1;
const ACTION_URI = 3;

type Matrix = [number, number, number, number, number, number];
type Doc = { handle: number; buffer: number };

let engine: Promise<WrappedPdfiumModule> | null = null;
let doc: Doc | null = null;
let opened = 0;
const pages = new Map<number, number>();
const viewPages: number[] = [];
const waiting: RenderJob[] = [];
const cancelled = new Set<number>();
const hiddenObjects = new Map<number, Set<number>>();
const everHidden = new Set<number>();
let busy = false;
let asking = 0;

function pdfium() {
  engine ??= init({ locateFile: () => new URL(wasmUrl, self.location.href).href }).then((module) => {
    module.FPDF_InitLibrary();
    return module;
  });
  return engine;
}

const heapOf = (module: WrappedPdfiumModule) => (module.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;

function closeDocument(module: WrappedPdfiumModule) {
  for (const handle of pages.values()) module.FPDF_ClosePage(handle);
  pages.clear();
  viewPages.length = 0;
  if (!doc) return;
  module.FPDF_CloseDocument(doc.handle);
  module.pdfium.wasmExports.free(doc.buffer);
  doc = null;
}

function pageHandle(module: WrappedPdfiumModule, page: number) {
  const open = pages.get(page);
  if (open) return open;
  const handle = module.FPDF_LoadPage(doc!.handle, page - 1);
  if (!handle) throw new Error(`Could not load page ${page}`);
  pages.set(page, handle);
  if (hiddenObjects.has(page)) applyHidden(module, page, handle);
  return handle;
}

function applyHidden(module: WrappedPdfiumModule, page: number, handle: number) {
  const hidden = hiddenObjects.get(page);
  const count = module.FPDFPage_GetAnnotCount(handle);
  for (let i = 0; i < count; i++) {
    const annot = module.FPDFPage_GetAnnot(handle, i);
    if (!annot) continue;
    const object = module.EPDFAnnot_GetObjectNumber(annot);
    const flags = module.FPDFAnnot_GetFlags(annot);
    if (hidden?.has(object)) {
      everHidden.add(object);
      module.FPDFAnnot_SetFlags(annot, flags | ANNOT_HIDDEN);
    } else if (everHidden.delete(object)) module.FPDFAnnot_SetFlags(annot, flags & ~ANNOT_HIDDEN);
    module.FPDFPage_CloseAnnot(annot);
  }
}

function readLinks(module: WrappedPdfiumModule, pageNumber: number): PdfLink[] {
  const page = pageHandle(module, pageNumber);
  const runtime = module.pdfium;
  const top = pageToTopLeft(module, page);
  const at = (x: number, y: number) => ({ x: top[0] * x + top[2] * y + top[4], y: top[1] * x + top[3] * y + top[5] });
  const scratch = runtime.wasmExports.malloc(16);
  const f32 = (offset: number) => runtime.getValue(scratch + offset, "float");
  const links: PdfLink[] = [];
  try {
    const count = module.FPDFPage_GetAnnotCount(page);
    for (let i = 0; i < count; i++) {
      const annot = module.FPDFPage_GetAnnot(page, i);
      if (!annot) continue;
      if (module.FPDFAnnot_GetSubtype(annot) === ANNOT_LINK && module.FPDFAnnot_GetRect(annot, scratch)) {
        const a = at(f32(0), f32(4));
        const b = at(f32(8), f32(12));
        const link = module.FPDFAnnot_GetLink(annot);
        const target = link ? linkTarget(module, link) : { url: null, page: null };
        if (target.url || target.page) links.push({ rect: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, ...target });
      }
      module.FPDFPage_CloseAnnot(annot);
    }
    return [...links, ...webLinks(module, page, at)];
  } finally {
    runtime.wasmExports.free(scratch);
  }
}

function readPages(module: WrappedPdfiumModule): PageSize[] {
  const runtime = module.pdfium;
  const count = module.FPDF_GetPageCount(doc!.handle);
  const scratch = runtime.wasmExports.malloc(LABEL_BYTES);
  try {
    return Array.from({ length: count }, (_, i) => {
      const known = module.FPDF_GetPageSizeByIndexF(doc!.handle, i, scratch);
      const width = known ? runtime.getValue(scratch, "float") : 612;
      const height = known ? runtime.getValue(scratch + 4, "float") : 792;
      const bytes = module.FPDF_GetPageLabel(doc!.handle, i, scratch, LABEL_BYTES);
      const label = bytes > 2 && bytes <= LABEL_BYTES ? runtime.UTF16ToString(scratch) : "";
      return { width, height, label: label || String(i + 1) };
    });
  } finally {
    runtime.wasmExports.free(scratch);
  }
}

function linkTarget(module: WrappedPdfiumModule, link: number): { url: string | null; page: number | null } {
  const runtime = module.pdfium;
  const action = module.FPDFLink_GetAction(link);
  if (action && module.FPDFAction_GetType(action) === ACTION_URI) {
    const bytes = module.FPDFAction_GetURIPath(doc!.handle, action, 0, 0);
    if (bytes > 1) {
      const buffer = runtime.wasmExports.malloc(bytes);
      try {
        module.FPDFAction_GetURIPath(doc!.handle, action, buffer, bytes);
        return { url: runtime.UTF8ToString(buffer), page: null };
      } finally {
        runtime.wasmExports.free(buffer);
      }
    }
  }
  const dest = module.FPDFLink_GetDest(doc!.handle, link) || (action && module.FPDFAction_GetType(action) === ACTION_GOTO ? module.FPDFAction_GetDest(doc!.handle, action) : 0);
  if (dest) {
    const index = module.FPDFDest_GetDestPageIndex(doc!.handle, dest);
    if (index >= 0) return { url: null, page: index + 1 };
  }
  return { url: null, page: null };
}

function webLinks(module: WrappedPdfiumModule, page: number, at: (x: number, y: number) => { x: number; y: number }): PdfLink[] {
  const runtime = module.pdfium;
  const textPage = module.FPDFText_LoadPage(page);
  if (!textPage) return [];
  const found = module.FPDFLink_LoadWebLinks(textPage);
  const doubles = runtime.wasmExports.malloc(32);
  const links: PdfLink[] = [];
  try {
    for (let i = 0; i < module.FPDFLink_CountWebLinks(found); i++) {
      const chars = module.FPDFLink_GetURL(found, i, 0, 0);
      if (chars <= 1) continue;
      const buffer = runtime.wasmExports.malloc(chars * 2);
      let url = "";
      try {
        module.FPDFLink_GetURL(found, i, buffer, chars);
        url = runtime.UTF16ToString(buffer);
      } finally {
        runtime.wasmExports.free(buffer);
      }
      for (let r = 0; r < module.FPDFLink_CountRects(found, i); r++) {
        if (!module.FPDFLink_GetRect(found, i, r, doubles, doubles + 8, doubles + 16, doubles + 24)) continue;
        const a = at(runtime.getValue(doubles, "double"), runtime.getValue(doubles + 8, "double"));
        const b = at(runtime.getValue(doubles + 16, "double"), runtime.getValue(doubles + 24, "double"));
        links.push({ rect: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, url, page: null });
      }
    }
  } finally {
    runtime.wasmExports.free(doubles);
    module.FPDFLink_CloseWebLinks(found);
    module.FPDFText_ClosePage(textPage);
  }
  return links;
}

function readChars(module: WrappedPdfiumModule, pageNumber: number): PageChars {
  const page = pageHandle(module, pageNumber);
  const runtime = module.pdfium;
  const top = pageToTopLeft(module, page);
  const textPage = module.FPDFText_LoadPage(page);
  if (!textPage) return { text: "", boxes: new Float32Array(0) };
  const rect = runtime.wasmExports.malloc(16);
  try {
    const count = Math.max(0, module.FPDFText_CountChars(textPage));
    const boxes = new Float32Array(count * 4);
    let text = "";
    for (let i = 0; i < count; i++) {
      text += String.fromCharCode(module.FPDFText_GetUnicode(textPage, i));
      if (module.FPDFText_IsGenerated(textPage, i) === 1 || !module.FPDFText_GetLooseCharBox(textPage, i, rect)) continue;
      const left = runtime.getValue(rect, "float");
      const topY = runtime.getValue(rect + 4, "float");
      const right = runtime.getValue(rect + 8, "float");
      const bottom = runtime.getValue(rect + 12, "float");
      const ax = top[0] * left + top[2] * topY + top[4];
      const ay = top[1] * left + top[3] * topY + top[5];
      const bx = top[0] * right + top[2] * bottom + top[4];
      const by = top[1] * right + top[3] * bottom + top[5];
      boxes[i * 4] = Math.min(ax, bx);
      boxes[i * 4 + 1] = Math.min(ay, by);
      boxes[i * 4 + 2] = Math.abs(bx - ax);
      boxes[i * 4 + 3] = Math.abs(by - ay);
    }
    return { text, boxes };
  } finally {
    runtime.wasmExports.free(rect);
    module.FPDFText_ClosePage(textPage);
  }
}

function release(module: WrappedPdfiumModule) {
  for (const [page, handle] of pages) {
    if (viewPages.includes(page)) continue;
    module.FPDF_ClosePage(handle);
    pages.delete(page);
  }
}

function markViewed(page: number) {
  const index = viewPages.indexOf(page);
  if (index >= 0) viewPages.splice(index, 1);
  viewPages.push(page);
  if (viewPages.length > VIEW_PAGES) viewPages.shift();
}

const packColor = (css: string) => {
  const hex = css.trim().replace("#", "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex.slice(0, 6);
  const value = Number.parseInt(full || "ffffff", 16);
  return (0xff000000 | (Number.isNaN(value) ? 0xffffff : value)) >>> 0;
};

const channel = new MessageChannel();
const resumed: (() => void)[] = [];
channel.port1.onmessage = () => resumed.shift()?.();
const yieldToMessages = () =>
  new Promise<void>((resolve) => {
    resumed.push(resolve);
    channel.port2.postMessage(null);
  });

class Cancelled extends Error {}
class Preempted extends Error {}

const outranked = (job: RenderJob) => waiting.some((other) => other.priority > job.priority);

async function render(module: WrappedPdfiumModule, job: RenderJob, generation: number): Promise<ImageBitmap> {
  const page = pageHandle(module, job.page);
  const width = module.FPDF_GetPageWidthF(page);
  const height = module.FPDF_GetPageHeightF(page);
  const bitmap = module.FPDFBitmap_Create(job.width, job.height, 1);
  if (!bitmap) throw new Error("Could not allocate bitmap");
  const runtime = module.pdfium;
  let deadline = 0;
  const needToPause = runtime.addFunction(() => (performance.now() > deadline ? 1 : 0), "ii");
  const pause = runtime.wasmExports.malloc(12);
  try {
    runtime.setValue(pause, 1, "i32");
    runtime.setValue(pause + 4, needToPause, "i32");
    runtime.setValue(pause + 8, 0, "i32");
    module.FPDFBitmap_FillRect(bitmap, 0, 0, job.width, job.height, packColor(job.background));
    deadline = performance.now() + SLICE_MS;
    let status = module.FPDF_RenderPageBitmap_Start(bitmap, page, Math.round(job.offsetX), Math.round(job.offsetY), Math.round(width * job.scale), Math.round(height * job.scale), 0, (job.bare ? 0 : FPDF_ANNOT) | FPDF_REVERSE_BYTE_ORDER | (job.printing ? FPDF_PRINTING : 0), pause);
    while (status === RENDER_TOBECONTINUED) {
      await yieldToMessages();
      if (cancelled.delete(job.id) || generation !== opened) throw new Cancelled();
      if (outranked(job)) throw new Preempted();
      deadline = performance.now() + SLICE_MS;
      status = module.FPDF_RenderPage_Continue(page, pause);
    }
    const start = module.FPDFBitmap_GetBuffer(bitmap);
    const stride = module.FPDFBitmap_GetStride(bitmap);
    const pixels = new Uint8ClampedArray(job.width * job.height * 4);
    const heap = heapOf(module);
    for (let row = 0; row < job.height; row++) pixels.set(heap.subarray(start + row * stride, start + row * stride + job.width * 4), row * job.width * 4);
    return await createImageBitmap(new ImageData(pixels, job.width, job.height));
  } finally {
    module.FPDF_RenderPage_Close(page);
    module.FPDFBitmap_Destroy(bitmap);
    runtime.wasmExports.free(pause);
    runtime.removeFunction(needToPause);
  }
}

function printed<T>(module: WrappedPdfiumModule, pageNumber: number, area: Pick<Strip, "fullWidth" | "fullHeight" | "offsetX" | "offsetY" | "columns" | "rows">, use: (pixels: Uint8Array) => T): T {
  const page = pageHandle(module, pageNumber);
  const bitmap = module.FPDFBitmap_Create(area.columns, area.rows, 0);
  if (!bitmap) throw new Error("Could not allocate bitmap");
  try {
    module.FPDFBitmap_FillRect(bitmap, 0, 0, area.columns, area.rows, 0xffffffff);
    module.FPDF_RenderPageBitmap(bitmap, page, -area.offsetX, -area.offsetY, area.fullWidth, area.fullHeight, 0, FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER | FPDF_PRINTING);
    const start = module.FPDFBitmap_GetBuffer(bitmap);
    return use(heapOf(module).subarray(start, start + area.columns * area.rows * 4));
  } finally {
    module.FPDFBitmap_Destroy(bitmap);
  }
}

function probe(module: WrappedPdfiumModule, page: number, color: boolean, dpi: number) {
  const handle = pageHandle(module, page);
  const [width, height] = [module.FPDF_GetPageWidthF(handle), module.FPDF_GetPageHeightF(handle)];
  const scale = PROBE_SIDE / Math.max(width, height);
  const [columns, rows] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  return printed(module, page, { fullWidth: columns, fullHeight: rows, offsetX: 0, offsetY: 0, columns, rows }, (pixels) => inkOf(pixels, color, dpi));
}

function rebuild(module: WrappedPdfiumModule): Uint8Array<ArrayBuffer> {
  const writer = module.PDFiumExt_OpenFileWriter();
  try {
    if (!module.PDFiumExt_SaveAsCopy(doc!.handle, writer)) throw new Error("Could not save");
    const size = module.PDFiumExt_GetFileWriterSize(writer);
    const buffer = module.pdfium.wasmExports.malloc(size);
    if (!size || !buffer) throw new Error("Out of memory");
    try {
      module.PDFiumExt_GetFileWriterData(writer, buffer, size);
      return heapOf(module).slice(buffer, buffer + size) as Uint8Array<ArrayBuffer>;
    } finally {
      module.pdfium.wasmExports.free(buffer);
    }
  } finally {
    module.PDFiumExt_CloseFileWriter(writer);
  }
}

async function strip(module: WrappedPdfiumModule, page: number, area: Strip, ink: "mono" | "gray" | "color", jpeg: boolean): Promise<Uint8Array> {
  if (ink !== "color" || !jpeg) return printed(module, page, area, (pixels) => pack(pixels, area.columns, area.rows, ink, area.offsetY));
  const picture = printed(module, page, area, (pixels) => {
    const opaque = new Uint8ClampedArray(pixels);
    for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
    return new ImageData(opaque, area.columns, area.rows);
  });
  const canvas = new OffscreenCanvas(area.columns, area.rows);
  canvas.getContext("2d")!.putImageData(picture, 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY })).arrayBuffer());
}

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

function pageToTopLeft(module: WrappedPdfiumModule, page: number): Matrix {
  const width = module.FPDF_GetPageWidthF(page);
  const height = module.FPDF_GetPageHeightF(page);
  const runtime = module.pdfium;
  const out = runtime.wasmExports.malloc(8);
  try {
    const at = (x: number, y: number): [number, number] => {
      module.FPDF_PageToDevice(page, 0, 0, Math.round(width * DEVICE_SCALE), Math.round(height * DEVICE_SCALE), 0, x, y, out, out + 4);
      return [runtime.getValue(out, "i32") / DEVICE_SCALE, runtime.getValue(out + 4, "i32") / DEVICE_SCALE];
    };
    const [ex, fy] = at(0, 0);
    const [ax, by] = at(1000, 0);
    const [cx, dy] = at(0, 1000);
    return [(ax - ex) / 1000, (by - fy) / 1000, (cx - ex) / 1000, (dy - fy) / 1000, ex, fy];
  } finally {
    runtime.wasmExports.free(out);
  }
}

async function segments(module: WrappedPdfiumModule, pageNumber: number) {
  const page = pageHandle(module, pageNumber);
  const runtime = module.pdfium;
  const matrixPtr = runtime.wasmExports.malloc(24);
  const pointPtr = runtime.wasmExports.malloc(8);
  let out = new Float64Array(1 << 16);
  let count = 0;
  let calls = 0;
  const push = (x1: number, y1: number, x2: number, y2: number) => {
    if (count >= MAX_SEGMENTS || (x1 === x2 && y1 === y2)) return;
    if ((count + 1) * 4 > out.length) {
      const grown = new Float64Array(out.length * 2);
      grown.set(out);
      out = grown;
    }
    out.set([x1, y1, x2, y2], count * 4);
    count++;
  };
  const matrixOf = (object: number): Matrix => {
    if (!module.FPDFPageObj_GetMatrix(object, matrixPtr)) return [1, 0, 0, 1, 0, 0];
    return [0, 1, 2, 3, 4, 5].map((i) => runtime.getValue(matrixPtr + i * 4, "float")) as Matrix;
  };
  const pointOf = (segment: number, m: Matrix): [number, number] => {
    module.FPDFPathSegment_GetPoint(segment, pointPtr, pointPtr + 4);
    const x = runtime.getValue(pointPtr, "float");
    const y = runtime.getValue(pointPtr + 4, "float");
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  };
  const walkPath = (object: number, m: Matrix) => {
    const total = module.FPDFPath_CountSegments(object);
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < total; i++) {
      const segment = module.FPDFPath_GetPathSegment(object, i);
      const type = module.FPDFPathSegment_GetType(segment);
      if (type === SEGMENT_MOVETO) {
        [cx, cy] = pointOf(segment, m);
        sx = cx;
        sy = cy;
      } else if (type === SEGMENT_LINETO) {
        const [nx, ny] = pointOf(segment, m);
        push(cx, cy, nx, ny);
        cx = nx;
        cy = ny;
      } else if (type === SEGMENT_BEZIERTO && i + 2 < total) {
        const controls = [[cx, cy], pointOf(segment, m), pointOf(module.FPDFPath_GetPathSegment(object, i + 1), m)];
        const last = module.FPDFPath_GetPathSegment(object, i + 2);
        controls.push(pointOf(last, m));
        for (let step = 1; step <= CURVE_STEPS; step++) {
          const t = step / CURVE_STEPS;
          let level = controls;
          while (level.length > 1) {
            const next: number[][] = [];
            for (let j = 0; j + 1 < level.length; j++) next.push([level[j]![0]! + (level[j + 1]![0]! - level[j]![0]!) * t, level[j]![1]! + (level[j + 1]![1]! - level[j]![1]!) * t]);
            level = next;
          }
          push(cx, cy, level[0]![0]!, level[0]![1]!);
          cx = level[0]![0]!;
          cy = level[0]![1]!;
        }
        i += 2;
        if (module.FPDFPathSegment_GetClose(last)) {
          push(cx, cy, sx, sy);
          cx = sx;
          cy = sy;
        }
        continue;
      }
      if (module.FPDFPathSegment_GetClose(segment)) {
        push(cx, cy, sx, sy);
        cx = sx;
        cy = sy;
      }
    }
  };
  const walk = async (objects: number[], parent: Matrix) => {
    for (const object of objects) {
      if (count >= MAX_SEGMENTS) return;
      if (++calls % 2000 === 0) await yieldToMessages();
      const type = module.FPDFPageObj_GetType(object);
      if (type === OBJECT_PATH) {
        walkPath(object, multiply(parent, matrixOf(object)));
      } else if (type === OBJECT_FORM) {
        const children = Array.from({ length: module.FPDFFormObj_CountObjects(object) }, (_, i) => module.FPDFFormObj_GetObject(object, i));
        await walk(children, multiply(parent, matrixOf(object)));
      }
    }
  };
  try {
    const top = pageToTopLeft(module, page);
    await walk(Array.from({ length: module.FPDFPage_CountObjects(page) }, (_, i) => module.FPDFPage_GetObject(page, i)), top);
    return { data: out.slice(0, count * 4), count };
  } finally {
    runtime.wasmExports.free(matrixPtr);
    runtime.wasmExports.free(pointPtr);
  }
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (waiting.length && !asking) {
      let best = 0;
      for (let i = 1; i < waiting.length; i++) if (waiting[i]!.priority > waiting[best]!.priority) best = i;
      const job = waiting.splice(best, 1)[0]!;
      const generation = opened;
      try {
        if (cancelled.delete(job.id) || !doc) throw new Cancelled();
        const module = await pdfium();
        if (job.priority >= VIEW_PRIORITY) markViewed(job.page);
        const bitmap = await render(module, job, generation);
        release(module);
        if (generation !== opened) {
          bitmap.close();
          continue;
        }
        scope.postMessage({ type: "rendered", id: job.id, bitmap } satisfies ToRenderer, [bitmap]);
      } catch (error) {
        if (error instanceof Preempted) {
          waiting.push(job);
          continue;
        }
        scope.postMessage({ type: "failed", id: job.id, cancelled: error instanceof Cancelled } satisfies ToRenderer);
      }
    }
  } finally {
    busy = false;
  }
}

async function exclusive(id: number, work: (module: WrappedPdfiumModule) => Promise<unknown> | unknown) {
  asking++;
  while (busy) await yieldToMessages();
  asking--;
  busy = true;
  try {
    const module = await pdfium();
    if (!doc) throw new Error("No document");
    const value = await work(module);
    scope.postMessage({ type: "answer", id, value } satisfies ToRenderer, value instanceof Uint8Array ? [value.buffer] : []);
  } catch {
    scope.postMessage({ type: "answer", id, value: null } satisfies ToRenderer);
  } finally {
    busy = false;
    void pump();
  }
}

self.onmessage = async (event: MessageEvent) => {
  const message = event.data;
  if (message.type === "open") {
    opened++;
    try {
      const module = await pdfium();
      closeDocument(module);
      const bytes = new Uint8Array(message.data as ArrayBuffer);
      const buffer = module.pdfium.wasmExports.malloc(bytes.length);
      if (!buffer) throw new Error("Out of memory");
      heapOf(module).set(bytes, buffer);
      const handle = module.FPDF_LoadMemDocument(buffer, bytes.length, "");
      if (!handle) {
        module.pdfium.wasmExports.free(buffer);
        throw new Error("Unreadable PDF");
      }
      doc = { handle, buffer };
      scope.postMessage({ type: "opened", pages: readPages(module) } satisfies ToRenderer);
    } catch {
      scope.postMessage({ type: "openFailed" } satisfies ToRenderer);
    }
  } else if (message.type === "render") {
    waiting.push(message.job);
    void pump();
  } else if (message.type === "cancel") {
    const index = waiting.findIndex((job) => job.id === message.id);
    if (index >= 0) waiting.splice(index, 1);
    else if (busy) cancelled.add(message.id);
  } else if (message.type === "hide") {
    await pdfium();
    await exclusive(message.id, (module) => {
      hiddenObjects.set(message.page, new Set(message.objects as number[]));
      const handle = pages.get(message.page);
      if (handle) applyHidden(module, message.page, handle);
      return true;
    });
  } else if (message.type === "ink") {
    await exclusive(message.id, (module) => probe(module, message.page, message.color, message.dpi));
  } else if (message.type === "rebuild") {
    await exclusive(message.id, rebuild);
  } else if (message.type === "strip") {
    await exclusive(message.id, (module) => strip(module, message.page, message.strip, message.ink, message.jpeg));
  } else if (message.type === "links") {
    await exclusive(message.id, (module) => readLinks(module, message.page));
  } else if (message.type === "chars") {
    await exclusive(message.id, (module) => {
      const chars = readChars(module, message.page);
      release(module);
      return chars;
    });
  } else if (message.type === "segments") {
    await exclusive(message.id, (module) => segments(module, message.page));
  }
};

void pdfium();
