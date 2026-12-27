import { backend, chooseTarget, type ComposedPage } from "../bridge";
import { boundsOf } from "../engine/geometry";
import { graphicsOf, textWidth, wrapText } from "../markup/graphics";
import { formatQuantity, quantityOf } from "../markup/measure";
import { encoded } from "../markup/pictures";
import type { Markup } from "../markup/types";
import { drawnAs, ready } from "./pageTools";
import { fail, scaleOf, set, type Doc } from "./store";

const SHEET = { width: 792, height: 612 };
const MARGIN = 36;
const PAD = 4;
const SIZE = 8;
const LINE = 10;
const THUMB = { width: 92, height: 62 };
const THUMB_PIXELS = 3;
const PAGE_SIDE = 4096;
const FACE = "Helvetica";
const BOLD = "Helvetica-Bold";
const COLUMNS: [string, number][] = [["", 100], ["Subject", 92], ["Page Label", 102], ["Author", 72], ["Date", 82], ["Status", 56], ["Measurement", 76], ["Comments", 140]];

type Row = { cells: string[]; picture: { name: string; width: number; height: number } | null };

const inOrder = (doc: Doc, pages: number[] | null) => doc.present.markups.filter((m) => m.kind !== "link" && (!pages || pages.includes(m.page))).sort((a, b) => a.page - b.page);

function cellsOf(doc: Doc, m: Markup): string[] {
  const quantity = quantityOf(m, scaleOf(doc, m.page)?.feetPerPoint ?? null);
  return ["", m.subject, doc.pages[m.page - 1]?.label ?? "", m.author, m.modified ? new Date(m.modified).toLocaleString() : "", m.status, quantity ? formatQuantity(quantity) : "", [m.text, m.comment].filter(Boolean).join("\n")];
}

export function layOut(title: string, rows: Row[]): ComposedPage[] {
  const sheets: ComposedPage[] = [];
  let [ops, y]: [ComposedPage["ops"], number] = [[], 0];
  const write = (text: string, x: number, top: number, size: number, font: string) => ops.push({ op: "text", x, y: top + size, angle: 0, size, font, color: "#000000", text, alpha: 1 });
  const rule = (top: number) => ops.push({ op: "path", d: [["M", [MARGIN, top]], ["L", [SHEET.width - MARGIN, top]]], stroke: "#a0a0a0", width: 0.5, dash: [], strokeAlpha: 1, fillAlpha: 1, multiply: false });
  const across = (draw: (i: number, x: number, width: number) => void) => COLUMNS.reduce((x, [, width], i) => (draw(i, x, width), x + width), MARGIN);
  const begin = () => {
    ops = [];
    sheets.push({ ...SHEET, ops });
    y = MARGIN;
    if (sheets.length === 1) {
      write(title, MARGIN, y, 14, BOLD);
      y += 26;
    }
    across((i, x) => COLUMNS[i]![0] && write(COLUMNS[i]![0], x + PAD, y, SIZE, BOLD));
    y += LINE + PAD;
    rule(y);
  };
  begin();
  for (const { cells, picture } of rows) {
    const wrapped = cells.map((cell, i) => (cell ? wrapText(cell, FACE, SIZE, COLUMNS[i]![1] - PAD * 2) : []));
    let from = 0;
    const longest = Math.max(...wrapped.map((lines) => lines.length));
    do {
      const needed = Math.max((longest - from) * LINE, from === 0 && picture ? picture.height : 0) + PAD * 2;
      const bottom = SHEET.height - MARGIN - LINE * 2;
      if (y + needed > bottom && y > MARGIN + 60) begin();
      const fits = Math.min(longest - from, Math.floor((bottom - y - PAD * 2) / LINE));
      across((i, x) => {
        if (i === 0 && from === 0 && picture) ops.push({ op: "image", picture: "", named: picture.name, x: x + PAD, y: y + PAD, width: picture.width, height: picture.height, turns: 0, alpha: 1 });
        wrapped[i]!.slice(from, from + fits).forEach((line, n) => write(line, x + PAD, y + PAD + n * LINE, SIZE, FACE));
      });
      y += Math.max(fits * LINE, from === 0 && picture ? picture.height : 0) + PAD * 2;
      rule(y);
      from += Math.max(1, fits);
    } while (from < longest);
  }
  sheets.forEach((sheet, i) => {
    ops = sheet.ops;
    const text = `${i + 1} of ${sheets.length}`;
    write(text, SHEET.width - MARGIN - textWidth(text, FACE, SIZE), SHEET.height - MARGIN - SIZE, SIZE, FACE);
  });
  return sheets;
}

export async function summaryPdf(pages: number[] | null) {
  const doc = ready();
  if (!doc) return;
  const base = doc.name.replace(/\.pdf$/i, "");
  const path = await chooseTarget(`${doc.path.replace(/\.pdf$/i, "")} Markup Summary.pdf`, "pdf");
  if (!path) return;
  const markups = inOrder(doc, pages);
  const pictures: Record<string, string> = {};
  const rows: Row[] = [];
  try {
    set({ busy: "Making the summary…", notice: null });
    await drawnAs(doc, async (source, sizes) => {
      let shown = null as { page: number; bitmap: ImageBitmap; scale: number } | null;
      for (const [i, m] of markups.entries()) {
        const size = sizes[m.page - 1]!;
        if (shown?.page !== m.page) {
          set({ busy: `Making the summary… ${i + 1} of ${markups.length}` });
          shown?.bitmap.close();
          const side = Math.min(PAGE_SIDE, Math.max(size.width, size.height) * 2);
          shown = { page: m.page, bitmap: await source.picture(m.page, size, side).promise, scale: side / Math.max(size.width, size.height) };
        }
        const drawn = graphicsOf(m, scaleOf(doc, m.page)?.feetPerPoint ?? null).bounds;
        const box = drawn.width || drawn.height ? drawn : boundsOf(m.points);
        const tall = Math.max(box.height * 1.3, (box.width * 1.3 * THUMB.height) / THUMB.width, 40);
        const wide = (tall * THUMB.width) / THUMB.height;
        const canvas = new OffscreenCanvas(THUMB.width * THUMB_PIXELS, THUMB.height * THUMB_PIXELS);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingQuality = "high";
        const zoom = canvas.width / wide;
        ctx.setTransform(zoom / shown.scale, 0, 0, zoom / shown.scale, -(box.x + box.width / 2 - wide / 2) * zoom, -(box.y + box.height / 2 - tall / 2) * zoom);
        ctx.drawImage(shown.bitmap, 0, 0);
        const name = `P${i}`;
        pictures[name] = await encoded(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 }));
        rows.push({ cells: cellsOf(doc, m), picture: { name, ...THUMB } });
      }
      shown?.bitmap.close();
    });
    await backend.compose(path, layOut(`${base} Markup Summary`, rows), pictures);
    set({ busy: null, notice: "Markup Summary saved." });
  } catch (error) {
    fail(error);
  }
}
