import { expect, test } from "vitest";
import { boundsOf } from "../engine/geometry";
import { handlesOf, moveHandle, placeBounds } from "./edit";
import { readingsOf } from "./measure";
import { createMarkup, defaultStyle } from "./types";

const area = createMarkup("area", 1, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }], defaultStyle("area"), "");

test("turning an area keeps its size and center", () => {
  expect(handlesOf(area).some((handle) => handle.id === "turn:")).toBe(true);
  const turned = moveHandle(area, "turn:", { x: 100, y: 10 }, false);
  const box = boundsOf(turned.points);
  expect([box.x, box.y, box.width, box.height].map((v) => Math.round(v))).toEqual([10, -10, 20, 40]);
  expect(readingsOf(turned, 1).at(-1)).toEqual(readingsOf(area, 1).at(-1));
});

test("typing a size or place in the layout moves the markup there", () => {
  expect(boundsOf(placeBounds(area, { x: 5, width: 80 }).points)).toEqual({ x: 5, y: 0, width: 80, height: 20 });
  expect(placeBounds({ ...area, locked: true }, { x: 5 }).points).toEqual(area.points);
});

test("the measurement box lists every number", () => {
  expect(readingsOf(area, 1)).toEqual([["Width", "40'-0\""], ["Height", "20'-0\""], ["Perimeter", "120'-0\""], ["Area", "800.00 sf"]]);
  expect(readingsOf(area, null)).toEqual([]);
});
