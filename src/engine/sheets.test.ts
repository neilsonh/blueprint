import { describe, expect, it } from "vitest";
import { fillHeader, headerPages, placeHeader, type Header } from "./headers";
import { numberOf, numberPages } from "./numbering";
import { tiff } from "./tiff";

const facts = { page: 3, total: 9, label: "A-103", file: "Plans.pdf", now: new Date(2026, 0, 5, 14, 7), nth: 2 };

describe("page numbering", () => {
  it("writes every style", () => {
    expect([numberOf("roman", 1994), numberOf("ROMAN", 4), numberOf("alpha", 28), numberOf("ALPHA", 26), numberOf("none", 5)]).toEqual(["mcmxciv", "IV", "bb", "Z", ""]);
    expect([...numberPages([2, 5], "decimal", "A-", 101)]).toEqual([[2, "A-101"], [5, "A-102"]]);
    expect([...numberPages([4], "none", "", 1)]).toEqual([[4, "4"]]);
  });
});

describe("headers and footers", () => {
  it("fills in what it knows and leaves other text alone", () => {
    expect(fillHeader("[Page] of [Pages] [Label] [File] [Date] [Bates 000098] [Other]", facts)).toBe("3 of 9 A-103 Plans.pdf 1/5/2026 000100 [Other]");
  });
  it("picks pages", () => {
    const sizes = [{ width: 2, height: 1 }, { width: 1, height: 2 }, { width: 2, height: 1 }];
    const pick = (pages: Header["pages"]) => headerPages({ pages }, sizes, [2]);
    expect([pick("all"), pick("even"), pick("odd"), pick("portrait"), pick("landscape"), pick("custom")]).toEqual([[1, 2, 3], [2], [1, 3], [2], [1, 3], [2]]);
  });
  it("keeps text inside the margins", () => {
    const text = { topLeft: "a", topCenter: "", topRight: "bb", bottomLeft: "", bottomCenter: "cc", bottomRight: "" };
    const header: Header = { name: "", text, font: "Helvetica", size: 10, color: "#000000", bold: false, italic: false, margins: { top: 1, bottom: 0.5, left: 0.5, right: 0.25 }, pages: "all", range: "" };
    const placed = placeHeader(header, { width: 600, height: 400 }, facts, (t) => t.length * 10);
    expect(placed.map(({ x, y }) => [x, Math.round(y * 10) / 10])).toEqual([[36, 81.3], [562, 81.3], [290, 361.8]]);
  });
});

describe("tiff", () => {
  it("writes a readable header", async () => {
    const bytes = await tiff(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]), 2, 1, 150);
    const view = new DataView(bytes.buffer);
    expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0x4949, 42]);
    const at = view.getUint32(4, true);
    expect([view.getUint16(at, true), view.getUint32(at + 10, true), view.getUint32(at + 22, true)]).toEqual([12, 2, 1]);
  });
});
