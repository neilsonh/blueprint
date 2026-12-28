import { spin, type PagePoint, type Rect } from "../engine/geometry";
import type { Segment } from "./graphics";
import type { Hatch } from "./types";

export type HatchLines = { d: Segment[]; dash: number[]; width: number };
type Family = { angle: number; gap: number; dash?: [number, number]; stagger?: number; width?: number };

const THIN = 0.5;
const FAMILIES: Record<Hatch, Family[]> = {
  Horizontal: [{ angle: 0, gap: 10 }],
  Vertical: [{ angle: 90, gap: 10 }],
  Grid: [{ angle: 0, gap: 12 }, { angle: 90, gap: 12 }],
  "Diagonal Up": [{ angle: -45, gap: 9 }],
  "Diagonal Down": [{ angle: 45, gap: 9 }],
  Crosshatch: [{ angle: -45, gap: 12 }, { angle: 45, gap: 12 }],
  Brick: [{ angle: 0, gap: 9 }, { angle: 90, gap: 12, dash: [9, 9], stagger: 9 }],
  Dashes: [{ angle: 0, gap: 8, dash: [10, 8], stagger: 9 }],
  Dots: [{ angle: 0, gap: 8, dash: [0.01, 8], stagger: 4, width: 1.2 }],
};

export function hatchLines(name: Hatch, box: Rect, scale: number): HatchLines[] {
  const origin = { x: box.x, y: box.y };
  const corners: PagePoint[] = [origin, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }];
  return FAMILIES[name].map((family) => {
    const gap = family.gap * scale;
    const dash = (family.dash ?? []).map((length) => length * scale);
    const period = dash.reduce((sum, length) => sum + length, 0);
    const flat = corners.map((corner) => spin(corner, origin, -family.angle));
    const [xs, ys] = [flat.map((p) => p.x - origin.x), flat.map((p) => p.y - origin.y)];
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const d: Segment[] = [];
    for (let row = Math.ceil(Math.min(...ys) / gap); row * gap <= Math.max(...ys); row++) {
      const shift = row % 2 ? (family.stagger ?? 0) * scale : 0;
      const start = period ? Math.floor((left - shift) / period) * period + shift : left;
      const [from, to] = [start, right].map((x) => spin({ x: origin.x + x, y: origin.y + row * gap }, origin, family.angle)) as [PagePoint, PagePoint];
      d.push(["M", [from.x, from.y]], ["L", [to.x, to.y]]);
    }
    return { d, dash, width: family.width ?? THIN };
  });
}
