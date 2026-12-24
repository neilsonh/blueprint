export type PrintArea = { dpiX: number; dpiY: number; paperWidth: number; paperHeight: number; left: number; top: number; width: number; height: number };
export type Ink = "mono" | "gray" | "color" | "jpeg";
export type Sizing = "fit" | "actual" | number;
export type Placement = { x: number; y: number; width: number; height: number; scale: number };
export type Strip = { fullWidth: number; fullHeight: number; offsetX: number; offsetY: number; columns: number; rows: number; x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };

const POINTS = 72;
const FINEST = 600;
const FINEST_LARGE_COLOR = 300;
const LARGE = 17 * 22 * POINTS * POINTS;
const STRIP_ROWS = 1024;
const CRISP = 400;
const PALE = 232;
const DARK = 24;
const TINTED = 8;
const MOSTLY_SOLID = 0.25;

export function place(page: Size, area: PrintArea, sizing: Sizing): Placement {
  const [w, h] = [(page.width / POINTS) * area.dpiX, (page.height / POINTS) * area.dpiY];
  const scale = sizing === "fit" ? Math.min(area.width / w, area.height / h) : sizing === "actual" ? 1 : sizing;
  const [width, height] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  return { x: Math.round((area.paperWidth - width) / 2) - area.left, y: Math.round((area.paperHeight - height) / 2) - area.top, width, height, scale };
}

export const isLandscape = (page: Size) => page.width > page.height + 1;

export function stripsOf(at: Placement, area: PrintArea, ink: "mono" | "gray" | "color"): Strip[] {
  const paper = ((area.width / area.dpiX) * area.height * POINTS * POINTS) / area.dpiY;
  const finest = ink === "color" && paper > LARGE ? FINEST_LARGE_COLOR : FINEST;
  const [stepX, stepY] = [Math.ceil(area.dpiX / finest), Math.ceil(area.dpiY / finest)];
  const [left, top] = [Math.max(0, at.x), Math.max(0, at.y)];
  const columns = Math.floor((Math.min(area.width, at.x + at.width) - left) / stepX);
  const total = Math.floor((Math.min(area.height, at.y + at.height) - top) / stepY);
  if (columns < 1 || total < 1) return [];
  const [fullWidth, fullHeight] = [Math.max(1, Math.round(at.width / stepX)), Math.max(1, Math.round(at.height / stepY))];
  return Array.from({ length: Math.ceil(total / STRIP_ROWS) }, (_, i) => {
    const from = i * STRIP_ROWS;
    const rows = Math.min(STRIP_ROWS, total - from);
    return { fullWidth, fullHeight, offsetX: Math.round((left - at.x) / stepX), offsetY: Math.round((top - at.y) / stepY) + from, columns, rows, x: left, y: top + from * stepY, width: columns * stepX, height: rows * stepY };
  });
}

const light = (pixels: Uint8Array | Uint8ClampedArray, i: number) => (299 * pixels[i]! + 587 * pixels[i + 1]! + 114 * pixels[i + 2]!) / 1000;

export function inkOf(pixels: Uint8Array | Uint8ClampedArray, color: boolean, dpi: number): "mono" | "gray" | "color" {
  let middle = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (color && (Math.abs(pixels[i]! - pixels[i + 1]!) > TINTED || Math.abs(pixels[i + 1]! - pixels[i + 2]!) > TINTED)) return "color";
    const level = light(pixels, i);
    if (level >= DARK && level < PALE) middle++;
  }
  return dpi >= CRISP && middle * 4 < pixels.length * MOSTLY_SOLID ? "mono" : "gray";
}

const DOTS = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];

export function pack(pixels: Uint8Array | Uint8ClampedArray, columns: number, rows: number, ink: "mono" | "gray" | "color", firstRow: number): Uint8Array<ArrayBuffer> {
  const bits = ink === "mono" ? 1 : ink === "gray" ? 8 : 24;
  const stride = Math.ceil((columns * bits) / 32) * 4;
  const out = new Uint8Array(stride * rows);
  for (let y = 0; y < rows; y++) {
    const to = (rows - 1 - y) * stride;
    const dots = ((firstRow + y) % 8) * 8;
    for (let x = 0, i = y * columns * 4; x < columns; x++, i += 4) {
      if (ink === "color") {
        out[to + x * 3] = pixels[i + 2]!;
        out[to + x * 3 + 1] = pixels[i + 1]!;
        out[to + x * 3 + 2] = pixels[i]!;
      } else if (ink === "gray") out[to + x] = light(pixels, i);
      else if ((light(pixels, i) * 64) / 255 > DOTS[dots + (x % 8)]!) out[to + (x >> 3)]! |= 0x80 >> (x % 8);
    }
  }
  return out;
}
