import { backend, choosePdf, choosePdfs, chooseTarget, quit, type Edits, type Handle, type OverlayLayer, type PageOp, type Rescued } from "../bridge";
import type { Rect } from "../engine/geometry";
import { PageRenderer } from "../engine/renderer";
import type { SheetScale } from "../engine/scale";
import { fromPdf, toPdf, toPdfDate } from "../markup/pdf";
import { keepPicture, pictureOf } from "../markup/pictures";
import { NEEDS_SCALE, type Markup, type Reply } from "../markup/types";
import { readCamera } from "./cameras";
import { inLine, keepNow, settled, type SavedState } from "./recovery";
import { restartUpdated } from "./updates";
import { activeDoc, changeDoc, emptyPane, fail, get, isDirty, set, setSettings, type Doc, type Snapshot } from "./store";

const HISTORY = 200;
const RECENTS = 20;
const BLANK: Snapshot = { markups: [], scales: {}, labels: null, bookmarks: null };

let keys = 0;
export const nextKey = () => ++keys;

async function inspect(id: number) {
  const info = await backend.inspect(id);
  const doc = get().docs.find((d) => d.id === id);
  if (!doc) return;
  const markups = info.annotations.flatMap((note) => fromPdf(note, info.pages[note.page - 1]!) ?? []);
  const scales: Record<number, SheetScale | null> = {};
  info.pages.forEach((page, i) => page.scale && (scales[i + 1] = page.scale));
  const loaded: Snapshot = { markups, scales, labels: null, bookmarks: null };
  changeDoc(id, { info, bookmarks: info.bookmarks, present: loaded, saved: loaded, past: [], future: [] });
  if (get().markupsHidden) hideNatives(get().docs.find((d) => d.id === id)!);
  for (const { picture, source } of markups) {
    if (picture && source !== null && !pictureOf(picture)) await backend.picture(id, source).then((data) => keepPicture(picture, data)).catch(() => {});
  }
}

export async function openPath(path: string) {
  const already = get().docs.find((doc) => doc.path === path);
  if (already) return showDoc(already.id);
  set({ busy: "Opening…", notice: null });
  let opened: number | null = null;
  try {
    const handle = await backend.open(path);
    opened = handle.id;
    await show(handle);
    setSettings({ recents: [path, ...get().settings.recents.filter((p) => p !== path)].slice(0, RECENTS) });
    await inspect(handle.id);
  } catch (error) {
    if (opened !== null && !get().docs.some((doc) => doc.id === opened)) void backend.close(opened);
    fail(error);
  }
}

async function drawn(id: number) {
  const renderer = new PageRenderer();
  try {
    return { renderer, pages: await renderer.open(await backend.bytes(id)) };
  } catch (error) {
    renderer.stop();
    throw error;
  }
}

async function show(handle: Handle) {
  const { renderer, pages } = await drawn(handle.id);
  const doc: Doc = { ...handle, pages, fileLabels: pages.map((page) => page.label), renderer, info: null, bookmarks: [], present: BLANK, saved: BLANK, past: [], future: [], altered: false, page: 1, revision: 0 };
  set((s) => ({ docs: [...s.docs, doc], busy: null }));
  showDoc(handle.id);
}

async function recoverOne({ key, path }: Rescued) {
  const open = get().docs.find((doc) => doc.path === path && !isDirty(doc));
  if (open) dropDoc(open.id);
  const { handle, state, pictures } = await backend.recover(key);
  const { snapshot, altered, page } = JSON.parse(state) as SavedState;
  for (const [id, data] of Object.entries(pictures)) await keepPicture(id, data).catch(() => {});
  for (const { picture, source } of snapshot.markups) if (picture && source !== null && !pictureOf(picture)) await backend.picture(handle.id, source).then((data) => keepPicture(picture, data)).catch(() => {});
  await show(handle);
  await inspect(handle.id);
  const doc = get().docs.find((one) => one.id === handle.id);
  if (!doc?.info) throw new Error(`${handle.name} couldn't be recovered.`);
  showNatives(doc, snapshot);
  changeDoc(doc.id, { past: [doc.present], present: snapshot, altered, pages: labeled(doc, snapshot), bookmarks: marksOf(doc, snapshot) });
  goToPage(page);
  await keepNow(doc.id);
  await backend.discard(key);
}

export async function recoverFiles(files: Rescued[], removed: Rescued[]) {
  set({ busy: "Recovering…", notice: null });
  let failed: unknown = null;
  for (const file of removed) await backend.discard(file.key).catch((error: unknown) => (failed = error));
  for (const file of files) await recoverOne(file).catch((error: unknown) => (failed = error));
  if (failed) fail(failed);
  else set({ busy: null });
}

let opening = Promise.resolve();

export function openPaths(paths: string[]): Promise<void> {
  opening = opening.then(async () => {
    for (const path of paths) await openPath(path);
  });
  return opening;
}

export async function openDialog() {
  await openPaths(await choosePdfs());
}

export function showDoc(id: number) {
  const s = get();
  const doc = s.docs.find((d) => d.id === id);
  if (!doc || s.panes[s.focused]?.docId === id) return;
  finishEditing();
  set({
    panes: s.panes.map((pane, i) => (i === s.focused ? { docId: id, page: doc.page, back: [], forward: [] } : pane)),
    selection: [],
    pickedPages: [],
    draft: null,
    preview: null,
    textRects: null,
    hits: [],
    activeHit: -1,
    focus: s.focus.map((focus, i) => (i === s.focused ? null : focus)),
  });
}

export function focusPane(index: number) {
  if (get().focused === index) return;
  finishEditing();
  set({ focused: index, pickedPages: [], selection: [], draft: null, preview: null, textRects: null, hits: [], activeHit: -1 });
}

export function setSplit(split: "none" | "vertical" | "horizontal") {
  const s = get();
  const current = s.panes[s.focused]!;
  if (split === "none") set({ split, panes: [current], focused: 0, focus: [null, null], draft: null });
  else set({ split, panes: s.panes.length === 2 ? s.panes : [current, { ...current, back: [], forward: [] }], draft: null });
}

export function goToPage(page: number, options: { rect?: Rect; remember?: boolean } = {}) {
  const s = get();
  const doc = activeDoc(s);
  if (!doc) return;
  const target = Math.min(doc.pages.length, Math.max(1, Math.round(page)));
  const pane = s.panes[s.focused]!;
  const moved = target !== pane.page;
  if (!moved && !options.rect) return;
  if (moved) finishEditing();
  const back = options.remember === false ? pane.back : [...pane.back.slice(-49), { page: pane.page, camera: readCamera(s.focused) }];
  set({
    panes: s.panes.map((p, i) => (i === s.focused ? { ...p, page: target, back, forward: options.remember === false ? p.forward : [] } : p)),
    focus: s.focus.map((focus, i) => (i === s.focused ? (options.rect ? { rect: options.rect, camera: null, key: nextKey() } : null) : focus)),
    docs: s.docs.map((d) => (d.id === doc.id ? { ...d, page: target } : d)),
    ...(moved ? { draft: null, preview: null, textRects: null, selection: [], snapped: null } : {}),
  });
}

export function travel(direction: "back" | "forward") {
  const s = get();
  const pane = s.panes[s.focused]!;
  const from = pane[direction];
  const place = from[from.length - 1];
  if (!place) return;
  const other = direction === "back" ? "forward" : "back";
  const here = { page: pane.page, camera: readCamera(s.focused) };
  set({ panes: s.panes.map((p, i) => (i === s.focused ? { ...p, page: place.page, [direction]: from.slice(0, -1), [other]: [...p[other], here] } : p)), selection: [], draft: null, focus: s.focus.map((focus, i) => (i === s.focused ? { rect: null, camera: place.camera, key: nextKey() } : focus)) });
}

let commitText: (() => void) | null = null;
export const onFinishEditing = (handler: (() => void) | null) => void (commitText = handler);
export function finishEditing() {
  commitText?.();
}

const hiddenOn = (doc: Doc, snapshot: Snapshot, page: number) => {
  if (get().markupsHidden) return sourcesOn(doc, page);
  const untouched = new Set(snapshot.markups.filter((m) => m.native && m.page === page).map((m) => m.source));
  return sourcesOn(doc, page).filter((object) => !untouched.has(object));
};

function sourcesOn(doc: Doc, page: number): number[] {
  const known = new Set<number>();
  for (const note of doc.info?.annotations ?? []) if (note.page === page && imported(doc, note.object)) known.add(note.object);
  return [...known];
}

const importedBy = new WeakMap<object, Set<number>>();
function imported(doc: Doc, object: number): boolean {
  const info = doc.info!;
  let ids = importedBy.get(info);
  if (!ids) {
    ids = new Set(info.annotations.flatMap((note) => (fromPdf(note, info.pages[note.page - 1]!) ? [note.object] : [])));
    importedBy.set(info, ids);
  }
  return ids.has(object);
}

function showNatives(before: Doc, next: Snapshot) {
  if (!before.info?.annotations.length) return;
  const natives = (snapshot: Snapshot) => new Map(snapshot.markups.filter((m) => m.native).map((m) => [m.source, m.page]));
  const [was, now] = [natives(before.present), natives(next)];
  const pages = new Set<number>();
  for (const [source, page] of was) if (!now.has(source)) pages.add(page);
  for (const [source, page] of now) if (!was.has(source)) pages.add(page);
  for (const page of pages) void before.renderer.hide(page, hiddenOn(before, next, page));
}

function hideNatives(doc: Doc) {
  for (const page of new Set(doc.present.markups.filter((m) => m.native).map((m) => m.page))) void doc.renderer.hide(page, hiddenOn(doc, doc.present, page));
}

export function toggleMarkups() {
  finishEditing();
  set((s) => ({ markupsHidden: !s.markupsHidden, selection: [] }));
  get().docs.forEach(hideNatives);
}

const marksOf = (doc: Doc, { bookmarks }: Snapshot) => bookmarks ?? doc.info?.bookmarks ?? [];
const labeled = (doc: Doc, { labels }: Snapshot) => (labels === doc.present.labels ? doc.pages : doc.pages.map((page, i) => ({ ...page, label: (labels ?? doc.fileLabels)[i]! })));

export function setLabels(changed: Map<number, string>) {
  const doc = activeDoc(get());
  if (doc && [...changed].some(([page, label]) => doc.pages[page - 1]?.label !== label)) record((snapshot) => ({ ...snapshot, labels: doc.pages.map((page, i) => changed.get(i + 1) ?? page.label) }));
}

let step: { doc: number; past: Snapshot[] } | null = null;
export function oneStep(on: boolean) {
  const doc = activeDoc(get());
  step = on && doc ? { doc: doc.id, past: [...doc.past.slice(-HISTORY), doc.present] } : null;
}

export function record(change: (snapshot: Snapshot) => Snapshot) {
  const doc = activeDoc(get());
  if (!doc) return;
  if (!doc.info) return set({ notice: "Still reading this PDF. Try again in a moment." });
  const next = change(doc.present);
  if (next === doc.present) return;
  showNatives(doc, next);
  changeDoc(doc.id, { past: step?.doc === doc.id ? step.past : [...doc.past.slice(-HISTORY), doc.present], present: next, future: [], pages: labeled(doc, next), bookmarks: marksOf(doc, next) });
}

const touched = (markup: Markup): Markup => ({ ...markup, native: false, modified: new Date().toISOString() });

export function putMarkups(changed: Markup[]) {
  if (!changed.length) return;
  const byId = new Map(changed.map((markup) => [markup.id, touched(markup)]));
  record((snapshot) => ({ ...snapshot, markups: snapshot.markups.map((markup) => byId.get(markup.id) ?? markup) }));
}

export function startReply(markup: string, reply: string | null = null) {
  setSettings({ listOpen: true });
  set({ selection: [markup], replying: { markup, reply } });
}

export function setReplies(id: string, change: (replies: Reply[]) => Reply[]) {
  record((snapshot) => ({ ...snapshot, markups: snapshot.markups.map((markup) => (markup.id === id ? { ...markup, replies: change(markup.replies ?? []) } : markup)) }));
}

export function addMarkups(added: Markup[]) {
  if (added.length) record((snapshot) => ({ ...snapshot, markups: [...snapshot.markups, ...added] }));
}

export function removeMarkups(ids: string[]) {
  const doomed = new Set(ids);
  record((snapshot) => ({ ...snapshot, markups: snapshot.markups.filter((markup) => !doomed.has(markup.id) || markup.locked) }));
  set({ selection: [] });
}

export function setScale(pages: number[], scale: SheetScale | null) {
  record((snapshot) => {
    const scales = { ...snapshot.scales };
    for (const page of pages) scales[page] = scale;
    const affected = new Set(pages);
    const ours = new Set(activeDoc(get())?.info?.annotations.flatMap((note) => (note.data ? [note.object] : [])));
    const stale = (m: Markup) => m.native && affected.has(m.page) && NEEDS_SCALE.has(m.kind) && ours.has(m.source!);
    return { ...snapshot, scales, markups: snapshot.markups.map((m) => (stale(m) ? touched(m) : m)) };
  });
}

function timeTravel(from: "past" | "future") {
  const doc = activeDoc(get());
  const target = doc?.[from].at(-1);
  if (!doc || !target) return;
  const to = from === "past" ? "future" : "past";
  showNatives(doc, target);
  changeDoc(doc.id, { present: target, pages: labeled(doc, target), bookmarks: marksOf(doc, target), [from]: doc[from].slice(0, -1), [to]: [...doc[to], doc.present] });
  const alive = new Set(target.markups.map((m) => m.id));
  set((s) => ({ selection: s.selection.filter((id) => alive.has(id)), draft: null, preview: null }));
}

export const undo = () => timeTravel("past");
export const redo = () => timeTravel("future");

export function editsOf(doc: Doc): Edits {
  const { markups, scales, labels, bookmarks } = doc.present;
  const original = doc.info?.annotations ?? [];
  const kept = new Set(markups.filter((m) => m.native).map((m) => m.source));
  const originalScale = (page: number) => doc.info?.pages[page - 1]?.scale ?? null;
  const changedScales = Object.entries(scales).filter(([page, scale]) => JSON.stringify(scale) !== JSON.stringify(originalScale(Number(page))));
  const known = original.filter((note) => imported(doc, note.object));
  const unread = new Set(markups.filter((m) => m.source !== null && !m.replies).map((m) => m.source));
  const answered = new Set(markups.flatMap((m) => m.replies ?? []).map((reply) => reply.source));
  return {
    markups: markups.filter((m) => !m.native).map((m) => toPdf(m, scales[m.page] ?? null)),
    removed: [...known.filter((note) => !kept.has(note.object)), ...known.flatMap((note) => (unread.has(note.object) ? [] : note.replies)).filter((reply) => !answered.has(reply.object))].map((note) => note.object),
    replies: markups.flatMap((m) => (m.replies ?? []).filter((reply) => reply.source === null).map((reply) => ({ id: reply.id, page: m.page, markup: m.id, parent: m.source, author: reply.author, contents: reply.text, created: toPdfDate(reply.created), modified: toPdfDate(reply.modified) }))),
    scales: Object.fromEntries(changedScales),
    labels,
    bookmarks,
  };
}

export async function saveDoc(id: number, elsewhere = false): Promise<boolean> {
  finishEditing();
  const doc = get().docs.find((d) => d.id === id);
  if (!doc) return false;
  if (!doc.info) {
    set({ notice: "Still reading this PDF. Try again in a moment." });
    return false;
  }
  const target = elsewhere ? await chooseTarget(doc.path) : null;
  if (elsewhere && !target) return false;
  const writing = doc.present;
  set({ busy: "Saving…", notice: null });
  try {
    const handle = await backend.save(id, target, editsOf(doc));
    changeDoc(id, { ...handle, saved: writing, altered: false });
    set({ busy: null });
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

export async function changePages(op: PageOp, change: Partial<Edits> = {}) {
  finishEditing();
  const doc = activeDoc(get());
  if (!doc?.info) return;
  set({ busy: { rotate: "Rotating…", delete: "Deleting…", flatten: "Flattening…", insert: "Inserting…", paste: "Inserting…", ocr: "Saving the text…", resize: "Resizing…", replace: "Replacing…", headers: "Saving…" }[op.kind], notice: null });
  try {
    await inLine(doc.id, async () => {
      await backend.changePages(doc.id, { ...editsOf(doc), ...change }, op);
      await reload(doc, (page, total) => {
        const deleted = op.kind === "delete" ? op.pages : [];
        const added = (op.kind === "insert" || op.kind === "paste") && page > op.after ? total - doc.pages.length : 0;
        return page + added - deleted.filter((p) => p < page).length;
      });
    });
  } catch (error) {
    fail(error);
  }
}

export async function reload(doc: Doc, place: (page: number, total: number) => number = (page) => page) {
  const { renderer, pages } = await drawn(doc.id);
  const follow = (page: number) => Math.min(pages.length, Math.max(1, place(page, pages.length)));
  set((s) => ({
    docs: s.docs.map((d) => (d.id === doc.id ? { ...d, pages, fileLabels: pages.map((page) => page.label), renderer, info: null, present: BLANK, saved: BLANK, past: [], future: [], altered: true, page: follow(d.page), revision: d.revision + 1 } : d)),
    panes: s.panes.map((pane) => (pane.docId === doc.id ? { ...pane, page: follow(pane.page), back: [], forward: [] } : pane)),
    selection: [],
    pickedPages: [],
    draft: null,
    busy: null,
    hits: [],
  }));
  doc.renderer.stop();
  await inspect(doc.id);
}

export async function copyPages(pages: number[]): Promise<boolean> {
  finishEditing();
  const doc = activeDoc(get());
  if (!doc?.info) return false;
  try {
    await backend.copyPages(doc.id, editsOf(doc), pages);
    set({ pagesCopied: true });
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

export async function cutPages(pages: number[]) {
  if (await copyPages(pages)) await changePages({ kind: "delete", pages });
}

export async function insertPages(after: number) {
  const path = await choosePdf();
  if (path) await changePages({ kind: "paste", after, path });
}

export async function createPdf(width: number, height: number, count: number) {
  const path = await chooseTarget("Untitled.pdf");
  if (!path) return;
  try {
    await backend.create(path, width, height, count);
    await openPath(path);
  } catch (error) {
    fail(error);
  }
}

export async function createOverlay(layers: OverlayLayer[]) {
  const base = get().docs.find((doc) => doc.id === layers[0]?.id);
  const path = base && (await chooseTarget(base.path.replace(/\.pdf$/i, "") + " Overlay.pdf"));
  if (!path) return;
  if (get().docs.some((doc) => doc.path === path)) return void set({ notice: "That PDF is open. Close it first, or pick another name." });
  set({ busy: "Overlaying…", notice: null });
  try {
    await backend.overlay(layers, path);
    await openPath(path);
  } catch (error) {
    fail(error);
  }
}

export async function extractPages(pages: number[]) {
  const doc = activeDoc(get());
  if (!doc?.info) return;
  const path = await chooseTarget(doc.path.replace(/\.pdf$/i, "") + ` (${pages.length === 1 ? `page ${pages[0]}` : `${pages.length} pages`}).pdf`);
  if (!path) return;
  set({ busy: "Extracting…" });
  try {
    await backend.extract(doc.id, editsOf(doc), pages, path);
    set({ busy: null });
    await openPath(path);
  } catch (error) {
    fail(error);
  }
}

export function dropDoc(id: number) {
  const s = get();
  const doc = s.docs.find((d) => d.id === id);
  if (!doc) return;
  const index = s.docs.indexOf(doc);
  const docs = s.docs.filter((d) => d.id !== id);
  const heir = docs[Math.min(index, docs.length - 1)];
  set({
    docs,
    panes: s.panes.map((pane) => (pane.docId === id ? (heir ? { docId: heir.id, page: heir.page, back: [], forward: [] } : emptyPane()) : pane)),
    selection: [],
    draft: null,
    preview: null,
    textRects: null,
    hits: [],
    ...(docs.length ? {} : { split: "none" as const, panes: [emptyPane()], focused: 0 }),
  });
  doc.renderer.stop();
  void backend.close(id);
}

export function closeDoc(id: number) {
  finishEditing();
  const doc = get().docs.find((d) => d.id === id);
  if (!doc) return;
  if (isDirty(doc)) set({ dialog: { kind: "unsaved", docIds: [id], after: "close" } });
  else dropDoc(id);
}

export function allSaved(after: "quit" | "update"): boolean {
  finishEditing();
  const dirty = get().docs.filter(isDirty);
  if (!dirty.length) return true;
  set({ dialog: { kind: "unsaved", docIds: dirty.map((doc) => doc.id), after } });
  return false;
}

export async function settleUnsaved(save: boolean) {
  const dialog = get().dialog;
  if (dialog?.kind !== "unsaved") return;
  set({ dialog: null });
  for (const id of dialog.docIds) {
    if (save && !(await saveDoc(id))) return;
    if (dialog.after === "close") dropDoc(id);
  }
  if (dialog.after !== "close") await settled(true);
  if (dialog.after === "quit") await quit();
  if (dialog.after === "update") await restartUpdated();
}
