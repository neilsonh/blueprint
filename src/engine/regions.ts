import type { Rect } from "./geometry";
import type { PageChars } from "./renderer";

type Size = { width: number; height: number };
export type Region = { rect: Rect; page: Size };

const LONGEST = 200;

export function placeRegion({ rect, page }: Region, size: Size): Rect {
  const right = rect.x + rect.width / 2 > page.width / 2;
  const low = rect.y + rect.height / 2 > page.height / 2;
  return { ...rect, x: right ? size.width - (page.width - rect.x) : rect.x, y: low ? size.height - (page.height - rect.y) : rect.y };
}

type Piece = { text: string; left: number; right: number; top: number; bottom: number };

export function textInside(chars: PageChars, area: Rect): string {
  const pieces: Piece[] = [];
  let open: Piece | null = null;
  for (let i = 0; i < chars.text.length; i++) {
    const [x, y, width, height] = [chars.boxes[i * 4]!, chars.boxes[i * 4 + 1]!, chars.boxes[i * 4 + 2]!, chars.boxes[i * 4 + 3]!];
    const [cx, cy] = [x + width / 2, y + height / 2];
    const inside = (width > 0 || height > 0) && cx >= area.x && cx <= area.x + area.width && cy >= area.y && cy <= area.y + area.height;
    if (!inside || /\s/.test(chars.text[i]!)) {
      open = null;
      continue;
    }
    if (!open) pieces.push((open = { text: "", left: x, right: x + width, top: y, bottom: y + height }));
    open.text += chars.text[i]!;
    open.left = Math.min(open.left, x);
    open.right = Math.max(open.right, x + width);
    open.top = Math.min(open.top, y);
    open.bottom = Math.max(open.bottom, y + height);
  }
  const sideways = pieces.some((p) => p.text.length > 1 && p.bottom - p.top > (p.right - p.left) * 1.5);
  const words = sideways ? pieces : inReadingOrder(pieces);
  return words.map((p) => p.text).join(" ").slice(0, LONGEST);
}

function inReadingOrder(pieces: Piece[]): Piece[] {
  const lines: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const first = lines.at(-1)?.[0];
    const middle = (piece.top + piece.bottom) / 2;
    if (first && middle < first.bottom && middle > first.top) lines.at(-1)!.push(piece);
    else lines.push([piece]);
  }
  return lines.flatMap((line) => line.sort((a, b) => a.left - b.left));
}

export const fillPattern = (pattern: string, texts: string[]) => {
  const filled = pattern.replace(/\[Region(\d+)\]/g, (_, n: string) => texts[Number(n) - 1] ?? "");
  return texts.some(Boolean) ? filled.replace(/\s+/g, " ").trim() : "";
};
