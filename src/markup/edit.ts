import { boundsOf, constrainOrtho, rectOf, type PagePoint, type Rect } from "../engine/geometry";
import { moveCutout } from "./cutouts";
import { dimensionLine, textHeight } from "./graphics";
import { BOXES, TURNS, type Markup } from "./types";

export const mapPoints = (markup: Markup, move: (p: PagePoint) => PagePoint): Markup => ({ ...markup, points: markup.points.map(move), ...(markup.cutouts ? { cutouts: markup.cutouts.map((cutout) => ({ ...cutout, points: cutout.points.map(move) })) } : {}) });

export type Handle = { id: string; at: PagePoint; cursor: string; out?: PagePoint };

const OUTSET = 9;
const TURN_REACH = 26;
const TURN_STEP = Math.PI / 12;

const SIDES: [string, number, number, string][] = [
  ["nw", 0, 0, "nwse-resize"], ["n", 0.5, 0, "ns-resize"], ["ne", 1, 0, "nesw-resize"], ["e", 1, 0.5, "ew-resize"],
  ["se", 1, 1, "nwse-resize"], ["s", 0.5, 1, "ns-resize"], ["sw", 0, 1, "nesw-resize"], ["w", 0, 0.5, "ew-resize"],
];

const boxHandles = (prefix: string, box: Rect): Handle[] => SIDES.map(([side, fx, fy, cursor]) => ({ id: `${prefix}:${side}`, at: { x: box.x + box.width * fx, y: box.y + box.height * fy }, cursor }));
const around = (points: PagePoint[]): Handle[] => {
  const box = boundsOf(points);
  const corners = boxHandles("all", box).filter((handle) => handle.id.length === 6);
  const placed = corners.map((handle) => ({ ...handle, out: { x: handle.at.x > box.x ? OUTSET : -OUTSET, y: handle.at.y > box.y ? OUTSET : -OUTSET } }));
  return [...placed, { id: "turn:", at: { x: box.x + box.width / 2, y: box.y }, out: { x: 0, y: -TURN_REACH }, cursor: "grab" }];
};
const pointHandle = (at: PagePoint, i: number): Handle => ({ id: `p:${i}`, at, cursor: "crosshair" });
const cutoutHandles = (markup: Markup): Handle[] => (markup.cutouts ?? []).flatMap((cutout, n) => cutout.points.map((at, i): Handle => ({ id: `c:${n}.${i}`, at, cursor: cutout.round && i === 0 ? "move" : "crosshair" })));

export function handlesOf(markup: Markup): Handle[] {
  const { kind, points } = markup;
  if (markup.locked || kind === "texthighlight") return [];
  if (BOXES.has(kind)) return boxHandles("0", rectOf(points[0]!, points[1]!));
  if (kind === "callout") return [pointHandle(points[0]!, 0), ...boxHandles("1", rectOf(points[1]!, points[2]!))];
  if (kind === "cloudplus") return [...boxHandles("0", rectOf(points[0]!, points[1]!)), ...boxHandles("2", rectOf(points[2]!, points[3]!))];
  if (TURNS.has(kind)) return [...around(points), ...(kind === "pen" || kind === "highlight" ? [] : points.map(pointHandle)), ...cutoutHandles(markup)];
  if (kind === "length" || kind === "dimension") {
    const dim = dimensionLine(points);
    return [pointHandle(points[0]!, 0), pointHandle(points[1]!, 1), { id: "offset", at: { x: (dim.from.x + dim.to.x) / 2, y: (dim.from.y + dim.to.y) / 2 }, cursor: "move" }];
  }
  return points.map(pointHandle);
}

function stretch(box: Rect, side: string, to: PagePoint, square: boolean): Rect {
  let [left, top, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height];
  if (side.includes("w")) left = to.x;
  if (side.includes("e")) right = to.x;
  if (side.includes("n")) top = to.y;
  if (side.includes("s")) bottom = to.y;
  if (square && side.length === 2 && box.width > 0 && box.height > 0) {
    const factor = Math.max(Math.abs(right - left) / box.width, Math.abs(bottom - top) / box.height);
    if (side.includes("w")) left = right - box.width * factor;
    else right = left + box.width * factor;
    if (side.includes("n")) top = bottom - box.height * factor;
    else bottom = top + box.height * factor;
  }
  return rectOf({ x: left, y: top }, { x: right, y: bottom });
}

const opposite = (box: Rect): [PagePoint, PagePoint] => [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }];

export function moveHandle(markup: Markup, handle: string, to: PagePoint, shift: boolean): Markup {
  const [prefix, rest] = handle.split(":") as [string, string];
  const points = [...markup.points];
  if (prefix === "offset") return { ...markup, points: [points[0]!, points[1]!, to] };
  if (prefix === "turn") {
    const box = boundsOf(points);
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const raw = Math.atan2(to.y - middle.y, to.x - middle.x) + Math.PI / 2;
    const angle = shift ? (Math.round(raw / TURN_STEP) * TURN_STEP) : raw;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return mapPoints(markup, (p) => ({ x: middle.x + (p.x - middle.x) * cos - (p.y - middle.y) * sin, y: middle.y + (p.x - middle.x) * sin + (p.y - middle.y) * cos }));
  }
  if (prefix === "all") {
    const box = boundsOf(points);
    const next = stretch(box, rest, to, shift);
    const [sx, sy] = [box.width ? next.width / box.width : 1, box.height ? next.height / box.height : 1];
    return mapPoints(markup, (p) => ({ x: next.x + (p.x - box.x) * sx, y: next.y + (p.y - box.y) * sy }));
  }
  if (prefix === "c") {
    const [n, i] = rest.split(".").map(Number) as [number, number];
    const cutouts = [...markup.cutouts!];
    cutouts[n] = moveCutout(cutouts[n]!, i, to);
    return { ...markup, cutouts };
  }
  if (prefix === "p") {
    const index = Number(rest);
    if (markup.kind === "length" || markup.kind === "dimension") {
      const { offset } = dimensionLine(points);
      points[index] = shift ? constrainOrtho(points[1 - index]!, to) : to;
      return { ...markup, points: withOffset(points[0]!, points[1]!, offset) };
    }
    const anchor = points[index - 1] ?? points[index + 1];
    points[index] = shift && anchor ? constrainOrtho(anchor, to) : to;
    return { ...markup, points };
  }
  const at = Number(prefix);
  const [a, b] = opposite(stretch(rectOf(points[at]!, points[at + 1]!), rest, to, markup.kind === "image" ? !shift : shift));
  points[at] = a;
  points[at + 1] = b;
  return { ...markup, points };
}

export function withOffset(a: PagePoint, b: PagePoint, offset: number): PagePoint[] {
  if (!offset) return [a, b];
  const span = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return [a, b, { x: (a.x + b.x) / 2 - ((b.y - a.y) / span) * offset, y: (a.y + b.y) / 2 + ((b.x - a.x) / span) * offset }];
}

export function moveBy(markup: Markup, dx: number, dy: number): Markup {
  if (markup.locked) return markup;
  return mapPoints(markup, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function textBoxIndex(markup: Markup): number | null {
  if (markup.kind === "text" || markup.kind === "stamp") return 0;
  if (markup.kind === "callout") return 1;
  if (markup.kind === "cloudplus") return 2;
  return null;
}

export function fitToText(markup: Markup): Markup {
  const index = textBoxIndex(markup);
  if (index === null) return markup;
  const box = rectOf(markup.points[index]!, markup.points[index + 1]!);
  const height = Math.max(box.height, textHeight(markup.text, markup.style, box.width));
  const points = [...markup.points];
  points[index] = { x: box.x, y: box.y };
  points[index + 1] = { x: box.x + box.width, y: box.y + height };
  return { ...markup, points };
}

export function placeBounds(markup: Markup, change: Partial<Rect>): Markup {
  if (markup.locked) return markup;
  const box = boundsOf(markup.points);
  const next = { ...box, ...change };
  const [sx, sy] = [box.width ? next.width / box.width : 1, box.height ? next.height / box.height : 1];
  return mapPoints(markup, (p) => ({ x: next.x + (p.x - box.x) * sx, y: next.y + (p.y - box.y) * sy }));
}
