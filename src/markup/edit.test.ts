import { expect, test } from "vitest";
import { boundsOf } from "../engine/geometry";
import { handlesOf, moveHandle, placeBounds } from "./edit";
import { graphicsOf } from "./graphics";
import { measureText, quantityOf, readingsOf } from "./measure";
import { innermost } from "./paint";
import { createMarkup, defaultStyle } from "./types";

const FOOT = { feetPerPoint: 1, label: "" };

const area = createMarkup("area", 1, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }], defaultStyle("area"), "");

test("turning an area keeps its size and center", () => {
  expect(handlesOf(area).some((handle) => handle.id === "turn:")).toBe(true);
  const turned = moveHandle(area, "turn:", { x: 100, y: 10 }, false);
  const box = boundsOf(turned.points);
  expect([box.x, box.y, box.width, box.height].map((v) => Math.round(v))).toEqual([10, -10, 20, 40]);
  expect(readingsOf(turned, FOOT).at(-1)).toEqual(readingsOf(area, FOOT).at(-1));
});

test("typing a size or place in the layout moves the markup there", () => {
  expect(boundsOf(placeBounds(area, { x: 5, width: 80 }).points)).toEqual({ x: 5, y: 0, width: 80, height: 20 });
  expect(placeBounds({ ...area, locked: true }, { x: 5 }).points).toEqual(area.points);
});

test("the measurement box lists every number", () => {
  expect(readingsOf(area, FOOT)).toEqual([["Width", "40'-0\""], ["Height", "20'-0\""], ["Perimeter", "120'-0\""], ["Area", "800.00 sf"]]);
  expect(readingsOf(area, null)).toEqual([]);
});

test("a separate Y scale and a precision change what is measured", () => {
  const length = createMarkup("length", 1, [{ x: 0, y: 0 }, { x: 30, y: 40 }], defaultStyle("length"), "");
  const area = createMarkup("area", 1, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], defaultStyle("area"), "");
  const uneven = { feetPerPoint: 1, feetPerPointY: 2, label: "", precision: 2 };
  expect(quantityOf(length, uneven)!.value).toBeCloseTo(Math.hypot(30, 80));
  expect(quantityOf(area, uneven)!.value).toBeCloseTo(200);
  expect(measureText(length, uneven)).toBe("85'-5 1/2\"");
});

test("a takeoff is found from inside and the smallest one wins", () => {
  const box = (from: number, to: number) => createMarkup("area", 1, [{ x: from, y: from }, { x: to, y: from }, { x: to, y: to }, { x: from, y: to }], defaultStyle("area"), "");
  const [big, small] = [box(0, 100), box(20, 40)];
  expect(innermost([small, big], 1, { x: 30, y: 30 })).toBe(small);
  expect(innermost([small, big], 1, { x: 80, y: 80 })).toBe(big);
  expect(innermost([small, big], 2, { x: 80, y: 80 })).toBeNull();
  expect(innermost([small, big], 1, { x: 180, y: 80 })).toBeNull();
});

test("opacity fades the line and fill opacity fades the fill, and neither fades the measurement", () => {
  const style = { ...defaultStyle("area"), fill: "#00ff40", opacity: 0.5, fillOpacity: 0.3 };
  const area = createMarkup("area", 1, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], style, "");
  const { ops } = graphicsOf(area, { feetPerPoint: 1, label: "" });
  expect(ops).toEqual([expect.objectContaining({ op: "path", strokeAlpha: 0.5, fillAlpha: 0.3 }), expect.objectContaining({ op: "text", alpha: 1 })]);
});
