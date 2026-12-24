import { boundsOf, constrainOrtho, distance, inRect, rectOf, type PagePoint, type Rect } from "../engine/geometry";
import type { PageChars, PdfLink } from "../engine/renderer";
import type { SnapIndex, SnapKind } from "../engine/snapping";
import { caretAt, selectionRects, selectionText, wordAround } from "../engine/textSelect";
import { fitToText, handlesOf, moveBy, moveHandle, textBoxIndex } from "../markup/edit";
import { graphicsOf } from "../markup/graphics";
import { topmost } from "../markup/paint";
import { CLOSED, createMarkup, FREEHAND, MEASURES, SNAPS, TEXTUAL, VERTEX_DRAWN, type Markup, type MarkupKind } from "../markup/types";
import { addMarkups, finishEditing, goToPage, putMarkups } from "./documents";
import { activeDoc, get, scaleOf, selected, set, setSettings, styleFor, type ChestItem, type Draft, type LabelPlan, type Tool } from "./store";

export type Input = { pane: number; page: number; raw: PagePoint; zoom: number; shift: boolean; alt: boolean; toggle: boolean };
export type Grip = "pan" | "tool" | "zoom" | null;

const REACH_PX = 6;
const HANDLE_PX = 8;
const SNAP_PX = 10;
const DRAG_PX = 5;
const CLOSE_PX = 10;
const TEXT_REACH = 6;
const PEN_STEP_PX = 1.5;
const RECENT_TOOLS = 12;

const DEFAULT_BOX = { width: 150, height: 22 };
export const STAMPS = ["APPROVED", "REVIEWED", "REVISE AND RESUBMIT", "REJECTED", "FOR CONSTRUCTION", "NOT FOR CONSTRUCTION", "PRELIMINARY", "VOID", "AS BUILT", "DRAFT"];

type Surroundings = { chars: PageChars | null; links: PdfLink[]; snaps: SnapIndex | null };
const around = new Map<string, Surroundings>();
const keyOf = (docId: number, revision: number, page: number) => `${docId}:${revision}:${page}`;

export function learnPage(page: number) {
  const doc = activeDoc(get());
  if (!doc) return;
  const key = keyOf(doc.id, doc.revision, page);
  if (around.has(key)) return;
  for (const old of [...around.keys()].slice(0, Math.max(0, around.size - 7))) around.delete(old);
  const known: Surroundings = { chars: null, links: [], snaps: null };
  around.set(key, known);
  void doc.renderer.links(page).then((links) => (known.links = links));
  void doc.renderer.chars(page).then((chars) => (known.chars = chars));
}

const surroundings = (page: number): Surroundings | undefined => {
  const doc = activeDoc(get());
  return doc ? around.get(keyOf(doc.id, doc.revision, page)) : undefined;
};

function wantSnaps(page: number): SnapIndex | null {
  const doc = activeDoc(get());
  const known = surroundings(page);
  if (!doc || !known) return null;
  if (!known.snaps) void doc.renderer.snapIndex(page).then((index) => (known.snaps = index));
  return known.snaps;
}

export function linkAt(page: number, point: PagePoint): PdfLink | null {
  return surroundings(page)?.links.find((link) => inRect(link.rect, point)) ?? null;
}

const fppOf = (page: number) => scaleOf(activeDoc(get()), page)?.feetPerPoint ?? null;

export function snapping(): boolean {
  const { tool, settings } = get();
  return settings.snap && (tool.kind === "calibrate" || (tool.kind === "draw" && SNAPS.has(tool.markup)));
}

export function adjust(input: Input, anchor?: PagePoint): { point: PagePoint; kind: SnapKind | null } {
  const found = snapping() && !input.alt ? wantSnaps(input.page)?.find(input.raw, SNAP_PX / input.zoom) : null;
  if (found) return { point: found.point, kind: found.kind };
  return { point: input.shift && anchor ? constrainOrtho(anchor, input.raw) : input.raw, kind: null };
}

type Drag =
  | { kind: "move"; from: PagePoint; originals: Markup[]; moved: boolean }
  | { kind: "handle"; original: Markup; handle: string; slip: PagePoint; moved: boolean }
  | { kind: "lasso"; from: PagePoint; keep: string[]; moved: boolean }
  | { kind: "text"; from: number; highlight: boolean }
  | { kind: "ink" }
  | { kind: "region"; from: PagePoint }
  | { kind: "shape"; from: PagePoint; first: boolean }
  | null;

let drag: Drag = null;
let lastClick = { at: 0, point: { x: 0, y: 0 } };

export function setTool(tool: Tool, sticky = false) {
  finishDraft();
  finishEditing();
  set({ tool, sticky, ...(get().markupsHidden && tool.kind === "draw" ? { notice: "Markups are hidden. Show them from the Markups List to see what you draw." } : {}), draft: null, snapped: null, textRects: null, preview: null, ...(tool.kind === "draw" || tool.kind === "calibrate" ? { selection: [] } : {}) });
}

const holds = (kind: MarkupKind) => get().sticky || get().reuse || MEASURES.has(kind) || FREEHAND.has(kind);

function remember(markup: Markup, preset?: ChestItem) {
  if (preset) return;
  const item: ChestItem = { id: crypto.randomUUID(), kind: markup.kind, subject: markup.subject, text: markup.kind === "stamp" ? markup.text : "", style: markup.style, set: "recent" };
  const same = (other: ChestItem) => other.kind === item.kind && other.text === item.text && JSON.stringify(other.style) === JSON.stringify(item.style);
  const { chest } = get().settings;
  const recent = [item, ...chest.filter((c) => c.set === "recent" && !same(c))].slice(0, RECENT_TOOLS);
  setSettings({ chest: [...chest.filter((c) => c.set === "mine"), ...recent] });
}

function make(kind: MarkupKind, page: number, points: PagePoint[]): Markup {
  const s = get();
  const preset = s.tool.kind === "draw" ? s.tool.preset : undefined;
  const markup = createMarkup(kind, page, points, preset?.style ?? styleFor(s, kind), s.settings.author);
  if (preset) return { ...markup, text: preset.text, subject: preset.subject };
  return kind === "stamp" ? { ...markup, text: STAMPS[0]!, subject: "Stamp" } : markup;
}

function commit(kind: MarkupKind, page: number, points: PagePoint[], change: Partial<Markup> = {}) {
  const tool = get().tool;
  const preset = tool.kind === "draw" ? tool.preset : undefined;
  const made = fitToText({ ...make(kind, page, points), ...change });
  const doc = activeDoc(get());
  if (!doc?.info) return void set({ notice: "Still reading this PDF. Try again in a moment.", draft: null });
  addMarkups([made]);
  remember(made, preset);
  const keep = holds(kind);
  const typing = TEXTUAL.has(kind) && kind !== "stamp" && !made.text;
  set({ draft: null, selection: FREEHAND.has(kind) && keep ? [] : [made.id], editing: typing ? made.id : null, snapped: null, ...(keep ? {} : { tool: { kind: "pan" } }) });
}

const updateDraft = (change: Partial<Draft>) => set((s) => (s.draft ? { draft: { ...s.draft, ...change } } : {}));

export function finishDraft() {
  const draft = get().draft;
  if (!draft) return;
  const { kind, points, page } = draft;
  set({ draft: null });
  if (kind === "count" && points.length) return commit(kind, page, points);
  if (kind === "calibrate" || !VERTEX_DRAWN.has(kind)) return;
  const clean = points.filter((p, i) => i === 0 || distance(p, points[i - 1]!) > 0.5);
  if (clean.length >= (CLOSED.has(kind) ? 3 : 2)) commit(kind, page, clean);
}

function leaveRegion(plan: LabelPlan) {
  set({ tool: { kind: "pan" }, lasso: null, dialog: plan.regions.length ? { kind: "region", plan } : { kind: "labels", plan } });
}

export function cancelStep(): void {
  const s = get();
  drag = null;
  if (s.dialog) return void set({ dialog: null });
  if (s.editing) return finishEditing();
  if (s.draft) {
    if (s.draft.kind === "count") return finishDraft();
    return void set({ draft: null, snapped: null });
  }
  if (s.textRects) return void set({ textRects: null });
  if (s.selection.length) return void set({ selection: [], preview: null });
  if (s.tool.kind === "region") return leaveRegion(s.tool.labels);
  if (s.tool.kind !== "pan") setTool({ kind: "pan" });
}

const doubled = (point: PagePoint, zoom: number) => {
  const now = Date.now();
  const twice = now - lastClick.at < 350 && distance(point, lastClick.point) * zoom < DRAG_PX;
  lastClick = { at: twice ? 0 : now, point };
  return twice;
};

const oneSelected = () => {
  const chosen = selected(get());
  return chosen.length === 1 ? chosen[0]! : null;
};

function handleUnder(input: Input): { markup: Markup; handle: string; cursor: string; slip: PagePoint } | null {
  const markup = oneSelected();
  if (!markup || markup.page !== input.page) return null;
  let best: { handle: string; cursor: string; away: number; slip: PagePoint } | null = null;
  for (const handle of handlesOf(markup)) {
    const shown = { x: handle.at.x + (handle.out?.x ?? 0) / input.zoom, y: handle.at.y + (handle.out?.y ?? 0) / input.zoom };
    const away = distance(shown, input.raw) * input.zoom;
    if (away <= HANDLE_PX && (!best || away < best.away)) best = { handle: handle.id, cursor: handle.cursor, away, slip: handle.out && handle.id !== "turn:" ? { x: handle.at.x - input.raw.x, y: handle.at.y - input.raw.y } : { x: 0, y: 0 } };
  }
  return best && { markup, handle: best.handle, cursor: best.cursor, slip: best.slip };
}

const markupUnder = (input: Input) => get().markupsHidden ? null : topmost(activeDoc(get())?.present.markups ?? [], input.page, input.raw, fppOf(input.page), REACH_PX / input.zoom);

const caret = (input: Input) => {
  const chars = surroundings(input.page)?.chars;
  return chars ? caretAt(chars, input.raw, TEXT_REACH) : null;
};

export function cursorFor(input: Input): string {
  const { tool } = get();
  if (tool.kind === "zoom") return "zoom-in";
  if (tool.kind === "selectText") return "text";
  if (tool.kind === "calibrate" || tool.kind === "region") return "crosshair";
  if (tool.kind === "draw") return tool.markup === "highlight" && caret(input) !== null ? "text" : "crosshair";
  const handle = handleUnder(input);
  if (handle) return handle.cursor;
  const markup = markupUnder(input);
  if (markup) return get().selection.includes(markup.id) && !markup.locked ? "move" : "pointer";
  if (linkAt(input.page, input.raw)) return "pointer";
  return tool.kind === "pan" ? "grab" : "default";
}

export function press(input: Input): Grip {
  const s = get();
  finishEditing();
  const { tool } = s;
  if (tool.kind === "zoom") return "zoom";
  if (tool.kind === "pan" || tool.kind === "select") {
    const handle = handleUnder(input);
    if (handle) {
      drag = { kind: "handle", original: handle.markup, handle: handle.handle, slip: handle.slip, moved: false };
      return "tool";
    }
    const under = markupUnder(input);
    if (under) {
      const chosen = s.selection.includes(under.id);
      if (tool.kind === "pan" && !chosen) return "pan";
      const next = input.toggle || input.shift ? (chosen ? s.selection.filter((id) => id !== under.id) : [...s.selection, under.id]) : chosen ? s.selection : [under.id];
      set({ selection: next });
      drag = { kind: "move", from: input.raw, originals: selected(get()), moved: false };
      return "tool";
    }
    if (tool.kind === "pan") return "pan";
    drag = { kind: "lasso", from: input.raw, keep: input.toggle || input.shift ? s.selection : [], moved: false };
    if (!input.toggle && !input.shift) set({ selection: [] });
    return "tool";
  }
  if (tool.kind === "selectText") {
    const at = caret(input);
    set({ textRects: null });
    if (at !== null) drag = { kind: "text", from: at, highlight: false };
    return "tool";
  }
  if (tool.kind === "region") {
    drag = { kind: "region", from: input.raw };
    return "tool";
  }
  const kind = tool.kind === "calibrate" ? "calibrate" : tool.markup;
  if (kind === "highlight" && caret(input) !== null) {
    drag = { kind: "text", from: caret(input)!, highlight: true };
    return "tool";
  }
  if (kind === "pen" || kind === "highlight") {
    set({ draft: { pane: input.pane, page: input.page, kind, points: [input.raw], stage: 0 } });
    drag = { kind: "ink" };
    return "tool";
  }
  const draft = s.draft?.page === input.page && s.draft.pane === input.pane ? s.draft : null;
  const { point } = adjust(input, draft?.points.at(-1));
  if (!draft) set({ draft: { pane: input.pane, page: input.page, kind, points: [point], stage: 0 } });
  drag = { kind: "shape", from: point, first: !draft };
  return "tool";
}

function textRange(from: number, input: Input) {
  const chars = surroundings(input.page)?.chars;
  const to = chars ? caretAt(chars, input.raw, Infinity) : null;
  if (!chars || to === null) return;
  set({ textRects: { page: input.page, rects: selectionRects(chars, from, to), text: selectionText(chars, from, to) } });
}

export function hover(input: Input) {
  const s = get();
  if (s.tool.kind !== "draw" && s.tool.kind !== "calibrate") return s.snapped && set({ snapped: null });
  if (!snapping()) return s.snapped && set({ snapped: null });
  const { point, kind } = adjust(input, s.draft?.points.at(-1));
  set({ snapped: kind ? { point, kind } : null });
}

export function move(input: Input) {
  if (!drag) return;
  if (drag.kind === "move") {
    const [dx, dy] = [input.raw.x - drag.from.x, input.raw.y - drag.from.y];
    if (!drag.moved && Math.hypot(dx, dy) * input.zoom < DRAG_PX) return;
    drag.moved = true;
    const straight = input.shift ? constrainOrtho({ x: 0, y: 0 }, { x: dx, y: dy }) : { x: dx, y: dy };
    return void set({ preview: drag.originals.map((markup) => moveBy(markup, straight.x, straight.y)) });
  }
  if (drag.kind === "handle") {
    drag.moved = true;
    const { snap } = get().settings;
    const found = snap && !input.alt && drag.handle.startsWith("p:") && SNAPS.has(drag.original.kind) ? wantSnaps(input.page)?.find(input.raw, SNAP_PX / input.zoom) : null;
    set({ snapped: found ? { point: found.point, kind: found.kind } : null });
    return void set({ preview: [moveHandle(drag.original, drag.handle, found?.point ?? { x: input.raw.x + drag.slip.x, y: input.raw.y + drag.slip.y }, input.shift)] });
  }
  if (drag.kind === "region") return void set({ lasso: { page: input.page, a: drag.from, b: input.raw } });
  if (drag.kind === "lasso") {
    drag.moved = true;
    return void set({ lasso: { page: input.page, a: drag.from, b: input.raw } });
  }
  if (drag.kind === "text") return textRange(drag.from, input);
  if (drag.kind === "ink") {
    const points = get().draft?.points ?? [];
    const last = points[points.length - 1];
    if (last && distance(last, input.raw) * input.zoom < PEN_STEP_PX) return;
    return updateDraft({ points: input.shift && points[0] ? [points[0], constrainOrtho(points[0], input.raw)] : [...points, input.raw] });
  }
  hover(input);
}

const square = (from: PagePoint, to: PagePoint): PagePoint => {
  const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  return { x: from.x + side * (Math.sign(to.x - from.x) || 1), y: from.y + side * (Math.sign(to.y - from.y) || 1) };
};

const arcBetween = (a: PagePoint, b: PagePoint): PagePoint[] => {
  const bulge = 0.2071;
  return [a, { x: (a.x + b.x) / 2 + (b.y - a.y) * bulge, y: (a.y + b.y) / 2 - (b.x - a.x) * bulge }, b];
};

const boxAt = (p: PagePoint, size = DEFAULT_BOX): PagePoint[] => [p, { x: p.x + size.width, y: p.y + size.height }];

export function stampBox(markup: Pick<Markup, "text" | "style">, at: PagePoint): PagePoint[] {
  const width = Math.max(80, markup.text.length * markup.style.fontSize * 0.72 + 24);
  const height = markup.style.fontSize * 1.9;
  return [{ x: at.x - width / 2, y: at.y - height / 2 }, { x: at.x + width / 2, y: at.y + height / 2 }];
}

export function draftPoints(draft: Draft, input: Input): PagePoint[] {
  const first = draft.points[0]!;
  const last = draft.points[draft.points.length - 1]!;
  const { kind } = draft;
  if (kind === "pen" || kind === "highlight") return draft.points;
  const boxy = kind === "rectangle" || kind === "ellipse" || kind === "cloud" || kind === "text";
  let { point } = adjust(input, boxy ? undefined : last);
  if (boxy && input.shift) point = square(first, point);
  if (kind === "arc") return arcBetween(first, point);
  if (kind === "callout") return [first, ...boxAt(point)];
  if (kind === "cloudplus") return draft.stage === 0 ? [first, point, { x: point.x + 24, y: point.y + 24 }, { x: point.x + 24 + DEFAULT_BOX.width, y: point.y + 24 + DEFAULT_BOX.height }] : [...draft.points, ...boxAt(point)];
  if (VERTEX_DRAWN.has(kind as MarkupKind) && drag?.kind === "shape" && drag.first && distance(first, point) * input.zoom > DRAG_PX && kind !== "polyline" && kind !== "polylength") {
    return [first, { x: point.x, y: first.y }, point, { x: first.x, y: point.y }];
  }
  return kind === "count" ? draft.points : [...draft.points, point];
}

function releaseShape(input: Input, shape: Extract<Drag, { kind: "shape" }>) {
  const draft = get().draft;
  if (!draft) return;
  const { kind, page } = draft;
  const boxy = kind === "rectangle" || kind === "ellipse" || kind === "cloud" || kind === "text";
  const anchor = draft.points[draft.points.length - 1]!;
  let { point } = adjust(input, boxy ? undefined : anchor);
  if (boxy && input.shift) point = square(draft.points[0]!, point);
  const dragged = distance(shape.from, point) * input.zoom > DRAG_PX;
  const twice = !dragged && doubled(point, input.zoom);

  if (kind === "calibrate") {
    if (shape.first && !dragged) return;
    const span = distance(draft.points[0]!, point);
    if (span * input.zoom < DRAG_PX) return;
    return void set({ draft: null, snapped: null, dialog: { kind: "scale", distance: span } });
  }
  if (kind === "stamp") return commit(kind, page, stampBox(make(kind, page, []), point));
  if (kind === "text" && shape.first && !dragged) return commit(kind, page, boxAt(point));
  if (kind === "count") {
    if (twice) return finishDraft();
    return shape.first ? undefined : updateDraft({ points: [...draft.points, point] });
  }
  if (kind === "angle") {
    const points = shape.first && !dragged ? draft.points : [...draft.points, point];
    return points.length === 3 ? commit(kind, page, points) : updateDraft({ points });
  }
  if (VERTEX_DRAWN.has(kind)) {
    if (shape.first && dragged) {
      const first = draft.points[0]!;
      if (kind === "polyline" || kind === "polylength") return updateDraft({ points: [first, point] });
      return commit(kind, page, [first, { x: point.x, y: first.y }, point, { x: first.x, y: point.y }]);
    }
    if (shape.first) return;
    if (twice) return finishDraft();
    const closing = CLOSED.has(kind) && draft.points.length >= 3 && distance(draft.points[0]!, point) * input.zoom < CLOSE_PX;
    return closing ? finishDraft() : updateDraft({ points: [...draft.points, point] });
  }
  if (shape.first && !dragged) return;
  const first = draft.points[0]!;
  if (kind === "cloudplus") {
    if (draft.stage === 0) return updateDraft({ points: [first, point], stage: 1 });
    return commit(kind, page, [...draft.points, ...boxAt(point)]);
  }
  if (kind === "callout") return commit(kind, page, [first, ...boxAt(point)]);
  if (distance(first, point) * input.zoom < 2) return;
  commit(kind, page, kind === "arc" ? arcBetween(first, point) : [first, point]);
}

export function release(input: Input) {
  const current = drag;
  drag = null;
  if (!current) return;
  if (current.kind === "move" || current.kind === "handle") {
    const preview = get().preview;
    if (current.moved && preview) putMarkups(preview.filter((markup) => !markup.locked).map((markup) => (current.kind === "handle" ? fitToText(markup) : markup)));
    set({ preview: null, snapped: null });
    if (!current.moved && doubled(input.raw, input.zoom)) editText();
    return;
  }
  if (current.kind === "lasso") {
    const lasso = get().lasso;
    set({ lasso: null });
    const doc = activeDoc(get());
    if (!lasso || !doc || distance(lasso.a, lasso.b) * input.zoom < DRAG_PX) return void clickAt(input);
    const area = rectOf(lasso.a, lasso.b);
    const touching = lasso.b.x < lasso.a.x;
    const found = doc.present.markups.filter((markup) => markup.page === input.page && captured(area, graphicsOf(markup, fppOf(input.page)).bounds, touching));
    return void set({ selection: [...new Set([...current.keep, ...found.map((markup) => markup.id)])] });
  }
  if (current.kind === "region") {
    const { tool, lasso } = get();
    set({ lasso: null });
    const page = activeDoc(get())?.pages[input.page - 1];
    if (tool.kind !== "region" || !page || !lasso || distance(lasso.a, lasso.b) * input.zoom < DRAG_PX) return;
    const regions = [...tool.labels.regions, { rect: rectOf(lasso.a, lasso.b), page: { width: page.width, height: page.height } }];
    const pattern = [tool.labels.pattern, `[Region${regions.length}]`].filter(Boolean).join(" ");
    return void set({ tool: { kind: "pan" }, dialog: { kind: "region", plan: { ...tool.labels, from: "region", regions, pattern } } });
  }
  if (current.kind === "text") {
    if (current.highlight) {
      const found = get().textRects;
      set({ textRects: null });
      if (found?.rects.length) commit("texthighlight", input.page, found.rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y + r.height }]), { comment: found.text, style: { ...styleFor(get(), "texthighlight"), color: styleFor(get(), "highlight").color } });
    } else if (!get().textRects && doubled(input.raw, input.zoom)) {
      const chars = surroundings(input.page)?.chars;
      if (!chars) return;
      const [from, to] = wordAround(chars, current.from);
      set({ textRects: { page: input.page, rects: selectionRects(chars, from, to), text: selectionText(chars, from, to) } });
    }
    return;
  }
  if (current.kind === "ink") {
    const draft = get().draft;
    set({ draft: null });
    if (draft && draft.points.length > 1) commit(draft.kind as MarkupKind, input.page, thin(draft.points, 0.35 / Math.min(1, input.zoom)));
    return;
  }
  releaseShape(input, current);
}

function captured(area: Rect, box: Rect, touching: boolean) {
  const [right, bottom] = [box.x + box.width, box.y + box.height];
  if (touching) return box.x <= area.x + area.width && right >= area.x && box.y <= area.y + area.height && bottom >= area.y;
  return box.x >= area.x && box.y >= area.y && right <= area.x + area.width && bottom <= area.y + area.height;
}

export function thin(points: PagePoint[], tolerance: number): PagePoint[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const [a, b] = [points[from]!, points[to]!];
    const span = distance(a, b);
    let [worst, at] = [tolerance, -1];
    for (let i = from + 1; i < to; i++) {
      const p = points[i]!;
      const away = span ? Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / span : distance(a, p);
      if (away > worst) [worst, at] = [away, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep[i]);
}

export function clickAt(input: Input) {
  const s = get();
  if (s.tool.kind !== "pan" && s.tool.kind !== "select") return;
  const under = markupUnder(input);
  if (under) {
    set({ selection: input.toggle || input.shift ? [...new Set([...s.selection, under.id])] : [under.id] });
    return;
  }
  const link = linkAt(input.page, input.raw);
  if (link?.page) return goToPage(link.page);
  if (s.selection.length) set({ selection: [] });
}

export function editText() {
  const markup = oneSelected();
  if (!markup || markup.locked) return;
  if (textBoxIndex(markup) !== null || markup.kind === "dimension") set({ editing: markup.id });
  else setSettings({ right: "properties" });
}

export function selectUnder(input: Input) {
  const under = markupUnder(input);
  if (under && !get().selection.includes(under.id)) set({ selection: [under.id] });
  return under;
}

export const boundsOfMarkup = (markup: Markup): Rect => graphicsOf(markup, fppOf(markup.page)).bounds ?? boundsOf(markup.points);
