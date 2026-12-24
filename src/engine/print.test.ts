import { expect, test } from "vitest";
import { inkOf, pack, place, stripsOf, type PrintArea } from "./print";

const letter: PrintArea = { dpiX: 600, dpiY: 600, paperWidth: 5100, paperHeight: 6600, left: 100, top: 100, width: 4900, height: 6400 };
const arch: PrintArea = { dpiX: 1200, dpiY: 600, paperWidth: 43200, paperHeight: 14400, left: 0, top: 0, width: 43200, height: 14400 };
const paint = (...pixels: [number, number, number][]) => new Uint8Array(pixels.flatMap((p) => [...p, 255]));

test("a page is centered on the paper and shrunk to what the printer can reach", () => {
  expect(place({ width: 612, height: 792 }, letter, "actual")).toEqual({ x: -100, y: -100, width: 5100, height: 6600, scale: 1 });
  const fitted = place({ width: 1224, height: 1584 }, letter, "fit");
  expect(fitted.scale).toBeCloseTo(0.4804, 3);
  expect([fitted.x, fitted.width]).toEqual([0, 4900]);
  expect(place({ width: 612, height: 792 }, letter, 0.5)).toMatchObject({ x: 1175, width: 2550, height: 3300 });
});

test("strips cover exactly what lands on the paper, with no gaps", () => {
  const strips = stripsOf(place({ width: 612, height: 792 }, letter, "actual"), letter, "mono");
  expect(strips[0]).toMatchObject({ offsetX: 100, offsetY: 100, columns: 4900, x: 0, y: 0 });
  strips.slice(1).forEach((strip, i) => {
    expect(strip.y).toBe(strips[i]!.y + strips[i]!.height);
    expect(strip.offsetY).toBe(strips[i]!.offsetY + strips[i]!.rows);
  });
  expect(strips.at(-1)!.y + strips.at(-1)!.height).toBe(6400);
});

test("large color sheets are drawn coarser and stretched by whole steps", () => {
  const at = place({ width: 2592, height: 1728 }, arch, "actual");
  expect(stripsOf(at, arch, "mono")[0]).toMatchObject({ columns: 21600, fullHeight: 14400, width: 43200 });
  expect(stripsOf(at, arch, "color")[0]).toMatchObject({ columns: 10800, fullHeight: 7200, width: 43200, height: 2048 });
});

test("ink follows what is on the page", () => {
  const text = paint([0, 0, 0], [255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 255, 255], [120, 120, 120]);
  expect(inkOf(text, true, 600)).toBe("mono");
  expect(inkOf(text, true, 300)).toBe("gray");
  expect(inkOf(paint([120, 120, 120], [255, 255, 255]), true, 600)).toBe("gray");
  expect(inkOf(paint([255, 0, 0], [255, 255, 255]), true, 600)).toBe("color");
  expect(inkOf(paint([255, 0, 0], [255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 255, 255]), false, 600)).toBe("mono");
});

test("rows are packed bottom up and padded, and dots line up between strips", () => {
  const two = paint([0, 0, 0], [255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 255, 255], [10, 20, 30]);
  expect([...pack(two, 3, 2, "mono", 0)]).toEqual([0b11000000, 0, 0, 0, 0b01100000, 0, 0, 0]);
  expect([...pack(two, 3, 2, "gray", 0)].slice(0, 2)).toEqual([255, 255]);
  expect([...pack(two, 3, 2, "color", 0)].slice(6, 12)).toEqual([30, 20, 10, 0, 0, 0]);
  const shade = new Uint8Array(8 * 16 * 4).fill(128);
  const whole = pack(shade, 8, 16, "mono", 0);
  expect([...pack(shade.slice(0, 8 * 5 * 4), 8, 5, "mono", 3)]).toEqual([...whole.slice((16 - 8) * 4, (16 - 3) * 4)]);
});
