import type { Matrix } from "../bridge";
import type { PagePoint } from "./geometry";

export const UNMOVED: Matrix = [1, 0, 0, 1, 0, 0];
const SAME_SCALE = 0.003;
const SAME_ANGLE = 0.002;

export function lineUp(base: [PagePoint, PagePoint], sheet: [PagePoint, PagePoint]): Matrix | null {
  const [b, s] = [base, sheet].map(([from, to]) => ({ x: to.x - from.x, y: to.y - from.y })) as [PagePoint, PagePoint];
  const [far, near] = [Math.hypot(b.x, b.y), Math.hypot(s.x, s.y)];
  if (far < 1 || near < 1) return null;
  const raw = Math.atan2(s.x * b.y - s.y * b.x, s.x * b.x + s.y * b.y);
  const scale = Math.abs(far / near - 1) < SAME_SCALE ? 1 : far / near;
  const angle = Math.abs(raw) < SAME_ANGLE ? 0 : raw;
  const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  const middle = ([from, to]: [PagePoint, PagePoint]) => ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  const [to, from] = [middle(base), middle(sheet)];
  return [cos, sin, -sin, cos, to.x - cos * from.x + sin * from.y, to.y - sin * from.x - cos * from.y];
}
