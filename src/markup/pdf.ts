import type { Matrix, PageInfo, PdfAnnotation } from "../bridge";
import { rectOf, type PagePoint, type Rect } from "../engine/geometry";
import type { SheetScale } from "../engine/scale";
import { edgeToward, graphicsOf } from "./graphics";
import { mapPoints } from "./edit";
import { measureText } from "./measure";
import { pictureOf } from "./pictures";
import { BOXES, createMarkup, defaultStyle, ENDED, MEASURES, NEEDS_SCALE, type Align, type Ending, type Markup, type MarkupKind, type MarkupStyle, type Reply } from "./types";

const ALIGNS: Align[] = ["left", "center", "right"];

export function fromPdfDate(text: string): string {
  const m = /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:([+\-Z])(\d\d)?'?(\d\d)?)?/.exec(text);
  if (!m) return "";
  const [, year, month = "01", day = "01", hour = "00", minute = "00", second = "00", sign, zoneHour = "00", zoneMinute = "00"] = m;
  const zone = sign === "+" || sign === "-" ? `${sign}${zoneHour}:${zoneMinute}` : "Z";
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export const toPdfDate = (iso: string) => (iso ? `D:${iso.replace(/\.\d+Z$/, "").replace(/[-:TZ]/g, "")}Z` : "");

const apply = (m: Matrix, p: PagePoint): PagePoint => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

const repliesOf = (note: PdfAnnotation): Reply[] => note.replies.map((reply) => ({ id: crypto.randomUUID(), author: reply.author, text: reply.contents, created: fromPdfDate(reply.created), modified: fromPdfDate(reply.modified), source: reply.object }));

function restored(note: PdfAnnotation, page: PageInfo): Markup | null {
  if (!note.data) return null;
  try {
    const { fillApart, ...saved } = JSON.parse(note.data) as Omit<Markup, "page" | "source" | "native"> & { fillApart?: boolean };
    if (!Array.isArray(saved.points) || !saved.style || !saved.kind) return null;
    const from = note.dataMatrix;
    const moved = from && from.some((value, i) => Math.abs(value - page.matrix[i]!) > 0.001);
    const back = moved ? invert(page.matrix) : null;
    const style = { ...saved.style, ...(saved.kind === "arrow" && !saved.style.end ? { end: "arrow" as const } : {}), ...(fillApart ? {} : { fillOpacity: saved.style.fillOpacity * saved.style.opacity }) };
    const own: Markup = { ...saved, style, page: note.page, source: note.object, native: true, replies: repliesOf(note), ...(saved.kind === "link" ? { target: note.target } : {}) };
    if (!moved || !back) return own;
    const here = (p: PagePoint) => apply(back, apply(from, p));
    const [origin, along] = [here({ x: 0, y: 0 }), here({ x: 1, y: 0 })];
    const turned = Math.round(Math.atan2(along.y - origin.y, along.x - origin.x) / (Math.PI / 2));
    const grown = Math.hypot(along.x - origin.x, along.y - origin.y);
    if (Math.abs(grown - 1) > 1e-6) own.style = { ...style, ...(style.hatch ? { hatchScale: (style.hatchScale ?? 1) * grown } : {}), fontSize: style.fontSize * grown, lineWidth: style.lineWidth * grown };
    return { ...mapPoints(own, here), ...(own.kind === "image" ? { turns: ((own.turns ?? 0) + turned + 4) % 4 } : {}) };
  } catch {
    return null;
  }
}

function lookOf(appearance: string): { fontSize?: number; textColor?: string } {
  const size = Number(/(\d*\.?\d+)\s+Tf/.exec(appearance)?.[1] ?? 0);
  const rgb = /(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+rg/.exec(appearance);
  const gray = /(\d*\.?\d+)\s+g(?:\s|$)/.exec(appearance);
  const parts = rgb ? rgb.slice(1, 4).map(Number) : gray ? Array<number>(3).fill(Number(gray[1])) : null;
  const textColor = parts ? `#${parts.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}` : undefined;
  return { ...(size > 0 ? { fontSize: size } : {}), ...(textColor ? { textColor } : {}) };
}

const corners = (box: Rect): PagePoint[] => [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }];

function shapeOf(note: PdfAnnotation): { kind: MarkupKind; points: PagePoint[]; breaks?: number[]; look?: Partial<MarkupStyle> } | null {
  const [left, , , ] = note.inset ?? [0, 0, 0, 0];
  const pad = note.inset ? Math.min(left, note.rect.width / 3, note.rect.height / 3) : note.width / 2;
  const box = { x: note.rect.x + pad, y: note.rect.y + pad, width: Math.max(1, note.rect.width - pad * 2), height: Math.max(1, note.rect.height - pad * 2) };
  switch (note.subtype) {
    case "FreeText":
      if (note.callout.length >= 2) {
        const joint = note.callout[note.callout.length - 1]!;
        const tip = note.callout[0]!;
        const near = { ...note.rect };
        if (tip.x < joint.x && joint.x < near.x + near.width) near.width -= joint.x - near.x, (near.x = joint.x);
        else if (tip.x > joint.x && joint.x > near.x) near.width = joint.x - near.x;
        return { kind: "callout", points: [tip, ...corners(near)] };
      }
      return { kind: "text", points: corners(note.rect) };
    case "Line": {
      if (note.points.length !== 2) return null;
      const [a, b] = note.points as [PagePoint, PagePoint];
      if (note.intent === "LineDimension") return { kind: "length", points: [a, b] };
      if (note.arrowEnd) return { kind: "arrow", points: [a, b], look: note.arrowStart ? { start: "arrow" } : {} };
      return note.arrowStart ? { kind: "arrow", points: [b, a] } : { kind: "line", points: [a, b] };
    }
    case "Square":
      return { kind: note.cloud ? "cloud" : "rectangle", points: corners(box) };
    case "Circle":
      return { kind: "ellipse", points: corners(box) };
    case "Polygon":
      if (note.points.length < 3) return null;
      return note.cloud ? { kind: "cloud", points: corners(box) } : { kind: note.intent === "PolygonDimension" ? "area" : "polygon", points: note.points };
    case "PolyLine":
      return note.points.length < 2 ? null : { kind: note.intent === "PolyLineDimension" ? "polylength" : "polyline", points: note.points };
    case "Highlight":
      return { kind: "texthighlight", points: (note.quads.length ? note.quads : [note.rect]).flatMap(corners) };
    case "Ink": {
      const breaks: number[] = [];
      let total = 0;
      for (const stroke of note.strokes.slice(0, -1)) breaks.push((total += stroke.length));
      const points = note.strokes.flat();
      return points.length < 2 ? null : { kind: "pen", points, breaks };
    }
    default:
      return null;
  }
}

export function fromPdf(note: PdfAnnotation, page: PageInfo): Markup | null {
  const own = restored(note, page);
  if (own) return own;
  if (note.author === "AutoCAD SHX Text") return null;
  const shape = shapeOf(note);
  if (!shape) return null;
  const base = defaultStyle(shape.kind);
  const textual = note.subtype === "FreeText";
  const style: MarkupStyle = {
    ...base,
    color: note.color ?? base.color,
    fill: note.fill,
    opacity: note.opacity,
    fillOpacity: note.opacity,
    lineWidth: shape.kind === "texthighlight" ? 0 : note.width,
    lineStyle: note.dashed ? "dashed" : "solid",
    align: ALIGNS[note.align] ?? "left",
    ...(textual ? lookOf(note.appearance) : {}),
    ...shape.look,
  };
  const created = fromPdfDate(note.created) || fromPdfDate(note.modified);
  return {
    ...createMarkup(shape.kind, note.page, shape.points, style, note.author),
    breaks: shape.breaks ?? [],
    text: textual ? note.contents : "",
    comment: textual ? "" : note.contents,
    ...(note.subject ? { subject: note.subject } : {}),
    created,
    modified: fromPdfDate(note.modified) || created,
    source: note.object,
    native: true,
    replies: repliesOf(note),
  };
}

const SUBTYPES: Record<MarkupKind, string> = {
  text: "FreeText",
  callout: "FreeText",
  stamp: "Stamp",
  image: "Stamp",
  link: "Link",
  pen: "Ink",
  highlight: "Ink",
  texthighlight: "Highlight",
  line: "Line",
  arrow: "Line",
  length: "Line",
  dimension: "Line",
  diameter: "Line",
  radius: "Line",
  arc: "Ink",
  polyline: "PolyLine",
  polylength: "PolyLine",
  angle: "PolyLine",
  rectangle: "Square",
  cloud: "Square",
  cloudplus: "Square",
  ellipse: "Circle",
  polygon: "Polygon",
  area: "Polygon",
  perimeter: "Polygon",
  volume: "Polygon",
  count: "Ink",
};

const INTENTS: Partial<Record<MarkupKind, string>> = {
  callout: "FreeTextCallout",
  image: "StampImage",
  length: "LineDimension",
  polylength: "PolyLineDimension",
  area: "PolygonDimension",
  perimeter: "PolygonDimension",
  volume: "PolygonDimension",
  arrow: "LineArrow",
};

const ENDINGS: Record<Ending, string> = { none: "None", arrow: "ClosedArrow", open: "OpenArrow", dot: "Circle" };

const ascii = (json: string) => json.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function pictureData(markup: Markup): string | null {
  if (markup.kind !== "image") return null;
  const picture = pictureOf(markup.picture ?? "");
  if (!picture) throw new Error("A picture in this PDF is still loading. Try again in a moment.");
  return picture.data;
}

export function toPdf(markup: Markup, scale: SheetScale | null): object {
  const { kind, points, style } = markup;
  const { ops, bounds } = graphicsOf(markup, scale);
  const subtype = SUBTYPES[kind];
  const textual = kind === "text" || kind === "callout";
  const measured = MEASURES.has(kind);
  const written = textual ? markup.text : [measured ? measureText(markup, scale) : markup.text, markup.comment].filter(Boolean).join("\n");
  const { page: _page, source: _source, native: _native, replies: _replies, ...data } = markup;
  const box = BOXES.has(kind) || kind === "cloudplus" ? rectOf(points[0]!, points[1]!) : kind === "callout" ? rectOf(points[1]!, points[2]!) : null;
  const strokes = [0, ...markup.breaks].map((start, i) => points.slice(start, [...markup.breaks, points.length][i]));
  return {
    id: markup.id,
    source: markup.source,
    page: markup.page,
    subtype,
    intent: INTENTS[kind] ?? null,
    bounds,
    line: subtype === "Line" ? points.slice(0, 2) : [],
    vertices: subtype === "Polygon" || subtype === "PolyLine" ? points : [],
    ink: subtype === "Ink" ? (kind === "count" ? points.map((p) => [p, p]) : strokes) : [],
    quads: kind === "texthighlight" ? points.flatMap((p, i) => (i % 2 ? [rectOf(points[i - 1]!, p)] : [])) : [],
    callout: kind === "callout" ? [points[0]!, edgeToward(box!, points[0]!)] : [],
    inner: markup.turned ? null : box,
    lineEndings: ENDED.has(kind) ? [ENDINGS[style.start ?? "none"], ENDINGS[style.end ?? "none"]] : kind === "radius" ? ["None", "ClosedArrow"] : kind === "length" || kind === "dimension" || kind === "diameter" ? ["ClosedArrow", "ClosedArrow"] : null,
    cloud: kind === "cloud" || kind === "cloudplus",
    color: style.color,
    fill: textual && !style.fill ? null : style.fill,
    width: style.lineWidth,
    dash: style.lineStyle === "solid" ? [] : (ops.find((op) => op.op === "path" && !op.clip && op.dash.length) as { dash: number[] } | undefined)?.dash ?? [],
    opacity: style.opacity,
    textColor: style.textColor,
    fontSize: style.fontSize,
    align: ALIGNS.indexOf(style.align),
    contents: written,
    subject: markup.subject,
    author: markup.author,
    created: toPdfDate(markup.created),
    modified: toPdfDate(markup.modified),
    locked: markup.locked,
    picture: pictureData(markup),
    target: markup.target ?? null,
    measure: scale && NEEDS_SCALE.has(kind) ? { label: scale.label, feetPerPoint: scale.feetPerPoint, feetPerPointY: scale.feetPerPointY ?? null } : null,
    ops,
    data: ascii(JSON.stringify({ ...data, fillApart: true })),
  };
}
