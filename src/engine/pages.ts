export function parsePages(text: string, total: number): number[] | null {
  const pages = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) return null;
    const [from, to] = [Number(match[1]), Number(match[2] ?? match[1])];
    if (from < 1 || to < from || to > total) return null;
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

export function findPage(pages: { label: string }[], text: string): number | null {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  const exact = pages.findIndex((page) => page.label.toLowerCase() === wanted);
  if (exact >= 0) return exact + 1;
  const number = Number(wanted);
  if (Number.isInteger(number) && number >= 1 && number <= pages.length) return number;
  return pages.findIndex((page) => page.label.toLowerCase().startsWith(wanted)) + 1 || null;
}

export function webAddress(text: string): string | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  const full = /^(https?:\/\/|mailto:)/i.test(typed) ? typed : /^[^/@]+@[^/@]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`;
  try {
    const url = new URL(full);
    return url.protocol === "mailto:" || url.hostname.includes(".") || url.hostname === "localhost" ? url.href : null;
  } catch {
    return null;
  }
}
