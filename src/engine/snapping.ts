import { distance, nearestOnSegment, segmentIntersection, type PagePoint } from "./geometry";

export type SnapKind = "endpoint" | "intersection" | "midpoint" | "nearest";
export type Snap = { point: PagePoint; kind: SnapKind };

const MAX_INTERSECTION_CANDIDATES = 120;
const ROW = 100_000;
const YIELD_EVERY = 20_000;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export class SnapIndex {
  readonly count: number;
  private readonly cells = new Map<number, number[]>();
  private readonly segments: Float64Array;
  private readonly cellSize: number;

  constructor(segments: Float64Array, count: number, cellSize = 12) {
    this.segments = segments;
    this.count = count;
    this.cellSize = cellSize;
    for (let i = 0; i < count; i++) this.insert(i);
  }

  static async build(segments: Float64Array, count: number): Promise<SnapIndex> {
    const index = new SnapIndex(segments, 0);
    for (let i = 0; i < count; i++) {
      index.insert(i);
      if (i % YIELD_EVERY === YIELD_EVERY - 1) await pause();
    }
    (index as { count: number }).count = count;
    return index;
  }

  private insert(i: number) {
    const segments = this.segments;
    const cellSize = this.cellSize;
    {
      const x1 = segments[i * 4]!;
      const y1 = segments[i * 4 + 1]!;
      const x2 = segments[i * 4 + 2]!;
      const y2 = segments[i * 4 + 3]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (cellSize / 2)));
      let previous = Number.NaN;
      for (let s = 0; s <= steps; s++) {
        const key = this.key(x1 + ((x2 - x1) * s) / steps, y1 + ((y2 - y1) * s) / steps);
        if (key === previous) continue;
        previous = key;
        const bucket = this.cells.get(key);
        if (!bucket) this.cells.set(key, [i]);
        else if (bucket[bucket.length - 1] !== i) bucket.push(i);
      }
    }
  }

  private key(x: number, y: number) {
    return Math.floor(x / this.cellSize) * ROW + Math.floor(y / this.cellSize);
  }

  find(point: PagePoint, tolerance: number): Snap | null {
    const reach = Math.ceil(tolerance / this.cellSize);
    const cx = Math.floor(point.x / this.cellSize);
    const cy = Math.floor(point.y / this.cellSize);
    const seen = new Set<number>();
    for (let x = cx - reach; x <= cx + reach; x++) {
      for (let y = cy - reach; y <= cy + reach; y++) {
        for (const i of this.cells.get(x * ROW + y) ?? []) seen.add(i);
      }
    }
    const s = this.segments;
    const near: { a: PagePoint; b: PagePoint; d: number; on: PagePoint }[] = [];
    for (const i of seen) {
      const a = { x: s[i * 4]!, y: s[i * 4 + 1]! };
      const b = { x: s[i * 4 + 2]!, y: s[i * 4 + 3]! };
      const on = nearestOnSegment(point, a, b);
      const d = distance(point, on);
      if (d <= tolerance) near.push({ a, b, d, on });
    }
    if (near.length === 0) return null;

    const best = (kind: SnapKind, candidates: PagePoint[]): Snap | null => {
      let found: Snap | null = null;
      let bestDistance = tolerance;
      for (const candidate of candidates) {
        const d = distance(point, candidate);
        if (d <= bestDistance) {
          bestDistance = d;
          found = { point: candidate, kind };
        }
      }
      return found;
    };

    const endpoint = best("endpoint", near.flatMap((n) => [n.a, n.b]));
    if (endpoint) return endpoint;

    near.sort((p, q) => p.d - q.d);
    const close = near.slice(0, MAX_INTERSECTION_CANDIDATES);
    const crossings: PagePoint[] = [];
    for (let i = 0; i < close.length; i++) {
      for (let j = i + 1; j < close.length; j++) {
        const hit = segmentIntersection(close[i]!.a, close[i]!.b, close[j]!.a, close[j]!.b);
        if (hit) crossings.push(hit);
      }
    }
    const intersection = best("intersection", crossings);
    if (intersection) return intersection;

    const midpoint = best("midpoint", near.map((n) => ({ x: (n.a.x + n.b.x) / 2, y: (n.a.y + n.b.y) / 2 })));
    if (midpoint) return midpoint;

    return { point: near[0]!.on, kind: "nearest" };
  }
}
