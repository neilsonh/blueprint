import type { FontName } from "../markup/types";

export const SPOTS = ["topLeft", "topCenter", "topRight", "bottomLeft", "bottomCenter", "bottomRight"] as const;
export type Spot = (typeof SPOTS)[number];
export type HeaderPages = "all" | "even" | "odd" | "portrait" | "landscape" | "custom";
export type Header = {
  name: string;
  text: Record<Spot, string>;
  font: FontName;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  margins: { top: number; bottom: number; left: number; right: number };
  pages: HeaderPages;
  range: string;
};
export type Facts = { page: number; total: number; label: string; file: string; now: Date; nth: number };

export const TOKENS: [string, string][] = [
  ["Page Number", "[Page]"],
  ["Total Pages", "[Pages]"],
  ["Page Label", "[Label]"],
  ["Date", "[Date]"],
  ["Time", "[Time]"],
  ["Bates Number", "[Bates 000001]"],
  ["File Name", "[File]"],
];

export function fillHeader(text: string, facts: Facts): string {
  return text.replace(/\[(Page|Pages|Label|Date|Time|File|Bates (\d+))\]/g, (_, token: string, bates?: string) => {
    if (bates) return String(Number(bates) + facts.nth).padStart(bates.length, "0");
    if (token === "Page") return String(facts.page);
    if (token === "Pages") return String(facts.total);
    if (token === "Label") return facts.label;
    if (token === "Date") return facts.now.toLocaleDateString("en-US");
    if (token === "Time") return facts.now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return facts.file;
  });
}

export function headerPages(header: Pick<Header, "pages">, sizes: { width: number; height: number }[], custom: number[] | null): number[] {
  const every = sizes.map((_, i) => i + 1);
  const wide = (page: number) => sizes[page - 1]!.width > sizes[page - 1]!.height;
  if (header.pages === "custom") return custom ?? [];
  if (header.pages === "even") return every.filter((page) => page % 2 === 0);
  if (header.pages === "odd") return every.filter((page) => page % 2 === 1);
  if (header.pages === "landscape") return every.filter(wide);
  if (header.pages === "portrait") return every.filter((page) => !wide(page));
  return every;
}

const ASCENT = 0.93;
const DESCENT = 0.22;

export function placeHeader(header: Header, page: { width: number; height: number }, facts: Facts, measure: (text: string) => number) {
  const { top, bottom, left, right } = header.margins;
  return SPOTS.flatMap((spot) => {
    const text = fillHeader(header.text[spot], facts).trim();
    if (!text) return [];
    const width = measure(text);
    const x = spot.endsWith("Left") ? left * 72 : spot.endsWith("Right") ? page.width - right * 72 - width : (page.width - width) / 2;
    const y = spot.startsWith("top") ? top * 72 + header.size * ASCENT : page.height - bottom * 72 - header.size * DESCENT;
    return [{ x, y, text }];
  });
}
