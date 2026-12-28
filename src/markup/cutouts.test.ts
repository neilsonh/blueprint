import { expect, test } from "vitest";
import { cutoutsFit, ellipseCutout } from "./cutouts";
import { moveBy, moveHandle } from "./edit";
import { quantityOf, readingsOf } from "./measure";
import { createMarkup, defaultStyle, type Cutout } from "./types";

const FOOT = { feetPerPoint: 1, label: "" };

const at = (...values: [number, number][]) => values.map(([x, y]) => ({ x, y }));
const box = (x: number, y: number, w: number, h: number): Cutout => ({ round: false, points: at([x, y], [x + w, y], [x + w, y + h], [x, y + h]) });
const room = (...cutouts: Cutout[]) => ({ ...createMarkup("area", 1, at([0, 0], [100, 0], [100, 50], [0, 50]), defaultStyle("area"), ""), cutouts });

test("cutouts come off the area and the volume", () => {
  const cut = room(box(10, 10, 20, 10), ellipseCutout({ x: 50, y: 10 }, { x: 70, y: 30 }));
  expect(quantityOf(cut, FOOT)!.value).toBeCloseTo(5000 - 200 - Math.PI * 100, 6);
  expect(quantityOf({ ...cut, kind: "volume", depth: 27 }, FOOT)!.value).toBeCloseTo(5000 - 200 - Math.PI * 100, 6);
  expect(readingsOf(cut, FOOT).map(([name]) => name)).toEqual(["Width", "Height", "Perimeter", "Cutouts", "Area"]);
});

test("cutouts have to sit inside and apart", () => {
  expect(cutoutsFit(room(box(10, 10, 20, 10)))).toBe(true);
  expect(cutoutsFit(room(box(0, 0, 20, 10)))).toBe(true);
  expect(cutoutsFit(room(box(0, 0, 100, 50)))).toBe(true);
  expect(cutoutsFit(room(box(10, 10, 20, 10), box(30, 10, 20, 10)))).toBe(true);
  expect(cutoutsFit(room(box(90, 10, 20, 10)))).toBe(false);
  expect(cutoutsFit(room(box(200, 10, 20, 10)))).toBe(false);
  expect(cutoutsFit(room(box(10, 10, 20, 10), box(20, 12, 20, 10)))).toBe(false);
  expect(cutoutsFit(room(box(10, 10, 20, 10), box(10, 10, 20, 10)))).toBe(false);
  expect(cutoutsFit(room(box(10, 10, 40, 30), box(20, 15, 5, 5)))).toBe(false);
});

test("a cutout can't bridge the notch of an L", () => {
  const shape = { ...room(), points: at([0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]) };
  expect(cutoutsFit({ ...shape, cutouts: [{ round: false, points: at([5, 90], [5, 5], [90, 5]) }] })).toBe(false);
  expect(cutoutsFit({ ...shape, cutouts: [box(5, 5, 10, 90)] })).toBe(true);
});

test("cutouts move and turn with their area", () => {
  const cut = room(box(10, 10, 20, 10), ellipseCutout({ x: 50, y: 10 }, { x: 80, y: 30 }));
  const before = quantityOf(cut, FOOT)!.value;
  expect(moveBy(cut, 5, 5).cutouts![0]!.points[0]).toEqual({ x: 15, y: 15 });
  const turned = moveHandle(cut, "turn:", { x: 300, y: 130 }, false);
  expect(quantityOf(turned, FOOT)!.value).toBeCloseTo(before, 6);
  expect(cutoutsFit(turned)).toBe(true);
  const wider = moveHandle(cut, "c:1.1", { x: 85, y: 40 }, false);
  expect(quantityOf(wider, FOOT)!.value).toBeCloseTo(5000 - 200 - Math.PI * 20 * 10, 6);
});
