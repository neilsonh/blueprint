import { spin, type PagePoint, type Rect } from "../engine/geometry";
import type { Segment } from "./graphics";
import type { Hatch } from "./types";

export type HatchLines = { d: Segment[]; dash: number[]; width: number; tint?: number };
type Family = { angle: number; gap: number; offset?: number; dash?: [number, number]; start?: number; stagger?: number; width?: number; tint?: number };

const THIN = 0.5;
const UNIT = 9;
const SLANT = UNIT * Math.SQRT2;
const STRIP = SLANT / 2;
const DOT = 1.5;

const strands = (angle: number, offset: number, start: number, stagger: number): Family => ({ angle, gap: STRIP * 2, offset, dash: [STRIP * 3, STRIP], start, stagger });

function dots(tint: number): Family[] {
  const pitch = DOT * Math.sqrt(Math.PI / 2 / tint);
  return [{ angle: 0, gap: pitch / 2, dash: [0.01, pitch], stagger: pitch / 2, width: DOT, tint }];
}

const FAMILIES: Record<Hatch, Family[]> = {
  Brick: [{ angle: 0, gap: UNIT }, { angle: 90, gap: UNIT, dash: [UNIT, UNIT], stagger: UNIT }],
  "Diagonal Brick": [{ angle: -45, gap: SLANT }, { angle: 45, gap: SLANT, dash: [SLANT, SLANT], stagger: SLANT }],
  Horizontal: [{ angle: 0, gap: UNIT }],
  Vertical: [{ angle: 90, gap: UNIT }],
  "Diagonal Down": [{ angle: 45, gap: SLANT }],
  "Diagonal Up": [{ angle: -45, gap: SLANT }],
  Grid: [{ angle: 0, gap: UNIT }, { angle: 90, gap: UNIT }],
  Weave: [strands(-45, 0, STRIP * 3, -STRIP * 2), strands(-45, STRIP, STRIP * 3, -STRIP * 2), strands(45, 0, STRIP, STRIP * 2), strands(45, -STRIP, STRIP, STRIP * 2)],
  "10% Dots": dots(0.1),
  "20% Dots": dots(0.2),
  "30% Dots": dots(0.3),
};

export function hatchLines(name: Hatch, box: Rect, scale: number): HatchLines[] {
  const origin = { x: box.x, y: box.y };
  const corners: PagePoint[] = [origin, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }];
  return (FAMILIES[name] ?? []).map((family) => {
    const [gap, offset] = [family.gap * scale, (family.offset ?? 0) * scale];
    const dash = (family.dash ?? []).map((length) => length * scale);
    const period = dash.reduce((sum, length) => sum + length, 0);
    const flat = corners.map((corner) => spin(corner, origin, -family.angle));
    const [xs, ys] = [flat.map((p) => p.x - origin.x), flat.map((p) => p.y - origin.y)];
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const d: Segment[] = [];
    for (let row = Math.ceil((Math.min(...ys) - offset) / gap); row * gap + offset <= Math.max(...ys); row++) {
      const shift = ((family.start ?? 0) + (row % 2 ? (family.stagger ?? 0) : 0)) * scale;
      const start = period ? Math.floor((left - shift) / period) * period + shift : left;
      const [from, to] = [start, right].map((x) => spin({ x: origin.x + x, y: origin.y + row * gap + offset }, origin, family.angle)) as [PagePoint, PagePoint];
      d.push(["M", [from.x, from.y]], ["L", [to.x, to.y]]);
    }
    return { d, dash, width: family.tint ? DOT * scale : THIN, ...(family.tint ? { tint: family.tint } : {}) };
  });
}

export function hatchInView(d: Segment[], dash: number[], view: Rect): Segment[] {
  const period = dash.reduce((sum, length) => sum + length, 0);
  const out: Segment[] = [];
  for (let i = 0; i + 1 < d.length; i += 2) {
    const [[x, y], [u, v]] = [d[i]![1] as [number, number], d[i + 1]![1] as [number, number]];
    let [from, to] = [0, 1];
    for (const [at, step, low, high] of [[x, u - x, view.x, view.x + view.width], [y, v - y, view.y, view.y + view.height]] as const) {
      if (Math.abs(step) < 1e-9) {
        if (at < low || at > high) to = -1;
        continue;
      }
      const [a, b] = [(low - at) / step, (high - at) / step];
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
    if (from >= to) continue;
    const length = Math.hypot(u - x, v - y);
    const start = period ? (Math.floor((from * length) / period) * period) / length : from;
    out.push(["M", [x + (u - x) * start, y + (v - y) * start]], ["L", [x + (u - x) * to, y + (v - y) * to]]);
  }
  return out;
}
