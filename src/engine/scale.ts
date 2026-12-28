import { formatLength } from "./units";

export type SheetScale = { feetPerPoint: number; label: string; feetPerPointY?: number; precision?: number };

export const PRECISIONS = [1, 2, 4, 8, 16, 32];

const POINTS_PER_INCH = 72;

const architectural: [string, number][] = [
  ['1/32" = 1\'-0"', 1 / 32],
  ['1/16" = 1\'-0"', 1 / 16],
  ['3/32" = 1\'-0"', 3 / 32],
  ['1/8" = 1\'-0"', 1 / 8],
  ['3/16" = 1\'-0"', 3 / 16],
  ['1/4" = 1\'-0"', 1 / 4],
  ['3/8" = 1\'-0"', 3 / 8],
  ['1/2" = 1\'-0"', 1 / 2],
  ['3/4" = 1\'-0"', 3 / 4],
  ['1" = 1\'-0"', 1],
  ['1 1/2" = 1\'-0"', 1.5],
  ['3" = 1\'-0"', 3],
];

const engineering = [10, 20, 30, 40, 50, 60, 100];

export const PRESETS: SheetScale[] = [
  ...architectural.map(([label, inchesPerFoot]) => ({ label, feetPerPoint: 1 / inchesPerFoot / POINTS_PER_INCH })),
  ...engineering.map((feet) => ({ label: `1" = ${feet}'`, feetPerPoint: feet / POINTS_PER_INCH })),
];

export function calibrated(distancePoints: number, feet: number): SheetScale {
  const feetPerPoint = feet / distancePoints;
  return { feetPerPoint, label: `Calibrated, 1" = ${formatLength(feetPerPoint * POINTS_PER_INCH)}` };
}

export function customScale(paperFeet: number, feet: number): SheetScale {
  return { feetPerPoint: feet / (paperFeet * 12 * POINTS_PER_INCH), label: `${formatLength(paperFeet, 32).replace(/^0'-(0 (?=\d))?/, "")} = ${formatLength(feet)}` };
}

export function resized(scale: SheetScale, grown: number): SheetScale {
  return { ...scale, ...calibrated(grown, scale.feetPerPoint), ...(scale.feetPerPointY ? { feetPerPointY: scale.feetPerPointY / grown } : {}) };
}
