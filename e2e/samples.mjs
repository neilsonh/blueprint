import { mkdir, writeFile } from "node:fs/promises";
import { degrees, PDFDocument, PDFHexString, PDFName, rgb, StandardFonts } from "pdf-lib";

export async function drawingSet({ pages, lines, rotated = [], streams = true }) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([3024, 2160]);
    if (rotated.includes(n)) page.setRotation(degrees(90));
    page.drawRectangle({ x: 40, y: 40, width: 2944, height: 2080, borderWidth: 4, borderColor: rgb(0, 0, 0) });
    for (let i = 0; i <= 12; i++) page.drawLine({ start: { x: 200 + i * 200, y: 200 }, end: { x: 200 + i * 200, y: 2000 }, thickness: 1, dashArray: [18, 6] });
    page.drawRectangle({ x: 400, y: 400, width: 1800, height: 1200, borderWidth: 6, borderColor: rgb(0, 0, 0) });
    for (let i = 0; i < lines; i++) {
      const [x, y] = [400 + random() * 1700, 400 + random() * 1100];
      const across = random() > 0.5;
      page.drawLine({ start: { x, y }, end: { x: across ? x + 90 : x, y: across ? y : y + 90 }, thickness: 0.7, color: rgb(0.2, 0.2, 0.2) });
    }
    for (let i = 0; i < 40; i++) page.drawText(`ROOM ${n}${String(i).padStart(2, "0")}`, { x: 440 + (i % 8) * 215, y: 460 + Math.floor(i / 8) * 220, size: 18, font });
    page.drawText(`SHEET A-${100 + n}  FLOOR PLAN`, { x: 2360, y: 100, size: 34, font });
  }
  const ids = pdf.getPages().map((page) => page.ref);
  const titles = ids.map((_, i) => `A-${101 + i} - FLOOR PLAN`);
  pdf.catalog.set(PDFName.of("PageLabels"), pdf.context.obj({ Nums: titles.flatMap((title, i) => [i, { P: PDFHexString.fromText(title) }]) }));
  const outline = pdf.context.nextRef();
  const marks = ids.map(() => pdf.context.nextRef());
  marks.forEach((ref, i) => pdf.context.assign(ref, pdf.context.obj({ Title: PDFHexString.fromText(titles[i]), Parent: outline, Dest: [ids[i], "Fit"], ...(marks[i - 1] && { Prev: marks[i - 1] }), ...(marks[i + 1] && { Next: marks[i + 1] }) })));
  pdf.context.assign(outline, pdf.context.obj({ Type: "Outlines", First: marks[0], Last: marks.at(-1), Count: marks.length }));
  pdf.catalog.set(PDFName.of("Outlines"), outline);
  return pdf.save({ useObjectStreams: streams });
}

export async function writeSamples(folder) {
  await mkdir(folder, { recursive: true });
  const [small, plain, heavy] = await Promise.all([
    drawingSet({ pages: 6, lines: 400, rotated: [3] }),
    drawingSet({ pages: 3, lines: 100, streams: false }),
    drawingSet({ pages: 60, lines: 12000 }),
  ]);
  await Promise.all([writeFile(`${folder}/small.pdf`, small), writeFile(`${folder}/plain.pdf`, plain), writeFile(`${folder}/heavy.pdf`, heavy)]);
}
