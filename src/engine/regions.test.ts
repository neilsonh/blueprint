import { expect, test } from "vitest";
import { tilesOf, withoutKnown, wordsIn } from "./ocr";
import { fillPattern, placeRegion, textInside } from "./regions";

const written = (...lines: [string, number, number][]) => {
  const text = lines.map(([line]) => line).join("\n");
  const boxes: number[] = [];
  lines.forEach(([line, x, y], n) => {
    for (let i = 0; i < line.length; i++) boxes.push(x + i * 10, y, 10, 12);
    if (n < lines.length - 1) boxes.push(0, 0, 0, 0);
  });
  return { text, boxes: new Float32Array(boxes) };
};

test("text in a box reads top to bottom and leaves out what is outside", () => {
  const chars = written(["PLAN", 100, 40], ["A-101", 100, 80], ["FLOOR", 40, 41], ["NOTES", 400, 40]);
  expect(textInside(chars, { x: 30, y: 30, width: 200, height: 80 })).toBe("FLOOR PLAN A-101");
  expect(textInside(chars, { x: 300, y: 300, width: 10, height: 10 })).toBe("");
});

test("a box stays by its nearest corner on a different sheet size", () => {
  const page = { width: 1000, height: 800 };
  expect(placeRegion({ rect: { x: 900, y: 700, width: 80, height: 50 }, page }, { width: 600, height: 400 })).toEqual({ x: 500, y: 300, width: 80, height: 50 });
  expect(placeRegion({ rect: { x: 10, y: 20, width: 80, height: 50 }, page }, { width: 600, height: 400 })).toEqual({ x: 10, y: 20, width: 80, height: 50 });
});

test("box text fills the pattern", () => {
  expect(fillPattern("[Region1] - [Region2]", ["A-101", "PLAN"])).toBe("A-101 - PLAN");
  expect(fillPattern("Sheet [Region1]", [""])).toBe("");
});

test("words on a tile edge are found once", () => {
  const tiles = tilesOf(6000, 3000);
  const line = (x0: number, x1: number) => [{ paragraphs: [{ lines: [{ words: [{ text: "ROOM", confidence: 90, bbox: { x0, x1, y0: 10, y1: 40 } }] }] }] }] as never;
  const found = tiles.flatMap((tile) => wordsIn(line(2950 - tile.x, 3080 - tile.x), tile, 2, 50));
  expect(tiles).toHaveLength(2);
  expect(found).toEqual([{ text: "ROOM", rect: { x: 1475, y: 5, width: 65, height: 15 } }]);
  expect(withoutKnown(found, written(["R", 1490, 5]))).toEqual([]);
  expect(withoutKnown(found, written(["R", 90, 5]))).toEqual(found);
});
