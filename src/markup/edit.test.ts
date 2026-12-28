import { expect, test } from "vitest";
import { boundsOf, middleOf, polygonArea, spin } from "../engine/geometry";
import { areaCenter } from "./cutouts";
import { handlesOf, moveHandle, placeBounds, turnBy } from "./edit";
import { graphicsOf } from "./graphics";
import { measureText, quantityOf, readingsOf } from "./measure";
import { innermost } from "./paint";
import { createMarkup, defaultStyle, HATCHES, type Caption } from "./types";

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

test("a rotated box keeps its far corner when resized", () => {
  const box = { ...createMarkup("rectangle", 1, [{ x: 0, y: 0 }, { x: 40, y: 20 }], defaultStyle("rectangle"), ""), turned: 30 };
  const far = (markup: typeof box) => spin(markup.points[0]!, middleOf(boundsOf(markup.points)), markup.turned);
  const grown = moveHandle(box, "0:se", { x: 60, y: 60 }, false) as typeof box;
  expect(boundsOf(grown.points).width).toBeGreaterThan(40);
  expect(far(grown).x).toBeCloseTo(far(box).x);
  expect(far(grown).y).toBeCloseTo(far(box).y);
  expect(moveHandle(box, "turn:", { x: 200, y: 10 }, false).turned).toBeCloseTo(90);
});

test("typing a rotation and undoing it brings an area back", () => {
  const back = turnBy(turnBy(area, 90), -90);
  expect(back.turned).toBe(0);
  const text = (markup: typeof area) => graphicsOf(markup, FOOT).ops.flatMap((op) => (op.op === "text" ? [op.angle] : []));
  expect(text(turnBy(area, 90))).toEqual([Math.PI / 2]);
  expect(placeBounds(turnBy(area, 30), { width: 80 })).toMatchObject({ turned: 30 });
  expect(polygonArea(placeBounds(turnBy(area, 30), { width: 80 }).points)).toBeCloseTo(1600);
  back.points.forEach((p, i) => {
    expect(p.x).toBeCloseTo(area.points[i]!.x);
    expect(p.y).toBeCloseTo(area.points[i]!.y);
  });
});

test("the caption turns on its own and lists what is picked", () => {
  const turned = moveHandle(area, "caption:", { x: 200, y: 10 }, false);
  expect(turned.points).toEqual(area.points);
  const picked = { ...turned, label: "Slab", style: { ...area.style, captions: ["Label", "Perimeter", "Area"] as Caption[] } };
  const words = graphicsOf(picked, FOOT).ops.flatMap((op) => (op.op === "text" ? [[op.text, op.angle]] : []));
  expect(words).toEqual([["Slab", Math.PI / 2], ["800.00 sf", Math.PI / 2], ["120'-0\"", Math.PI / 2]]);
});

test("the centroid is the balance point, without the cutouts", () => {
  const bent = { ...area, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 40 }, { x: 0, y: 40 }] };
  expect(areaCenter(bent).x).toBeCloseTo((400 * 20 + 300 * 5) / 700);
  const cut = { ...area, cutouts: [{ round: false, points: [{ x: 20, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 20, y: 20 }] }] };
  expect(areaCenter(cut)).toEqual({ x: 10, y: 10 });
});

test("a hatch stays inside its shape and leaves the bounds alone", () => {
  for (const hatch of HATCHES) {
    const { ops, bounds } = graphicsOf({ ...area, style: { ...area.style, hatch } }, FOOT);
    expect(ops.some((op) => op.op === "path" && op.clip && op.d.length > 0)).toBe(true);
    expect(bounds).toEqual(graphicsOf(area, FOOT).bounds);
  }
});
