import { boundsOf, centroid, distance, distanceToPolyline, pointInPolygon, polygonArea, segmentIntersection, type PagePoint } from "../engine/geometry";
import type { Cutout, Markup } from "./types";

const ROUND_SIDES = 72;
const TOUCHING = 0.05;

export function ellipseCutout(a: PagePoint, b: PagePoint): Cutout {
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { round: true, points: [center, { x: Math.max(a.x, b.x), y: center.y }, { x: center.x, y: Math.max(a.y, b.y) }] };
}

export function outlineOf({ round, points }: Cutout): PagePoint[] {
  if (!round) return points;
  const [center, u, v] = points as [PagePoint, PagePoint, PagePoint];
  return Array.from({ length: ROUND_SIDES }, (_, i) => {
    const angle = (i / ROUND_SIDES) * Math.PI * 2;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return { x: center.x + (u.x - center.x) * cos + (v.x - center.x) * sin, y: center.y + (u.y - center.y) * cos + (v.y - center.y) * sin };
  });
}

export function cutoutArea({ round, points }: Cutout): number {
  if (!round) return polygonArea(points);
  const [center, u, v] = points as [PagePoint, PagePoint, PagePoint];
  return Math.PI * Math.abs((u.x - center.x) * (v.y - center.y) - (u.y - center.y) * (v.x - center.x));
}

export const netArea = (markup: Markup) => polygonArea(markup.points) - (markup.cutouts ?? []).reduce((total, cutout) => total + cutoutArea(cutout), 0);

function moments(ring: PagePoint[], origin: PagePoint): [number, number, number] {
  let [area, x, y] = [0, 0, 0];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const [a, b, c, d] = [p.x - origin.x, p.y - origin.y, q.x - origin.x, q.y - origin.y];
    const cross = a * d - c * b;
    area += cross / 2;
    x += ((a + c) * cross) / 6;
    y += ((b + d) * cross) / 6;
  });
  return area < 0 ? [-area, -x, -y] : [area, x, y];
}

export function areaCenter(markup: Markup): PagePoint {
  const origin = markup.points[0]!;
  const [area, x, y] = (markup.cutouts ?? []).reduce((left, cutout) => {
    const gone = moments(outlineOf(cutout), origin);
    return [left[0] - gone[0], left[1] - gone[1], left[2] - gone[2]] as [number, number, number];
  }, moments(markup.points, origin));
  return area > 1e-6 ? { x: origin.x + x / area, y: origin.y + y / area } : centroid(markup.points);
}

export function moveCutout(cutout: Cutout, index: number, to: PagePoint): Cutout {
  const points = [...cutout.points];
  if (cutout.round && index === 0) {
    const [dx, dy] = [to.x - points[0]!.x, to.y - points[0]!.y];
    return { ...cutout, points: points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  }
  if (cutout.round) {
    const [center, old] = [points[0]!, points[index]!];
    const reach = distance(center, old) || 1;
    const along = Math.max(1, Math.abs((to.x - center.x) * (old.x - center.x) + (to.y - center.y) * (old.y - center.y)) / reach);
    points[index] = { x: center.x + ((old.x - center.x) / reach) * along, y: center.y + ((old.y - center.y) / reach) * along };
  } else points[index] = to;
  return { ...cutout, points };
}

const edges = (ring: PagePoint[]) => ring.map((p, i): [PagePoint, PagePoint] => [p, ring[(i + 1) % ring.length]!]);
const near = (p: PagePoint, ring: PagePoint[]) => distanceToPolyline(p, ring, true) <= TOUCHING;

function crosses(one: PagePoint[], other: PagePoint[]): boolean {
  return edges(one).some(([a, b]) =>
    edges(other).some(([c, d]) => {
      const at = segmentIntersection(a, b, c, d);
      return at !== null && [a, b].every((p) => !near(p, other) || distance(p, at) > TOUCHING * 4) && [c, d].every((p) => !near(p, one) || distance(p, at) > TOUCHING * 4);
    }),
  );
}

const probes = (ring: PagePoint[]) => edges(ring).flatMap(([a, b]) => [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]);

const within = (inner: PagePoint[], outer: PagePoint[]) => probes(inner).every((p) => pointInPolygon(p, outer) || near(p, outer)) && !crosses(inner, outer);

function apart(one: PagePoint[], other: PagePoint[]): boolean {
  const [a, b] = [boundsOf(one), boundsOf(other)];
  if (a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height) return true;
  const inside = (ring: PagePoint[], around: PagePoint[]) => [...probes(ring), centroid(ring)].some((p) => pointInPolygon(p, around) && !near(p, around));
  return !crosses(one, other) && !inside(one, other) && !inside(other, one);
}

export function cutoutsFit(markup: Markup): boolean {
  const rings = (markup.cutouts ?? []).map(outlineOf);
  return rings.every((ring, i) => polygonArea(ring) > 0 && within(ring, markup.points) && rings.slice(i + 1).every((other) => apart(ring, other)));
}

export const cutoutAt = (markup: Markup, point: PagePoint): number => (markup.cutouts ?? []).findIndex((cutout) => pointInPolygon(point, outlineOf(cutout)));
