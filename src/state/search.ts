import type { Rect } from "../engine/geometry";
import { selectionRects } from "../engine/textSelect";
import { createMarkup } from "../markup/types";
import { addMarkups, goToPage } from "./documents";
import { boundsOfMarkup } from "./tools";
import { activeDoc, get, set, styleFor, type SearchHit } from "./store";

const MAX_HITS = 5000;
const CONTEXT = 36;
const CONTEXT_BEFORE = 16;
let run = 0;

type Matching = { wholeWord: boolean; matchCase: boolean };
export type SearchOptions = Matching & { inPages: boolean; inMarkups: boolean; pages: number[] | null };

const clean = (text: string) => text.replace(/\s+/g, " ");
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

export function findIn(text: string, query: string, { wholeWord, matchCase }: Matching): number[] {
  const flat = text.replace(/[\r\n]/g, " ");
  const [hay, needle] = matchCase ? [flat, query] : [flat.toLowerCase(), query.toLowerCase()];
  const found: number[] = [];
  if (!needle || hay.length !== text.length) return found;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    if (!wholeWord || (!isWord(hay[at - 1]) && !isWord(hay[at + needle.length]))) found.push(at);
  }
  return found;
}

export async function search(query: string, options: SearchOptions, progress: (done: number, total: number) => void) {
  const mine = ++run;
  const doc = activeDoc(get());
  set({ hits: [], activeHit: -1 });
  const wanted = query.trim();
  if (!doc || !wanted) return progress(0, 0);
  const pages = options.pages ?? doc.pages.map((_, i) => i + 1);
  const hits: SearchHit[] = [];
  let shown = performance.now();
  for (const [i, page] of pages.entries()) {
    const chars = options.inPages ? await doc.renderer.chars(page) : null;
    if (mine !== run) return;
    for (const markup of options.inMarkups ? doc.present.markups : []) {
      if (markup.page !== page) continue;
      const text = clean([markup.text, markup.comment, markup.label].filter(Boolean).join(" "));
      const at = findIn(text, wanted, options)[0];
      if (at === undefined) continue;
      const end = at + wanted.length;
      hits.push({ page, rects: [boundsOfMarkup(markup)], markup: markup.id, before: `${markup.subject}: ${text.slice(Math.max(0, at - CONTEXT_BEFORE), at)}`, match: text.slice(at, end), after: text.slice(end, end + CONTEXT) });
    }
    if (chars) {
      for (const at of findIn(chars.text, wanted, options)) {
        const end = at + wanted.length;
        const rects: Rect[] = selectionRects(chars, at, end);
        if (!rects.length) continue;
        hits.push({ page, rects, before: clean(chars.text.slice(Math.max(0, at - CONTEXT_BEFORE), at)), match: clean(chars.text.slice(at, end)), after: clean(chars.text.slice(end, end + CONTEXT)) });
      }
    }
    if (performance.now() - shown > 120 || i === pages.length - 1 || hits.length >= MAX_HITS) {
      shown = performance.now();
      set({ hits: [...hits] });
      progress(i + 1, pages.length);
    }
    if (hits.length >= MAX_HITS) return progress(pages.length, pages.length);
  }
}

export function showHit(index: number) {
  const { hits } = get();
  if (!hits.length) return;
  const at = ((index % hits.length) + hits.length) % hits.length;
  const hit = hits[at]!;
  set({ activeHit: at, ...(hit.markup ? { selection: [hit.markup] } : {}) });
  goToPage(hit.page, { rect: hit.rects[0] });
}

export function clearSearch() {
  run++;
  set({ hits: [], activeHit: -1 });
}

export function highlightHits(indexes: number[]) {
  const s = get();
  const style = { ...styleFor(s, "texthighlight"), color: styleFor(s, "highlight").color };
  const chosen = indexes.sort((a, b) => a - b).flatMap((i) => s.hits[i] ?? []).filter((hit) => !hit.markup);
  addMarkups(chosen.map((hit) => ({ ...createMarkup("texthighlight", hit.page, hit.rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y + r.height }]), style, s.settings.author), comment: hit.match })));
}
