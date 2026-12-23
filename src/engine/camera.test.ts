import { describe, expect, it } from "vitest";
import { fit, pan, toPage, toScreen, zoomAt, MAX_ZOOM, MIN_ZOOM } from "./camera";

describe("camera", () => {
  it("fits a sheet centered in the view", () => {
    const c = fit({ width: 2592, height: 1728 }, { width: 1200, height: 900 }, 0);
    expect(c.zoom).toBeCloseTo(1200 / 2592);
    expect(c.x).toBeCloseTo(0);
    expect(c.y).toBeCloseTo((900 - 1728 * c.zoom) / 2);
  });

  it("keeps the point under the cursor fixed while zooming", () => {
    const c = { zoom: 0.5, x: 40, y: -30 };
    const before = toPage(c, 613, 271);
    const after = toPage(zoomAt(c, 3.7, 613, 271), 613, 271);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("clamps zoom", () => {
    expect(zoomAt({ zoom: 1, x: 0, y: 0 }, 1e6, 0, 0).zoom).toBe(MAX_ZOOM);
    expect(zoomAt({ zoom: 1, x: 0, y: 0 }, 1e-6, 0, 0).zoom).toBe(MIN_ZOOM);
  });

  it("converts between page and screen", () => {
    const c = { zoom: 2.5, x: -100, y: 40 };
    const p = toPage(c, 300, 200);
    expect(toScreen(c, p)).toEqual({ x: 300, y: 200 });
  });

  it("pans by screen pixels", () => {
    expect(pan({ zoom: 2, x: 10, y: 20 }, 5, -7)).toEqual({ zoom: 2, x: 15, y: 13 });
  });
});
