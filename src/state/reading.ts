import { hasText, readersFor, TextReader, withoutKnown, type FoundWord } from "../engine/ocr";
import { fillPattern, placeRegion, textInside, type Region } from "../engine/regions";
import { changeMarks } from "./bookmarks";
import { changePages, setLabels } from "./documents";
import { activeDoc, get, set, type Doc, type LabelPlan } from "./store";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const still = (doc: Doc) => {
  const now = activeDoc(get());
  return now?.id === doc.id && now.revision === doc.revision;
};

export type ReadingJob = { done: Promise<void>; cancel: () => void };

export function readText(pages: number[], skipRead: boolean, progress: (done: number) => void): ReadingJob {
  const reader = new TextReader();
  let cancelled = false;
  const run = async () => {
    const doc = activeDoc(get());
    if (!doc) return;
    const read: { page: number; words: FoundWord[] }[] = [];
    let [skipped, done] = [0, 0];
    const todo: number[] = [];
    for (const page of pages) {
      if (skipRead && hasText(await doc.renderer.chars(page))) progress((skipped++, ++done));
      else todo.push(page);
      if (cancelled) return;
    }
    if (todo.length) {
      const readers = readersFor(navigator.hardwareConcurrency || 4);
      await reader.start(readers);
      const next = todo.values();
      await Promise.all(
        Array.from({ length: Math.min(readers, todo.length) }, async () => {
          for (const page of next) {
            if (cancelled) return;
            const words = withoutKnown(await reader.read(doc.renderer, page, doc.pages[page - 1]!), await doc.renderer.chars(page));
            if (words.length) read.push({ page, words });
            progress(++done);
          }
        }),
      );
    }
    if (cancelled || !still(doc)) return;
    if (read.length) await changePages({ kind: "ocr", read: read.sort((a, b) => a.page - b.page) });
    if (get().notice) return;
    const found = read.length ? `Added searchable text to ${plural(read.length, "page")}.` : todo.length ? "No new text was found." : "";
    set({ notice: [found, skipped ? `${plural(skipped, "page")} already had text.` : ""].filter(Boolean).join(" ") });
  };
  const done = run()
    .catch((error: unknown) => {
      if (!cancelled) throw error;
    })
    .finally(() => reader.stop());
  return {
    done,
    cancel: () => {
      cancelled = true;
      reader.stop();
    },
  };
}

export async function regionLabel(doc: Doc, page: number, regions: Region[], pattern: string): Promise<string> {
  const chars = await doc.renderer.chars(page);
  return chars ? fillPattern(pattern, regions.map((region) => textInside(chars, placeRegion(region, doc.pages[page - 1]!)))) : "";
}

export const bookmarkLabels = (doc: Doc) => {
  const names = new Map<number, string>();
  for (const { page, title } of doc.bookmarks) if (page && title.trim() && !names.has(page)) names.set(page, title.trim());
  return names;
};

export async function createLabels(plan: LabelPlan, pages: number[]) {
  const doc = activeDoc(get());
  if (!doc) return;
  const names = new Map<number, string>();
  const marks = bookmarkLabels(doc);
  const what = plan.making === "labels" ? "label" : "bookmark";
  let shown = performance.now();
  for (const [i, page] of pages.entries()) {
    const name = plan.from === "bookmarks" ? marks.get(page) : plan.from === "labels" ? doc.pages[page - 1]!.label : await regionLabel(doc, page, plan.regions, plan.pattern);
    if (!still(doc)) return void set({ busy: null });
    if (name) names.set(page, name);
    if (performance.now() - shown > 200) {
      shown = performance.now();
      set({ busy: `Reading page names… ${i + 1} of ${pages.length}` });
    }
  }
  set({ busy: null });
  if (plan.making === "labels") setLabels(names);
  else if (names.size) changeMarks((now) => [...now, ...[...names].map(([page, title]) => ({ title, page, level: 0, source: null }))]);
  const missed = pages.length - names.size;
  if (!missed) return;
  const why = plan.from === "bookmarks" ? "had no bookmark" : "had no text in that box";
  const hint = plan.from === "region" ? " If the pages are scans, run OCR first." : "";
  set({ notice: `${plural(missed, "page")} ${why}, so ${what === "bookmark" ? `${missed === 1 ? "it" : "they"} got no bookmark` : `${missed === 1 ? "its label" : "those labels"} stayed the same`}.${hint}` });
}
