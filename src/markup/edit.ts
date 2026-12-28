import { constrainOrtho, middleOf, rectOf, spin, type PagePoint, type Rect } from "../engine/geometry";
import { moveCutout } from "./cutouts";
import { captionSpot, dimensionLine, textHeight } from "./graphics";
import { frameOf, turnOf } from "./measure";
import { BOXES, MEASURES, SPUN, TURNS, type Markup } from "./types";

export const mapPoints = (markup: Markup, move: (p: PagePoint) => PagePoint): Markup => ({ ...markup, points: markup.points.map(move), ...(markup.cutouts ? { cutouts: markup.cutouts.map((cutout) => ({ ...cutout, points: cutout.points.map(move) })) } : {}) });

export type Handle = { id: string; at: PagePoint; cursor: string; out?: PagePoint };

const OUTSET = 9;
const TURN_REACH = 26;
const TURN_STEP = 15;
const CAPTION_REACH = 20;

export const turnsFreely = (handle: string) => /^(turn|caption):/.test(handle);

const SIDES: [string, number, number, string][] = [
  ["nw", 0, 0, "nwse-resize"], ["n", 0.5, 0, "ns-resize"], ["ne", 1, 0, "nesw-resize"], ["e", 1, 0.5, "ew-resize"],
  ["se", 1, 1, "nwse-resize"], ["s", 0.5, 1, "ns-resize"], ["sw", 0, 1, "nesw-resize"], ["w", 0, 0.5, "ew-resize"],
];

const boxHandles = (prefix: string, box: Rect): Handle[] => SIDES.map(([side, fx, fy, cursor]) => ({ id: `${prefix}:${side}`, at: { x: box.x + box.width * fx, y: box.y + box.height * fy }, cursor }));
const turnedAll = (handles: Handle[], middle: PagePoint, turned: number): Handle[] =>
  turned ? handles.map((handle) => ({ ...handle, at: spin(handle.at, middle, turned), ...(handle.out ? { out: spin(handle.out, { x: 0, y: 0 }, turned) } : {}) })) : handles;
const around = (markup: Markup): Handle[] => {
  const box = frameOf(markup);
  const corners = boxHandles("all", box).filter((handle) => handle.id.length === 6);
  const placed = corners.map((handle) => ({ ...handle, out: { x: handle.at.x > box.x ? OUTSET : -OUTSET, y: handle.at.y > box.y ? OUTSET : -OUTSET } }));
  return turnedAll([...placed, { id: "turn:", at: { x: box.x + box.width / 2, y: box.y }, out: { x: 0, y: -TURN_REACH }, cursor: "grab" }], middleOf(box), turnOf(markup));
};
const pointHandle = (at: PagePoint, i: number): Handle => ({ id: `p:${i}`, at, cursor: "crosshair" });
const cutoutHandles = (markup: Markup): Handle[] => (markup.cutouts ?? []).flatMap((cutout, n) => cutout.points.map((at, i): Handle => ({ id: `c:${n}.${i}`, at, cursor: cutout.round && i === 0 ? "move" : "crosshair" })));

function captionHandle(markup: Markup): Handle[] {
  if (!MEASURES.has(markup.kind) || markup.style.caption === false) return [];
  const { at, height } = captionSpot(markup);
  const turned = turnOf(markup) + (markup.captionTurned ?? 0);
  return [{ id: "caption:", at: spin({ x: at.x, y: at.y - height / 2 }, at, turned), out: spin({ x: 0, y: -CAPTION_REACH }, { x: 0, y: 0 }, turned), cursor: "grab" }];
}

const degreesOf = (degrees: number) => (Math.round((((degrees % 360) + 360) % 360) * 10000) / 10000) % 360;

export function turnBy(markup: Markup, degrees: number): Markup {
  if (markup.locked) return markup;
  const turned = degreesOf((markup.turned ?? 0) + degrees);
  if (SPUN.has(markup.kind)) return { ...markup, turned };
  const middle = middleOf(frameOf(markup));
  return { ...mapPoints(markup, (p) => spin(p, middle, degrees)), turned };
}

function resettle(markup: Markup, at: number, next: Rect): Markup {
  const box = rectOf(markup.points[at]!, markup.points[at + 1]!);
  const middle = middleOf(next);
  const placed = markup.turned ? spin(middle, middleOf(box), markup.turned) : middle;
  const points = [...markup.points];
  points[at] = { x: placed.x - next.width / 2, y: placed.y - next.height / 2 };
  points[at + 1] = { x: placed.x + next.width / 2, y: placed.y + next.height / 2 };
  return { ...markup, points };
}

export function handlesOf(markup: Markup): Handle[] {
  const { kind, points } = markup;
  if (markup.locked || kind === "texthighlight") return [];
  if (BOXES.has(kind)) {
    const box = rectOf(points[0]!, points[1]!);
    const middle = middleOf(box);
    const handles = boxHandles("0", box);
    if (SPUN.has(kind)) handles.push({ id: "turn:", at: { x: middle.x, y: box.y }, out: { x: 0, y: -TURN_REACH }, cursor: "grab" });
    return turnedAll(handles, middle, markup.turned ?? 0);
  }
  if (kind === "callout") return [pointHandle(points[0]!, 0), ...boxHandles("1", rectOf(points[1]!, points[2]!))];
  if (kind === "cloudplus") return [...boxHandles("0", rectOf(points[0]!, points[1]!)), ...boxHandles("2", rectOf(points[2]!, points[3]!))];
  if (TURNS.has(kind)) return [...around(markup), ...(kind === "pen" || kind === "highlight" ? [] : points.map(pointHandle)), ...cutoutHandles(markup), ...captionHandle(markup)];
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

function angleTo(middle: PagePoint, to: PagePoint, shift: boolean): number {
  const raw = (Math.atan2(to.y - middle.y, to.x - middle.x) * 180) / Math.PI + 90;
  return shift ? Math.round(raw / TURN_STEP) * TURN_STEP : raw;
}

function reframe(markup: Markup, next: Rect): Markup {
  const [box, turned] = [frameOf(markup), turnOf(markup)];
  const [before, after] = [middleOf(box), middleOf(next)];
  const [sx, sy] = [box.width ? next.width / box.width : 1, box.height ? next.height / box.height : 1];
  return mapPoints(markup, (p) => {
    const flat = spin(p, before, -turned);
    return spin({ x: next.x + (flat.x - box.x) * sx, y: next.y + (flat.y - box.y) * sy }, after, turned);
  });
}

export function moveHandle(markup: Markup, handle: string, to: PagePoint, shift: boolean): Markup {
  const [prefix, rest] = handle.split(":") as [string, string];
  const points = [...markup.points];
  if (prefix === "offset") return { ...markup, points: [points[0]!, points[1]!, to] };
  if (prefix === "turn") {
    return turnBy(markup, angleTo(middleOf(frameOf(markup)), to, shift) - (markup.turned ?? 0));
  }
  if (prefix === "caption") {
    return { ...markup, captionTurned: degreesOf(angleTo(captionSpot(markup).at, to, shift) - turnOf(markup)) };
  }
  if (prefix === "all") {
    const box = frameOf(markup);
    const [middle, turned] = [middleOf(box), turnOf(markup)];
    const next = stretch(box, rest, spin(to, middle, -turned), shift);
    const placed = spin(middleOf(next), middle, turned);
    return reframe(markup, { ...next, x: placed.x - next.width / 2, y: placed.y - next.height / 2 });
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
  const box = rectOf(points[at]!, points[at + 1]!);
  const local = markup.turned ? spin(to, middleOf(box), -markup.turned) : to;
  return resettle(markup, at, stretch(box, rest, local, markup.kind === "image" ? !shift : shift));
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
  return resettle(markup, index, { ...box, height });
}

export function placeBounds(markup: Markup, change: Partial<Rect>): Markup {
  if (markup.locked) return markup;
  return reframe(markup, { ...frameOf(markup), ...change });
}
