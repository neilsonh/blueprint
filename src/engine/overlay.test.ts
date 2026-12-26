import { expect, test } from "vitest";
import type { PagePoint } from "./geometry";
import { lineUp } from "./overlay";

const moved = (m: number[], p: PagePoint) => ({ x: m[0]! * p.x + m[2]! * p.y + m[4]!, y: m[1]! * p.x + m[3]! * p.y + m[5]! });
const near = (a: PagePoint, b: PagePoint) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);

test("two matching points line up sheets that are shifted, turned or at another scale", () => {
  const base: [PagePoint, PagePoint] = [{ x: 100, y: 200 }, { x: 900, y: 500 }];
  for (const [scale, angle, dx, dy] of [[1, 0, 30, -12], [2, 0, 5, 5], [0.5, Math.PI / 2, 40, 90]] as const) {
    const back = (p: PagePoint) => ({ x: (p.x * Math.cos(angle) - p.y * Math.sin(angle)) * scale + dx, y: (p.x * Math.sin(angle) + p.y * Math.cos(angle)) * scale + dy });
    const sheet: [PagePoint, PagePoint] = [back(base[0]), back(base[1])];
    const matrix = lineUp(base, sheet)!;
    near(moved(matrix, sheet[0]), base[0]);
    near(moved(matrix, sheet[1]), base[1]);
  }
});

test("a slightly missed click doesn't stretch or turn the sheet", () => {
  const matrix = lineUp([{ x: 0, y: 0 }, { x: 1000, y: 0 }], [{ x: 10, y: 5 }, { x: 1011, y: 6 }])!;
  expect(matrix.slice(0, 4)).toEqual([1, 0, -0, 1]);
  expect(lineUp([{ x: 0, y: 0 }, { x: 0, y: 0 }], [{ x: 10, y: 5 }, { x: 11, y: 6 }])).toBeNull();
});
