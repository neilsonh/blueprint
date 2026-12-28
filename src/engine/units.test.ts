import { describe, expect, it } from "vitest";
import { formatLength, parseLength } from "./units";
import { calibrated, customScale, PRESETS, resized } from "./scale";
import { constrainOrtho, distance } from "./geometry";

describe("parseLength", () => {
  it.each([
    ["25", 25],
    ["25.5", 25.5],
    ["25'", 25],
    ["25' 6\"", 25.5],
    ["25'-6\"", 25.5],
    ["25'6", 25.5],
    ["25'-6 1/2\"", 25 + 6.5 / 12],
    ["25'-6-1/2\"", 25 + 6.5 / 12],
    ["6\"", 0.5],
    ["1/2\"", 1 / 24],
    ["10’ 3”", 10.25],
    ["10'3''", 10.25],
  ])("%s", (text, feet) => {
    expect(parseLength(text)).toBeCloseTo(feet, 10);
  });

  it.each(["", "abc", "0", "-5", "5/0", "12'x"])("rejects %s", (text) => {
    expect(parseLength(text)).toBeNull();
  });
});

describe("formatLength", () => {
  it.each([
    [25.5, "25'-6\""],
    [10 + 6.5 / 12, "10'-6 1/2\""],
    [0.99999, "1'-0\""],
    [3 / 12 + 3 / 16 / 12, "0'-3 3/16\""],
  ])("%d", (feet, text) => {
    expect(formatLength(feet)).toBe(text);
  });
});

describe("scale", () => {
  it("1/8 inch scale is 8 feet per inch of paper", () => {
    const eighth = PRESETS.find((p) => p.label === '1/8" = 1\'-0"')!;
    expect(eighth.feetPerPoint * 72).toBeCloseTo(8);
  });

  it("calibrates from a known length", () => {
    const s = calibrated(144, 16);
    expect(s.feetPerPoint * 144).toBeCloseTo(16);
    expect(s.label).toBe('Calibrated, 1" = 8\'-0"');
  });
});

describe("custom scale", () => {
  it("reads paper and actual lengths", () => {
    const s = customScale(1 / 12, 20);
    expect(s.feetPerPoint * 72).toBeCloseTo(20);
    expect(s.label).toBe('1" = 20\'-0"');
    expect(customScale(0.125 / 12, 1).label).toBe('1/8" = 1\'-0"');
    expect(customScale(1.5 / 12, 1).label).toBe('1 1/2" = 1\'-0"');
  });

  it("keeps the Y scale and precision when a page is resized", () => {
    expect(resized({ feetPerPoint: 1, feetPerPointY: 2, precision: 4, label: "" }, 2)).toMatchObject({ feetPerPoint: 0.5, feetPerPointY: 1, precision: 4 });
  });
});

describe("geometry", () => {
  it("constrains to the dominant axis", () => {
    expect(constrainOrtho({ x: 0, y: 0 }, { x: 10, y: 3 })).toEqual({ x: 10, y: 0 });
    expect(constrainOrtho({ x: 0, y: 0 }, { x: 2, y: -9 })).toEqual({ x: 0, y: -9 });
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
});
