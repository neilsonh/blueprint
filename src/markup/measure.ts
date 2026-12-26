import { boundsOf, centroid, distance, polygonArea, polygonPerimeter, polylineLength, type PagePoint } from "../engine/geometry";
import { formatLength } from "../engine/units";
import { netArea } from "./cutouts";
import type { Markup } from "./types";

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

export type Quantity = { value: number; unit: "ft" | "sf" | "cy" | "°" | "ct" };

export function quantityOf(markup: Markup, feetPerPoint: number | null): Quantity | null {
  const { kind, points } = markup;
  if (kind === "count") return { value: points.length, unit: "ct" };
  if (kind === "angle") return points.length === 3 ? { value: angleDegrees(points), unit: "°" } : null;
  if (feetPerPoint === null || points.length < 2) return null;
  if (kind === "length") return { value: distance(points[0]!, points[1]!) * feetPerPoint, unit: "ft" };
  if (kind === "polylength") return { value: polylineLength(points) * feetPerPoint, unit: "ft" };
  if (kind === "perimeter") return { value: polygonPerimeter(points) * feetPerPoint, unit: "ft" };
  if (kind === "area") return { value: netArea(markup) * feetPerPoint ** 2, unit: "sf" };
  if (kind === "volume") return { value: (netArea(markup) * feetPerPoint ** 2 * markup.depth) / 27, unit: "cy" };
  if (kind === "diameter" || kind === "radius") return { value: distance(points[0]!, points[1]!) * feetPerPoint, unit: "ft" };
  return null;
}

export function amountsOf(markup: Markup, feetPerPoint: number | null): [string, number, Quantity["unit"]][] {
  const quantity = quantityOf(markup, feetPerPoint);
  if (!quantity || markup.kind === "angle") return [];
  const names = { ft: "Length", sf: "Area", cy: "Volume", ct: "Count", "°": "Angle" } as const;
  if (markup.kind === "area") return [["Area", quantity.value, "sf"], ["Perimeter", polygonPerimeter(markup.points) * feetPerPoint!, "ft"]];
  return [[markup.kind === "perimeter" ? "Perimeter" : names[quantity.unit], quantity.value, quantity.unit]];
}

const decimals = (value: number, digits: number) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatQuantity({ value, unit }: Quantity): string {
  if (unit === "ft") return formatLength(value);
  if (unit === "ct") return String(value);
  if (unit === "°") return `${decimals(value, 1)}°`;
  return `${decimals(value, 2)} ${unit}`;
}

export function measureText(markup: Markup, feetPerPoint: number | null): string {
  const quantity = quantityOf(markup, feetPerPoint);
  if (!quantity) return "Scale Not Set";
  const prefix = markup.kind === "diameter" ? "Ø " : markup.kind === "radius" ? "R " : "";
  return prefix + formatQuantity(quantity);
}

export type Reading = [string, string];

export function readingsOf(markup: Markup, feetPerPoint: number | null): Reading[] {
  const { kind, points } = markup;
  const quantity = quantityOf(markup, feetPerPoint);
  if (!quantity) return [];
  const written = formatQuantity(quantity);
  if (kind === "count") return [["Count", written]];
  if (kind === "angle") return [["Angle", written]];
  if (kind === "length" || kind === "polylength") return [["Length", written]];
  const feet = feetPerPoint!;
  if (kind === "diameter" || kind === "radius") {
    const radius = circleOf(markup)!.radius * feet;
    return [["Radius", formatLength(radius)], ["Diameter", formatLength(radius * 2)], ["Circumference", formatLength(Math.PI * radius * 2)], ["Area", formatQuantity({ value: Math.PI * radius ** 2, unit: "sf" })]];
  }
  const box = boundsOf(points);
  const sides: Reading[] = [["Width", formatLength(box.width * feet)], ["Height", formatLength(box.height * feet)], ["Perimeter", formatLength(polygonPerimeter(points) * feet)]];
  if (kind === "perimeter") return sides;
  const area: Reading = ["Area", formatQuantity({ value: netArea(markup) * feet ** 2, unit: "sf" })];
  if (markup.cutouts?.length) sides.push(["Cutouts", formatQuantity({ value: (polygonArea(points) - netArea(markup)) * feet ** 2, unit: "sf" })]);
  return kind === "area" ? [...sides, area] : [...sides, area, ["Depth", formatLength(markup.depth)], ["Volume", written]];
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
