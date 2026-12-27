export const NUMBER_STYLES = [["none", "None"], ["decimal", "1, 2, 3"], ["roman", "i, ii, iii"], ["ROMAN", "I, II, III"], ["alpha", "a, b, c"], ["ALPHA", "A, B, C"]] as const;
export type NumberStyle = (typeof NUMBER_STYLES)[number][0];

const ROMAN: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];

function roman(value: number): string {
  let [left, out] = [value, ""];
  for (const [size, letters] of ROMAN) for (; left >= size; left -= size) out += letters;
  return out;
}

const alpha = (value: number) => String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));

export function numberOf(style: NumberStyle, value: number): string {
  if (style === "none") return "";
  if (style === "decimal") return String(value);
  const lower = style.toLowerCase() === "roman" ? roman(value) : alpha(value);
  return style === style.toUpperCase() ? lower.toUpperCase() : lower;
}

export const numberPages = (pages: number[], style: NumberStyle, prefix: string, start: number) => new Map(pages.map((page, i) => [page, prefix + numberOf(style, start + i) || String(page)]));
