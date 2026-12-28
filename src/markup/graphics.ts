import { boundsOf, distance, middleOf, rectOf, spin, type PagePoint, type Rect } from "../engine/geometry";
import type { SheetScale } from "../engine/scale";
import { formatLength } from "../engine/units";
import { areaCenter } from "./cutouts";
import { hatchLines } from "./hatches";
import { captionLines, captionsOf, circleOf, circleThrough, frameOf, inFeet, labelPoint, measureText, turnOf } from "./measure";
import { CLOSED, CUTTABLE, HATCHED, MEASURES, SEGMENTED, SPUN, type Cutout, type Ending, type FontName, type LineStyle, type Markup, type MarkupStyle } from "./types";

export type Segment = ["M" | "L" | "C" | "Z", number[]];
export type PathOp = { op: "path"; d: Segment[]; stroke?: string; fill?: string; width: number; dash: number[]; strokeAlpha: number; fillAlpha: number; multiply: boolean; clip?: Segment[]; tint?: number };
export type TextOp = { op: "text"; x: number; y: number; angle: number; size: number; font: string; color: string; text: string; alpha: number };
export type ImageOp = { op: "image"; picture: string; x: number; y: number; width: number; height: number; turns: number; angle?: number; alpha: number };
export type Op = PathOp | TextOp | ImageOp;

const KAPPA = 0.5522847498;
const CLOUD_ARC = 14;
const LINE_HEIGHT = 1.2;
const ASCENT = 0.93;
export const TEXT_MARGIN = 3;
const TICK = 5;
const SMALL = 0.65;

const FACES: Record<FontName, [string, string, string, string]> = {
  Helvetica: ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"],
  Times: ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
  Courier: ["Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"],
};

export const FAMILIES: Record<FontName, string> = {
  Helvetica: "Helvetica, Arial, sans-serif",
  Times: "Times, 'Times New Roman', serif",
  Courier: "Courier, 'Courier New', monospace",
};

export function cssFont(face: string, size: number): string {
  const family = face.startsWith("Times") ? "Times" : face.startsWith("Courier") ? "Courier" : "Helvetica";
  return `${/Italic|Oblique/.test(face) ? "italic " : ""}${/Bold/.test(face) ? "700 " : ""}${size}px ${FAMILIES[family]}`;
}

export const faceOf = (style: Pick<MarkupStyle, "font" | "bold" | "italic">) => FACES[style.font][(style.bold ? 1 : 0) + (style.italic ? 2 : 0)]!;

const letterSize = (style: MarkupStyle) => style.fontSize * (style.script ? SMALL : 1);
const letterRise = (style: MarkupStyle) => (style.script === "super" ? style.fontSize * 0.33 : style.script === "sub" ? -style.fontSize * 0.15 : 0);

let measuring: CanvasRenderingContext2D | null = null;

export function textWidth(text: string, face: string, size: number): number {
  if (typeof document === "undefined") return text.length * size * 0.5;
  measuring ??= document.createElement("canvas").getContext("2d");
  if (!measuring) return text.length * size * 0.5;
  measuring.font = cssFont(face, 100);
  return (measuring.measureText(text).width * size) / 100;
}

export function wrapText(text: string, face: string, size: number, room: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (line && textWidth((line + word).trimEnd(), face, size) > room) {
        lines.push(line.trimEnd());
        line = "";
      }
      line += word;
      while (textWidth(line.trimEnd(), face, size) > room && line.trimEnd().length > 1) {
        let fits = line.length - 1;
        while (fits > 1 && textWidth(line.slice(0, fits), face, size) > room) fits--;
        lines.push(line.slice(0, fits));
        line = line.slice(fits);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export function textHeight(text: string, style: MarkupStyle, width: number): number {
  return wrapText(text || " ", faceOf(style), letterSize(style), width - TEXT_MARGIN * 2).length * style.fontSize * LINE_HEIGHT + TEXT_MARGIN * 2;
}

function dashes(style: LineStyle, width: number): number[] {
  const unit = Math.max(1, width);
  if (style === "dashed") return [unit * 5, unit * 4];
  if (style === "dotted") return [0.01, unit * 3];
  if (style === "dashdot") return [unit * 6, unit * 3, 0.01, unit * 3];
  return [];
}

const line = (points: PagePoint[], closed = false): Segment[] => [
  ...points.map((p, i): Segment => [i === 0 ? "M" : "L", [p.x, p.y]]),
  ...(closed ? ([["Z", []]] as Segment[]) : []),
];

export const boxPath = (b: Rect): Segment[] =>
  line([{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }], true);

function ovalPath(b: Rect): Segment[] {
  const [rx, ry] = [b.width / 2, b.height / 2];
  const [cx, cy] = [b.x + rx, b.y + ry];
  const [kx, ky] = [rx * KAPPA, ry * KAPPA];
  return [
    ["M", [cx + rx, cy]],
    ["C", [cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry]],
    ["C", [cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy]],
    ["C", [cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry]],
    ["C", [cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy]],
    ["Z", []],
  ];
}

const circlePath = (c: PagePoint, r: number) => ovalPath({ x: c.x - r, y: c.y - r, width: r * 2, height: r * 2 });

const cutoutPath = ({ round, points }: Cutout): Segment[] => {
  if (!round) return line(points, true);
  const [center, u, v] = points as [PagePoint, PagePoint, PagePoint];
  const at = (x: number, y: number) => ({ x: center.x + (u.x - center.x) * x + (v.x - center.x) * y, y: center.y + (u.y - center.y) * x + (v.y - center.y) * y });
  return ovalPath({ x: -1, y: -1, width: 2, height: 2 }).map(([command, values]): Segment => {
    const moved: number[] = [];
    for (let i = 0; i + 1 < values.length; i += 2) moved.push(...Object.values(at(values[i]!, values[i + 1]!)));
    return [command, moved];
  });
};

function arcPath(center: PagePoint, radius: number, from: number, sweep: number, move = true): Segment[] {
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
  const step = sweep / steps;
  const reach = (4 / 3) * Math.tan(step / 4) * radius;
  const at = (angle: number) => ({ x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) });
  const out: Segment[] = [];
  if (move) out.push(["M", [at(from).x, at(from).y]]);
  for (let i = 0; i < steps; i++) {
    const [a, b] = [from + step * i, from + step * (i + 1)];
    const [p, q] = [at(a), at(b)];
    out.push(["C", [p.x - reach * Math.sin(a), p.y + reach * Math.cos(a), q.x + reach * Math.sin(b), q.y - reach * Math.cos(b), q.x, q.y]]);
  }
  return out;
}

export function arcThrough(points: PagePoint[]): Segment[] {
  const [a, mid, b] = points as [PagePoint, PagePoint, PagePoint];
  const circle = circleThrough(a, mid, b);
  if (!circle) return line([a, b]);
  const angle = (p: PagePoint) => Math.atan2(p.y - circle.center.y, p.x - circle.center.x);
  const full = Math.PI * 2;
  const forward = (from: number, to: number) => (((to - from) % full) + full) % full;
  const sweep = forward(angle(a), angle(b));
  const through = forward(angle(a), angle(mid));
  return arcPath(circle.center, circle.radius, angle(a), through <= sweep ? sweep : sweep - full);
}

export function cloudPath(b: Rect, arc = CLOUD_ARC): Segment[] {
  const size = Math.max(4, Math.min(arc, Math.max(b.width, b.height) / 3));
  const corners = [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }];
  const out: Segment[] = [["M", [b.x, b.y]]];
  corners.forEach((from, side) => {
    const to = corners[(side + 1) % 4]!;
    const span = distance(from, to);
    const count = Math.max(1, Math.round(span / size));
    const heading = Math.atan2(to.y - from.y, to.x - from.x);
    for (let i = 0; i < count; i++) {
      const middle = (i + 0.5) / count;
      out.push(...arcPath({ x: from.x + (to.x - from.x) * middle, y: from.y + (to.y - from.y) * middle }, span / count / 2, heading - Math.PI, Math.PI, false));
    }
  });
  out.push(["Z", []]);
  return out;
}

function arrowHead(from: PagePoint, to: PagePoint, width: number): Segment[] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const size = Math.max(7, width * 4.5);
  const wing = (turn: number) => ({ x: to.x - size * Math.cos(angle + turn), y: to.y - size * Math.sin(angle + turn) });
  return line([to, wing(0.38), wing(-0.38)], true);
}

export function edgeToward(box: Rect, toward: PagePoint): PagePoint {
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const sides = [
    { x: box.x, y: middle.y },
    { x: box.x + box.width, y: middle.y },
    { x: middle.x, y: box.y },
    { x: middle.x, y: box.y + box.height },
  ];
  return sides.reduce((best, side) => (distance(side, toward) < distance(best, toward) ? side : best));
}

export function dimensionLine(points: PagePoint[]) {
  const [a, b, handle] = points as [PagePoint, PagePoint, PagePoint | undefined];
  const span = distance(a, b) || 1;
  const normal = { x: -(b.y - a.y) / span, y: (b.x - a.x) / span };
  const offset = handle ? (handle.x - (a.x + b.x) / 2) * normal.x + (handle.y - (a.y + b.y) / 2) * normal.y : 0;
  const shift = (p: PagePoint) => ({ x: p.x + normal.x * offset, y: p.y + normal.y * offset });
  return { a, b, from: shift(a), to: shift(b), normal, offset };
}

const centroidSize = (style: MarkupStyle) => style.fontSize * 0.4;

export function captionSpot(markup: Markup): { at: PagePoint; height: number } {
  const { style } = markup;
  const named = captionsOf(markup);
  const count = Math.max(1, named.filter((name) => name !== "Label").length + (named.includes("Label") && markup.label ? 1 : 0));
  const height = count * style.fontSize * LINE_HEIGHT;
  if (!style.centroid || !CUTTABLE.has(markup.kind)) return { at: labelPoint(markup), height };
  const center = areaCenter(markup);
  return { at: spin({ x: center.x, y: center.y + centroidSize(style) * 1.6 + height / 2 }, center, turnOf(markup)), height };
}

function spinPath(d: Segment[], around: PagePoint, degrees: number): Segment[] {
  if (!degrees) return d;
  return d.map(([command, values]): Segment => {
    const out: number[] = [];
    for (let i = 0; i + 1 < values.length; i += 2) {
      const p = spin({ x: values[i]!, y: values[i + 1]! }, around, degrees);
      out.push(p.x, p.y);
    }
    return [command, out];
  });
}

function spinOp(op: Op, around: PagePoint, degrees: number): Op {
  const turn = (d: Segment[]) => spinPath(d, around, degrees);
  if (op.op === "path") return { ...op, d: turn(op.d), ...(op.clip ? { clip: turn(op.clip) } : {}) };
  if (op.op === "image") return { ...op, angle: (degrees * Math.PI) / 180 };
  return { ...op, ...spin(op, around, degrees), angle: op.angle + (degrees * Math.PI) / 180 };
}

function build(markup: Markup, scale: SheetScale | null): Op[] {
  const ops = straight(markup, scale);
  if (!markup.turned || !SPUN.has(markup.kind)) return ops;
  const middle = middleOf(rectOf(markup.points[0]!, markup.points[1]!));
  return ops.map((op) => spinOp(op, middle, markup.turned!));
}

function straight(markup: Markup, scale: SheetScale | null): Op[] {
  const { kind, points, style } = markup;
  const ops: Op[] = [];
  const face = faceOf(style);
  const [letters, rise] = [letterSize(style), letterRise(style)];
  const path = (d: Segment[], extra: Partial<PathOp> = {}) =>
    ops.push({
      op: "path",
      d,
      stroke: style.lineWidth > 0 ? style.color : undefined,
      width: style.lineWidth,
      dash: dashes(style.lineStyle, style.lineWidth),
      strokeAlpha: style.opacity,
      fillAlpha: style.fillOpacity,
      multiply: !!style.highlight,
      ...extra,
    });
  const solid = (d: Segment[]) => path(d, { stroke: undefined, fill: style.color, fillAlpha: style.opacity, dash: [] });
  const fill = style.fill ?? undefined;
  const filled = (d: Segment[], box: Rect) => {
    if (!style.hatch || !HATCHED.has(kind)) return path(d, { fill });
    if (fill) path(d, { fill, stroke: undefined });
    for (const lines of hatchLines(style.hatch, box, style.hatchScale ?? 1)) path(spinPath(lines.d, middleOf(box), turnOf(markup)), { clip: d, ...(lines.tint ? { tint: lines.tint } : {}), stroke: style.hatchColor ?? style.color, width: lines.width, dash: lines.dash, strokeAlpha: style.fillOpacity });
    path(d);
  };
  const put = (text: string, x: number, y: number, extra: Partial<TextOp> = {}) => {
    const plain: TextOp = { op: "text", x, y, angle: 0, size: letters, font: face, color: style.textColor, text, alpha: MEASURES.has(kind) ? 1 : style.opacity, ...extra };
    if (extra.size) return void ops.push(plain);
    const [cos, sin] = [Math.cos(plain.angle), Math.sin(plain.angle)];
    const written = { ...plain, x: x + sin * rise, y: y - cos * rise };
    ops.push(written);
    const width = textWidth(text, face, letters);
    const under = (up: number) =>
      path(line([0, width].map((along) => ({ x: written.x + cos * along + sin * up, y: written.y + sin * along - cos * up }))), { stroke: plain.color, width: letters * 0.06, dash: [], strokeAlpha: plain.alpha, multiply: false });
    if (style.underline) under(-letters * 0.13);
    if (style.strike) under(letters * 0.28);
  };
  const centered = (text: string, at: PagePoint, angle = 0, color = style.textColor) => {
    const width = textWidth(text, face, letters);
    const drop = style.fontSize * 0.35;
    put(text, at.x - (Math.cos(angle) * width) / 2 - Math.sin(angle) * drop, at.y - (Math.sin(angle) * width) / 2 + Math.cos(angle) * drop, { angle, color });
  };
  const paragraph = (box: Rect, middle = false) => {
    if (!markup.text) return;
    const lines = wrapText(markup.text, face, letters, box.width - TEXT_MARGIN * 2);
    const top = middle ? box.y + (box.height - lines.length * style.fontSize * LINE_HEIGHT) / 2 : box.y + TEXT_MARGIN;
    lines.forEach((text, i) => {
      if (!text) return;
      const spare = box.width - TEXT_MARGIN * 2 - textWidth(text, face, letters);
      const x = box.x + TEXT_MARGIN + (style.align === "left" ? 0 : style.align === "center" ? spare / 2 : spare);
      put(text, x, top + style.fontSize * ASCENT + i * style.fontSize * LINE_HEIGHT);
    });
  };
  const label = () => {
    if (style.centroid && CUTTABLE.has(kind)) {
      const [center, size] = [areaCenter(markup), centroidSize(style)];
      path([...circlePath(center, size * 0.6), ...line([{ x: center.x - size, y: center.y }, { x: center.x + size, y: center.y }]), ...line([{ x: center.x, y: center.y - size }, { x: center.x, y: center.y + size }])], { width: Math.max(0.5, Math.min(1, style.lineWidth)), dash: [], stroke: style.color });
    }
    if (style.caption === false) return;
    const lines = captionLines(markup, scale);
    const { at } = captionSpot(markup);
    const angle = ((turnOf(markup) + (markup.captionTurned ?? 0)) * Math.PI) / 180;
    lines.forEach((text, i) => {
      const down = (i - (lines.length - 1) / 2) * style.fontSize * LINE_HEIGHT;
      centered(text, { x: at.x - Math.sin(angle) * down, y: at.y + Math.cos(angle) * down }, angle);
    });
  };
  const ending = (shape: Ending | undefined, from: PagePoint, at: PagePoint) => {
    if (shape === "arrow") solid(arrowHead(from, at, style.lineWidth));
    if (shape === "open") path(arrowHead(from, at, style.lineWidth).slice(0, 3).map(([, spot], i, wings): Segment => [i ? "L" : "M", i === 1 ? wings[0]![1] : i ? spot : wings[1]![1]]), { dash: [] });
    if (shape === "dot") solid(circlePath(at, Math.max(2.5, style.lineWidth * 1.8)));
  };
  const endings = () => {
    ending(style.start, points[1]!, points[0]!);
    ending(style.end, points[points.length - 2]!, points[points.length - 1]!);
  };
  const segments = () => {
    if (!style.segments || !scale) return;
    const loop = CLOSED.has(kind) ? [...points, points[0]!] : points;
    const real = inFeet(loop, scale);
    for (let i = 1; i < loop.length; i++) {
      const [from, to] = [loop[i - 1]!, loop[i]!];
      const raw = Math.atan2(to.y - from.y, to.x - from.x);
      const angle = raw > Math.PI / 2 + 1e-6 || raw <= -Math.PI / 2 + 1e-6 ? raw + Math.PI : raw;
      const text = formatLength(distance(real[i - 1]!, real[i]!), scale.precision);
      const lift = style.fontSize * 0.8 * (style.segmentsFlat ? Math.abs(Math.cos(angle)) : 1) + (style.segmentsFlat ? Math.abs(Math.sin(angle)) * (textWidth(text, face, letters) / 2 + style.fontSize * 0.3) : 0);
      centered(text, { x: (from.x + to.x) / 2 + Math.sin(angle) * lift, y: (from.y + to.y) / 2 - Math.cos(angle) * lift }, style.segmentsFlat ? 0 : angle);
    }
  };
  const [a, b, c, d] = points as [PagePoint, PagePoint, PagePoint, PagePoint];

  switch (kind) {
    case "image": {
      const box = rectOf(a, b);
      ops.push({ op: "image", picture: markup.picture ?? "", ...box, turns: markup.turns ?? 0, alpha: style.opacity });
      if (style.lineWidth > 0) path(boxPath(box));
      break;
    }
    case "link":
    case "rectangle":
      filled(boxPath(rectOf(a, b)), rectOf(a, b));
      break;
    case "ellipse":
      filled(ovalPath(rectOf(a, b)), rectOf(a, b));
      break;
    case "cloud":
      {
        const d = cloudPath(rectOf(a, b));
        filled(d, boundsOfOps([{ op: "path", d, width: 0, dash: [], strokeAlpha: 1, fillAlpha: 1, multiply: false }]));
      }
      break;
    case "text":
      path(boxPath(rectOf(a, b)), { fill });
      paragraph(rectOf(a, b));
      break;
    case "stamp": {
      const box = rectOf(a, b);
      path(boxPath(box), { fill });
      paragraph(box, true);
      break;
    }
    case "callout": {
      const box = rectOf(b, c);
      const edge = edgeToward(box, a);
      path(line([edge, a]));
      solid(arrowHead(edge, a, style.lineWidth));
      path(boxPath(box), { fill });
      paragraph(box);
      break;
    }
    case "cloudplus": {
      const cloud = rectOf(a, b);
      const box = rectOf(c, d);
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const start = edgeToward(cloud, middle);
      path(cloudPath(cloud));
      path(line([start, edgeToward(box, start)]));
      path(boxPath(box), { fill });
      paragraph(box);
      break;
    }
    case "pen":
    case "highlight": {
      const starts = [0, ...markup.breaks];
      const d = starts.flatMap((start, i) => line(points.slice(start, starts[i + 1])));
      path(d, { multiply: kind === "highlight" });
      break;
    }
    case "texthighlight":
      for (let i = 0; i + 1 < points.length; i += 2) path(boxPath(rectOf(points[i]!, points[i + 1]!)), { stroke: undefined, fill: style.color, fillAlpha: style.opacity, multiply: true });
      break;
    case "line":
    case "arrow":
    case "polyline":
      path(line(points));
      if (points.length > 1) endings();
      break;
    case "arc":
      path(arcThrough(points));
      break;
    case "length":
    case "dimension": {
      const dim = dimensionLine(points);
      const text = kind === "dimension" ? markup.text : style.caption === false ? "" : measureText(markup, scale);
      const span = distance(dim.from, dim.to);
      const raw = Math.atan2(dim.to.y - dim.from.y, dim.to.x - dim.from.x);
      const angle = raw > Math.PI / 2 + 1e-6 || raw <= -Math.PI / 2 + 1e-6 ? raw + Math.PI : raw;
      const middle = { x: (dim.from.x + dim.to.x) / 2, y: (dim.from.y + dim.to.y) / 2 };
      const side = Math.sign(dim.offset) || 1;
      const thin = Math.max(0.5, style.lineWidth * 0.6);
      for (const [foot, end] of [[dim.a, dim.from], [dim.b, dim.to]] as const) {
        path(line([foot, { x: end.x + dim.normal.x * side * TICK, y: end.y + dim.normal.y * side * TICK }]), { width: thin, dash: [] });
      }
      const width = text ? textWidth(text, face, letters) + style.fontSize * 0.6 : 0;
      const inline = width + 24 < span;
      const gap = inline ? width / 2 : 0;
      const unit = { x: (dim.to.x - dim.from.x) / (span || 1), y: (dim.to.y - dim.from.y) / (span || 1) };
      path([...line([dim.from, { x: middle.x - unit.x * gap, y: middle.y - unit.y * gap }]), ...line([{ x: middle.x + unit.x * gap, y: middle.y + unit.y * gap }, dim.to])]);
      if (span > 16) {
        solid(arrowHead(middle, dim.from, style.lineWidth));
        solid(arrowHead(middle, dim.to, style.lineWidth));
      }
      const lift = inline ? 0 : style.fontSize * 0.8;
      if (text) centered(text, { x: middle.x + Math.sin(angle) * lift, y: middle.y - Math.cos(angle) * lift }, angle);
      break;
    }
    case "diameter":
    case "radius": {
      const circle = circleOf(markup)!;
      path(circlePath(circle.center, circle.radius));
      path(line([a, b]));
      solid(arrowHead(a, b, style.lineWidth));
      if (kind === "diameter") solid(arrowHead(b, a, style.lineWidth));
      if (style.caption !== false) centered(measureText(markup, scale), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - style.fontSize * 0.8 });
      break;
    }
    case "angle": {
      path(line(points));
      if (points.length < 3) break;
      const radius = Math.min(distance(a, b), distance(b, c), 60) * 0.6;
      const from = Math.atan2(a.y - b.y, a.x - b.x);
      let sweep = Math.atan2(c.y - b.y, c.x - b.x) - from;
      if (sweep > Math.PI) sweep -= Math.PI * 2;
      if (sweep < -Math.PI) sweep += Math.PI * 2;
      path(arcPath(b, radius, from, sweep));
      const out = radius + style.fontSize * 1.4;
      if (style.caption !== false) centered(measureText(markup, scale), { x: b.x + Math.cos(from + sweep / 2) * out, y: b.y + Math.sin(from + sweep / 2) * out });
      break;
    }
    case "count": {
      const radius = style.fontSize * 0.7;
      const size = style.fontSize * 0.75;
      points.forEach((p, i) => {
        solid(circlePath(p, radius));
        const text = String(i + 1);
        put(text, p.x - textWidth(text, face, size) / 2, p.y + size * 0.35, { size, color: "#ffffff" });
      });
      break;
    }
    default: {
      const d = [...line(points, CLOSED.has(kind)), ...(markup.cutouts ?? []).flatMap(cutoutPath)];
      if (CLOSED.has(kind) && kind !== "perimeter") filled(d, frameOf(markup));
      else path(d);
      if (MEASURES.has(kind) && points.length > 1) label();
      if (SEGMENTED.has(kind)) segments();
    }
  }
  return ops;
}

type Cached = { scale: SheetScale | null; ops: Op[]; bounds: Rect };
const cache = new WeakMap<Markup, Cached>();

function boundsOfOps(ops: Op[]): Rect {
  const points: PagePoint[] = [];
  for (const op of ops) {
    if (op.op === "path" && op.clip) continue;
    if (op.op === "path") {
      const pad = op.stroke ? op.width / 2 : 0;
      for (const [, values] of op.d)
        for (let i = 0; i + 1 < values.length; i += 2) points.push({ x: values[i]! - pad, y: values[i + 1]! - pad }, { x: values[i]! + pad, y: values[i + 1]! + pad });
    } else if (op.op === "image") {
      const degrees = ((op.angle ?? 0) * 180) / Math.PI;
      for (const [x, y] of [[0, 0], [op.width, 0], [op.width, op.height], [0, op.height]] as const) points.push(spin({ x: op.x + x, y: op.y + y }, middleOf(op), degrees));
    } else {
      const width = textWidth(op.text, op.font, op.size);
      const [cos, sin] = [Math.cos(op.angle), Math.sin(op.angle)];
      for (const [along, up] of [[0, op.size], [width, op.size], [0, -op.size * 0.3], [width, -op.size * 0.3]] as const) points.push({ x: op.x + cos * along + sin * up, y: op.y + sin * along - cos * up });
    }
  }
  return boundsOf(points);
}

export function graphicsOf(markup: Markup, scale: SheetScale | null): Cached {
  const used = MEASURES.has(markup.kind) ? scale : null;
  const known = cache.get(markup);
  if (known && known.scale === used) return known;
  const ops = build(markup, used);
  const made = { scale: used, ops, bounds: boundsOfOps(ops) };
  cache.set(markup, made);
  return made;
}
