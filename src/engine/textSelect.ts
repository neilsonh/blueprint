import type { PagePoint, Rect } from "./geometry";
import type { PageChars } from "./renderer";


const VERTICAL_WEIGHT = 3;

const boxAt = (chars: PageChars, i: number) => ({ x: chars.boxes[i * 4]!, y: chars.boxes[i * 4 + 1]!, width: chars.boxes[i * 4 + 2]!, height: chars.boxes[i * 4 + 3]! });
const drawn = (chars: PageChars, i: number) => chars.boxes[i * 4 + 2]! > 0 || chars.boxes[i * 4 + 3]! > 0;

export function caretAt(chars: PageChars, point: PagePoint, reach: number): number | null {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < chars.text.length; i++) {
    if (!drawn(chars, i)) continue;
    const box = boxAt(chars, i);
    const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.width));
    const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.height));
    const score = dx + dy * VERTICAL_WEIGHT;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best < 0 || bestScore > reach) return null;
  const box = boxAt(chars, best);
  return point.x > box.x + box.width / 2 ? best + 1 : best;
}

export function selectionRects(chars: PageChars, from: number, to: number): Rect[] {
  const rects: Rect[] = [];
  let line: Rect | null = null;
  for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
    if (!drawn(chars, i)) continue;
    const box = boxAt(chars, i);
    const sameLine = line && Math.abs(box.y + box.height / 2 - (line.y + line.height / 2)) <= Math.max(box.height, line.height) / 2 && box.x >= line.x - box.width;
    if (line && sameLine) {
      const right = Math.max(line.x + line.width, box.x + box.width);
      const bottom = Math.max(line.y + line.height, box.y + box.height);
      line.x = Math.min(line.x, box.x);
      line.y = Math.min(line.y, box.y);
      line.width = right - line.x;
      line.height = bottom - line.y;
    } else {
      line = { ...box };
      rects.push(line);
    }
  }
  return rects;
}

export function selectionText(chars: PageChars, from: number, to: number): string {
  return chars.text
    .slice(Math.min(from, to), Math.max(from, to))
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function wordAround(chars: PageChars, caret: number): [number, number] {
  const isWord = (i: number) => i >= 0 && i < chars.text.length && !/\s/.test(chars.text[i]!);
  let from = isWord(caret) ? caret : caret - 1;
  if (!isWord(from)) return [caret, caret];
  let to = from + 1;
  while (isWord(from - 1)) from--;
  while (isWord(to)) to++;
  return [from, to];
}
