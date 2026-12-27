import { backend, chooseFolder, choosePdf, chooseTarget, type HeaderDrawing } from "../bridge";
import { headerPages, placeHeader, type Header } from "../engine/headers";
import { parsePages } from "../engine/pages";
import { PrintSource, type PageSize } from "../engine/renderer";
import { calibrated } from "../engine/scale";
import { tiff } from "../engine/tiff";
import { faceOf, textWidth } from "../markup/graphics";
import { rememberSnapshot } from "../markup/pictures";
import { createMarkup, defaultStyle } from "../markup/types";
import { addMarkups, changePages, editsOf, finishEditing, reload } from "./documents";
import { STAMP_ITEMS } from "./commands";
import { inLine } from "./recovery";
import { activeDoc, fail, get, set, type Doc } from "./store";
import { stampBox } from "./tools";

export type PictureKind = "png" | "jpg" | "tiff";
const TYPES = { png: "image/png", jpg: "image/jpeg" };
const EXPORT_DPI = 150;
const LARGEST_SIDE = 12_000;
const SNAPSHOT_SIDE = 4096;
const SNAPSHOT_DPI = 200;

export async function drawnAs<T>(doc: Doc, use: (source: PrintSource, pages: PageSize[]) => Promise<T>): Promise<T> {
  const source = new PrintSource();
  try {
    return await use(source, await source.open(await backend.printable(doc.id, editsOf(doc), true)));
  } finally {
    source.stop();
  }
}

export const ready = () => {
  finishEditing();
  const doc = activeDoc(get());
  if (doc && !doc.info) set({ notice: "Still reading this PDF. Try again in a moment." });
  return doc?.info ? doc : null;
};

const canvasOf = (bitmap: ImageBitmap) => {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { canvas, ctx };
};

export async function copySnapshot(page: number) {
  const doc = ready();
  if (!doc) return;
  set({ busy: "Copying…", notice: null });
  const size = doc.pages[page - 1]!;
  const longest = Math.max(size.width, size.height);
  const picture = drawnAs(doc, async (source, pages) => {
    const bitmap = await source.picture(page, pages[page - 1]!, Math.min(SNAPSHOT_SIDE, (longest / 72) * SNAPSHOT_DPI)).promise;
    rememberSnapshot(bitmap.width, bitmap.height, size);
    return canvasOf(bitmap).canvas.convertToBlob({ type: "image/png" });
  });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
    set({ busy: null });
  } catch (error) {
    fail(error);
  }
}

export async function exportPages(pages: number[], kind: PictureKind) {
  const doc = ready();
  if (!doc) return;
  const base = doc.name.replace(/\.pdf$/i, "");
  const named = (page: number) => `${base} Page ${String(page).padStart(3, "0")}.${kind}`;
  const only = pages.length === 1 ? await chooseTarget(doc.path.slice(0, -doc.name.length) + named(pages[0]!), kind) : null;
  const folder = pages.length > 1 ? await chooseFolder() : null;
  if (!only && !folder) return;
  try {
    await drawnAs(doc, async (source, sizes) => {
      for (const [i, page] of pages.entries()) {
        set({ busy: `Exporting ${i + 1} of ${pages.length}…`, notice: null });
        const size = sizes[page - 1]!;
        const side = Math.min(LARGEST_SIDE, (Math.max(size.width, size.height) / 72) * EXPORT_DPI);
        const { canvas, ctx } = canvasOf(await source.picture(page, size, side).promise);
        const dpi = Math.round((canvas.width / size.width) * 72);
        const bytes = kind === "tiff" ? await tiff(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, dpi) : new Uint8Array(await (await canvas.convertToBlob({ type: TYPES[kind], quality: 0.92 })).arrayBuffer());
        await backend.writeFile(only ?? `${folder}/${named(page)}`, bytes, !only);
      }
    });
    set({ busy: null, notice: pages.length === 1 ? "Exported 1 page." : `Exported ${pages.length} pages.` });
  } catch (error) {
    fail(error);
  }
}

export async function emailPages(pages: number[] | null) {
  const doc = ready();
  if (doc) await backend.email(doc.id, editsOf(doc), pages).catch(fail);
}

export async function repairPdf() {
  finishEditing();
  const doc = activeDoc(get());
  if (!doc) return;
  set({ busy: "Repairing…", notice: null });
  try {
    await inLine(doc.id, async () => {
      const source = new PrintSource();
      try {
        await source.open(await (doc.info ? backend.printable(doc.id, editsOf(doc), true) : backend.bytes(doc.id)));
        await backend.repair(doc.id, await source.rebuilt(), doc.pages.length);
      } finally {
        source.stop();
      }
      await reload(doc);
    });
    if (!get().notice) set({ notice: "Repaired. Save to keep it." });
  } catch (error) {
    fail(error);
  }
}

export async function resizePages(pages: number[], width: number, height: number, fit: boolean) {
  const doc = ready();
  if (!doc) return;
  const scales = { ...doc.present.scales };
  for (const page of pages) {
    const [scale, size] = [scales[page], doc.pages[page - 1]!];
    const grown = fit ? Math.min(width / size.width, height / size.height) : 1;
    if (scale && Math.abs(grown - 1) > 1e-6) scales[page] = calibrated(grown, scale.feetPerPoint);
  }
  await changePages({ kind: "resize", pages, width, height, fit }, { scales });
}

export async function startReplace(pages?: number[]) {
  if (!ready()) return;
  const path = await choosePdf();
  if (!path) return;
  try {
    set({ dialog: { kind: "replace", pages, path, total: await backend.pageCount(path) } });
  } catch (error) {
    fail(error);
  }
}

export type Anchor = { across: 0 | 0.5 | 1; down: 0 | 0.5 | 1; x: number; y: number };

export function applyStamp(pages: number[], text: string, anchor: Anchor, scale: number, opacity: number, locked: boolean) {
  const doc = ready();
  if (!doc) return;
  const item = STAMP_ITEMS.find((one) => one.text === text)!;
  const plain = item.style ?? defaultStyle("stamp");
  const style = { ...plain, fontSize: plain.fontSize * scale, lineWidth: plain.lineWidth * scale, opacity };
  const made = pages.map((page) => {
    const size = doc.pages[page - 1]!;
    const [a, b] = stampBox({ text, style }, { x: 0, y: 0 }) as [{ x: number; y: number }, { x: number; y: number }];
    const [width, height] = [b.x - a.x, b.y - a.y];
    const left = (size.width - width) * anchor.across + anchor.x * 72 * (anchor.across === 1 ? -1 : 1);
    const top = (size.height - height) * anchor.down + anchor.y * 72 * (anchor.down === 1 ? -1 : 1);
    return { ...createMarkup("stamp", page, [{ x: left, y: top }, { x: left + width, y: top + height }], style, get().settings.author), text, subject: "Stamp", locked };
  });
  addMarkups(made);
}

export const headersOf = (doc: Doc): Header[] =>
  (doc.info?.headers ?? []).flatMap((data) => {
    try {
      return [JSON.parse(data) as Header];
    } catch {
      return [];
    }
  });

export async function writeHeaders(headers: Header[]) {
  const doc = ready();
  if (!doc) return;
  const now = new Date();
  const drawn: HeaderDrawing[] = headers.map((header) => {
    const face = faceOf(header);
    return {
      data: JSON.stringify(header),
      drawings: headerPages(header, doc.pages, parsePages(header.range, doc.pages.length)).map((page, nth) => ({
        page,
        ops: placeHeader(header, doc.pages[page - 1]!, { page, total: doc.pages.length, label: doc.pages[page - 1]!.label, file: doc.name, now, nth }, (text) => textWidth(text, face, header.size)).map((at) => ({ op: "text" as const, ...at, angle: 0, size: header.size, font: face, color: header.color, alpha: 1 })),
      })),
    };
  });
  await changePages({ kind: "headers", headers: drawn });
}
