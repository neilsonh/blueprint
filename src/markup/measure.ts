import { boundsOf, centroid, distance, middleOf, polygonArea, polygonPerimeter, polylineLength, spin, type PagePoint, type Rect } from "../engine/geometry";
import type { SheetScale } from "../engine/scale";
import { formatLength } from "../engine/units";
import { netArea } from "./cutouts";
import { CAPTIONS, TURNS, type Caption, type Markup, type MarkupKind } from "./types";

export type Circle = { center: PagePoint; radius: number };

export function circleThrough(a: PagePoint, b: PagePoint, c: PagePoint): Circle | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const [a2, b2, c2] = [a, b, c].map((p) => p.x * p.x + p.y * p.y) as [number, number, number];
  const center = { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
  return { center, radius: distance(center, a) };
}

export function circleOf(markup: Markup): Circle | null {
  const [a, b] = markup.points;
  if (!a || !b) return null;
  if (markup.kind === "diameter") return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, radius: distance(a, b) / 2 };
  if (markup.kind === "radius") return { center: a, radius: distance(a, b) };
  return null;
}

export function angleDegrees(points: PagePoint[]): number {
  const [a, vertex, b] = points as [PagePoint, PagePoint, PagePoint];
  const turn = Math.abs(((Math.atan2(b.y - vertex.y, b.x - vertex.x) - Math.atan2(a.y - vertex.y, a.x - vertex.x)) * 180) / Math.PI);
  return turn > 180 ? 360 - turn : turn;
}

const upright = (scale: SheetScale) => scale.feetPerPointY ?? scale.feetPerPoint;
const squareFeet = (scale: SheetScale) => scale.feetPerPoint * upright(scale);
export const inFeet = (points: PagePoint[], scale: SheetScale): PagePoint[] => points.map((p) => ({ x: p.x * scale.feetPerPoint, y: p.y * upright(scale) }));

export type Quantity = { value: number; unit: "ft" | "sf" | "cy" | "°" | "ct" };

export function quantityOf(markup: Markup, scale: SheetScale | null): Quantity | null {
  const { kind, points } = markup;
  if (kind === "count") return { value: points.length, unit: "ct" };
  if (kind === "angle") return points.length === 3 ? { value: angleDegrees(points), unit: "°" } : null;
  if (!scale || points.length < 2) return null;
  const real = inFeet(points, scale);
  if (kind === "length") return { value: distance(real[0]!, real[1]!), unit: "ft" };
  if (kind === "polylength") return { value: polylineLength(real), unit: "ft" };
  if (kind === "perimeter") return { value: polygonPerimeter(real), unit: "ft" };
  if (kind === "area") return { value: netArea(markup) * squareFeet(scale), unit: "sf" };
  if (kind === "volume") return { value: (netArea(markup) * squareFeet(scale) * markup.depth) / 27, unit: "cy" };
  if (kind === "diameter" || kind === "radius") return { value: distance(real[0]!, real[1]!), unit: "ft" };
  return null;
}

export function amountsOf(markup: Markup, scale: SheetScale | null): [string, number, Quantity["unit"]][] {
  const quantity = quantityOf(markup, scale);
  if (!quantity || markup.kind === "angle") return [];
  const names = { ft: "Length", sf: "Area", cy: "Volume", ct: "Count", "°": "Angle" } as const;
  if (markup.kind === "area") return [["Area", quantity.value, "sf"], ["Perimeter", polygonPerimeter(inFeet(markup.points, scale!)), "ft"]];
  return [[markup.kind === "perimeter" ? "Perimeter" : names[quantity.unit], quantity.value, quantity.unit]];
}

const decimals = (value: number, digits: number) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatQuantity({ value, unit }: Quantity, precision?: number): string {
  if (unit === "ft") return formatLength(value, precision);
  if (unit === "ct") return String(value);
  if (unit === "°") return `${decimals(value, 1)}°`;
  return `${decimals(value, 2)} ${unit}`;
}

export function measureText(markup: Markup, scale: SheetScale | null): string {
  const quantity = quantityOf(markup, scale);
  if (!quantity) return "Scale Not Set";
  const prefix = markup.kind === "diameter" ? "Ø " : markup.kind === "radius" ? "R " : "";
  return prefix + formatQuantity(quantity, scale?.precision);
}

export type Reading = [string, string];

export function readingsOf(markup: Markup, scale: SheetScale | null): Reading[] {
  const { kind, points } = markup;
  const quantity = quantityOf(markup, scale);
  if (!quantity) return [];
  const written = formatQuantity(quantity, scale?.precision);
  if (kind === "count") return [["Count", written]];
  if (kind === "angle") return [["Angle", written]];
  if (kind === "length" || kind === "polylength") return [["Length", written]];
  const long = (feet: number) => formatLength(feet, scale!.precision);
  if (kind === "diameter" || kind === "radius") {
    const radius = kind === "radius" ? quantity.value : quantity.value / 2;
    return [["Radius", long(radius)], ["Diameter", long(radius * 2)], ["Circumference", long(Math.PI * radius * 2)], ["Area", formatQuantity({ value: Math.PI * radius ** 2, unit: "sf" })]];
  }
  const real = inFeet(points, scale!);
  const box = boundsOf(real);
  const sides: Reading[] = [["Width", long(box.width)], ["Height", long(box.height)], ["Perimeter", long(polygonPerimeter(real))]];
  if (kind === "perimeter") return sides;
  const area: Reading = ["Area", formatQuantity({ value: netArea(markup) * squareFeet(scale!), unit: "sf" })];
  if (markup.cutouts?.length) sides.push(["Cutouts", formatQuantity({ value: (polygonArea(points) - netArea(markup)) * squareFeet(scale!), unit: "sf" })]);
  return kind === "area" ? [...sides, area] : [...sides, area, ["Depth", long(markup.depth)], ["Volume", written]];
}

const MAIN: Partial<Record<MarkupKind, Caption>> = { polylength: "Length", area: "Area", perimeter: "Perimeter", volume: "Volume" };

export function captionsFor(kind: MarkupKind): Caption[] {
  if (kind === "volume") return ["Label", "Area", "Perimeter", "Depth", "Volume"];
  if (kind === "area") return ["Label", "Area", "Perimeter"];
  return MAIN[kind] ? ["Label", MAIN[kind]] : [];
}

export const captionsOf = (markup: Pick<Markup, "kind" | "style">): Caption[] => markup.style.captions ?? (MAIN[markup.kind] ? [MAIN[markup.kind]!] : []);

export function captionLines(markup: Markup, scale: SheetScale | null): string[] {
  const chosen = captionsOf(markup);
  const label = chosen.includes("Label") && markup.label ? [markup.label] : [];
  if (!quantityOf(markup, scale)) return [...label, measureText(markup, scale)];
  const readings = new Map(readingsOf(markup, scale));
  return [...label, ...CAPTIONS.filter((name) => name !== "Label" && chosen.includes(name)).flatMap((name) => readings.get(name) ?? [])];
}

export const turnOf = (markup: Markup) => (TURNS.has(markup.kind) ? (markup.turned ?? 0) : 0);

export function frameOf(markup: Markup): Rect {
  const turned = turnOf(markup);
  if (!turned) return boundsOf(markup.points);
  const pivot = markup.points[0]!;
  const box = boundsOf(markup.points.map((p) => spin(p, pivot, -turned)));
  const middle = spin(middleOf(box), pivot, turned);
  return { ...box, x: middle.x - box.width / 2, y: middle.y - box.height / 2 };
}

export function labelPoint(markup: Markup): PagePoint {
  if (markup.kind === "area" || markup.kind === "perimeter" || markup.kind === "volume") return centroid(markup.points);
  let best = -1;
  const box = boundsOf(markup.points);
  let at: PagePoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (let i = 1; i < markup.points.length; i++) {
    const [a, b] = [markup.points[i - 1]!, markup.points[i]!];
    if (distance(a, b) <= best) continue;
    best = distance(a, b);
    at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  return at;
}
