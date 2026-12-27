import type { Bookmark } from "../bridge";
import { record } from "./documents";
import { activeDoc, activePage, get, set } from "./store";

export function branchEnd(marks: Bookmark[], index: number): number {
  const { level } = marks[index]!;
  let end = index + 1;
  while (end < marks.length && marks[end]!.level > level) end++;
  return end;
}

export type Where = "before" | "after" | "child";

export function placed(marks: Bookmark[], beside: number, where: Where, made: Bookmark): Bookmark[] {
  if (beside < 0) return [...marks, { ...made, level: 0 }];
  const at = where === "before" ? beside : branchEnd(marks, beside);
  return [...marks.slice(0, at), { ...made, level: marks[beside]!.level + (where === "child" ? 1 : 0) }, ...marks.slice(at)];
}

export const without = (marks: Bookmark[], index: number): Bookmark[] => [...marks.slice(0, index), ...marks.slice(branchEnd(marks, index))];

export function levelsAt(marks: Bookmark[], gap: number, above: number): [number, number] {
  return [marks[gap]?.level ?? 0, above < 0 ? 0 : Math.max(marks[above]!.level + 1, marks[gap]?.level ?? 0)];
}

export function moved(marks: Bookmark[], from: number, gap: number, level: number): Bookmark[] {
  const end = branchEnd(marks, from);
  if (gap > from && gap < end) return marks;
  const by = level - marks[from]!.level;
  const branch = marks.slice(from, end).map((mark) => (by ? { ...mark, level: mark.level + by } : mark));
  const rest = [...marks.slice(0, from), ...marks.slice(end)];
  const at = gap >= end ? gap - branch.length : gap;
  if ((at === from && !by) || at < 0) return marks;
  return [...rest.slice(0, at), ...branch, ...rest.slice(at)];
}

export function changeMarks(change: (marks: Bookmark[]) => Bookmark[]) {
  const doc = activeDoc(get());
  if (!doc) return;
  const next = change(doc.bookmarks);
  if (next !== doc.bookmarks) record((snapshot) => ({ ...snapshot, bookmarks: next }));
}

export function swapMark(old: Bookmark, change: Partial<Bookmark>) {
  const next = { ...old, ...change };
  changeMarks((marks) => marks.map((mark) => (mark === old ? next : mark)));
  if (get().pickedMark === old) set({ pickedMark: next });
  return next;
}

export function addMark(where: Where = "after") {
  const doc = activeDoc(get());
  if (!doc?.info) return;
  const page = activePage(get());
  const made: Bookmark = { title: doc.pages[page - 1]!.label, page, level: 0, source: null };
  const beside = get().pickedMark ? doc.bookmarks.indexOf(get().pickedMark!) : -1;
  const next = placed(doc.bookmarks, beside, where, made);
  changeMarks(() => next);
  const added = next[beside < 0 ? next.length - 1 : where === "before" ? beside : branchEnd(doc.bookmarks, beside)]!;
  set({ pickedMark: added, namingMark: added });
}

export function removeMark() {
  const { pickedMark } = get();
  const index = pickedMark ? (activeDoc(get())?.bookmarks.indexOf(pickedMark) ?? -1) : -1;
  if (index < 0) return;
  changeMarks((marks) => without(marks, index));
  set({ pickedMark: activeDoc(get())?.bookmarks[Math.max(0, index - 1)] ?? null });
}
