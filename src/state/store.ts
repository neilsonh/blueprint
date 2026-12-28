import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { Bookmark, DocumentInfo, Rescued } from "../bridge";
import type { Camera } from "../engine/camera";
import type { PagePoint, Rect } from "../engine/geometry";
import type { PageRenderer, PageSize } from "../engine/renderer";
import type { Region } from "../engine/regions";
import type { SheetScale } from "../engine/scale";
import type { SnapKind } from "../engine/snapping";
import { defaultStyle, type Markup, type MarkupKind, type MarkupStyle } from "../markup/types";

export type Tool = { kind: "pan" } | { kind: "select" } | { kind: "selectText" } | { kind: "zoom" } | { kind: "calibrate" } | { kind: "region"; labels: LabelPlan } | { kind: "draw"; markup: MarkupKind; preset?: ChestItem; picture?: string; cutout?: boolean };
export type Snapshot = { markups: Markup[]; scales: Record<number, SheetScale | null>; labels: string[] | null; bookmarks: Bookmark[] | null };
export type LabelPlan = { making: "labels" | "bookmarks"; from: "bookmarks" | "labels" | "region"; regions: Region[]; pattern: string; pages: number[] | null };
export type Place = { page: number; camera: Camera | null };
export type Fit = "page" | "width" | null;

export type Doc = {
  id: number;
  path: string;
  name: string;
  pages: PageSize[];
  fileLabels: string[];
  renderer: PageRenderer;
  info: DocumentInfo | null;
  bookmarks: Bookmark[];
  present: Snapshot;
  saved: Snapshot;
  past: Snapshot[];
  future: Snapshot[];
  altered: boolean;
  page: number;
  revision: number;
};

export type Draft = { pane: number; page: number; kind: MarkupKind | "calibrate"; points: PagePoint[]; stage: number };
export type Focus = { rect: Rect | null; camera: Camera | null; key: number };
export type Pane = { docId: number | null; page: number; back: Place[]; forward: Place[] };
export type SearchHit = { page: number; rects: Rect[]; before: string; match: string; after: string; markup?: string };
export type ChestItem = { id: string; kind: MarkupKind; subject: string; text: string; style: MarkupStyle; set: "mine" | "recent" };
export type LeftPanel = "files" | "thumbnails" | "bookmarks" | "chest";
export type RightPanel = "properties" | "measurements" | "search";
export type PageDialog = "rotate" | "extract" | "delete" | "flatten";
export type AfterSaving = "close" | "quit" | "update";
export type Dialog = { kind: "scale"; distance: number | null; pages?: number[] } | { kind: "unsaved"; docIds: number[]; after: AfterSaving } | { kind: "link"; markup: Markup; fresh: boolean } | { kind: "overlay" } | { kind: "shortcuts" } | { kind: "goto" } | { kind: "author" } | { kind: "pages"; op: PageDialog; pages?: number[] } | { kind: "ocr"; pages?: number[] } | { kind: "print"; pages?: number[] } | { kind: "labels"; plan: LabelPlan } | { kind: "region"; plan: LabelPlan } | { kind: "rename"; page: number } | { kind: "insert"; after?: number } | { kind: "new" } | { kind: "document" } | { kind: "toolbars" } | { kind: "recover"; files: Rescued[] } | { kind: "setup"; pages?: number[] } | { kind: "replace"; pages?: number[]; path: string; total: number } | { kind: "number"; pages?: number[] } | { kind: "stamp"; pages?: number[] } | { kind: "headers" };

export type Settings = {
  author: string;
  left: LeftPanel | null;
  right: RightPanel | null;
  leftWidth: number;
  rightWidth: number;
  listOpen: boolean;
  listHeight: number;
  thumbnailWidth: number;
  wheel: "zoom" | "scroll";
  snap: boolean;
  dimmed: boolean;
  recents: string[];
  chest: ChestItem[];
  styles: Partial<Record<MarkupKind, MarkupStyle>>;
  toolbars: string[];
  hiddenTools: string[];
  toolbarsLocked: boolean;
  columnWidths: Record<string, number>;
  hiddenColumns: string[];
  shut: string[];
  reopen: string[];
  colors: string[];
};

type State = {
  docs: Doc[];
  panes: Pane[];
  focused: number;
  split: "none" | "vertical" | "horizontal";
  fit: Fit;
  tool: Tool;
  sticky: boolean;
  selection: string[];
  editing: string | null;
  replying: { markup: string; reply: string | null } | null;
  draft: Draft | null;
  preview: Markup[] | null;
  lasso: { page: number; a: PagePoint; b: PagePoint } | null;
  textRects: { page: number; rects: Rect[]; text: string } | null;
  reuse: boolean;
  markupsHidden: boolean;
  pagesCopied: boolean;
  pickedPages: number[];
  pickedMark: Bookmark | null;
  namingMark: Bookmark | null;
  update: { version: string; progress: number | null; ready: boolean } | null;
  focus: (Focus | null)[];
  zoomRequest: { pane: number; kind: "in" | "out" | "fit"; key: number } | null;
  snapped: { point: PagePoint; kind: SnapKind } | null;
  hits: SearchHit[];
  activeHit: number;
  dialog: Dialog | null;
  notice: string | null;
  busy: string | null;
  dropping: boolean;
  settings: Settings;
};

const SETTINGS_KEY = "blueprint.settings";

export const DEFAULT_TOOLBARS = ["File", "Rotation", "Advanced", "Text", "Shapes", "Measure"];
const DEFAULTS: Settings = {
  author: "",
  left: "thumbnails",
  right: null,
  leftWidth: 384,
  rightWidth: 380,
  listOpen: false,
  listHeight: 260,
  thumbnailWidth: 160,
  wheel: "zoom",
  snap: true,
  dimmed: false,
  recents: [],
  chest: [],
  styles: {},
  toolbars: DEFAULT_TOOLBARS,
  hiddenTools: [],
  toolbarsLocked: false,
  columnWidths: {},
  hiddenColumns: ["label", "measured"],
  shut: [],
  reopen: [],
  colors: [],
};

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
}

export const emptyPane = (): Pane => ({ docId: null, page: 1, back: [], forward: [] });

export const useStore = create<State>(() => ({
  docs: [],
  panes: [emptyPane()],
  focused: 0,
  split: "none",
  fit: "page",
  tool: { kind: "pan" },
  sticky: false,
  reuse: false,
  markupsHidden: false,
  pagesCopied: false,
  pickedPages: [],
  pickedMark: null,
  namingMark: null,
  update: null,
  selection: [],
  editing: null,
  replying: null,
  draft: null,
  preview: null,
  lasso: null,
  textRects: null,
  focus: [null, null],
  zoomRequest: null,
  snapped: null,
  hits: [],
  activeHit: -1,
  dialog: null,
  notice: null,
  busy: null,
  dropping: false,
  settings: loadSettings(),
}));

export const get = useStore.getState;
export const set = useStore.setState;
export const useSlice = <T,>(pick: (state: State) => T) => useStore(useShallow(pick));
export type { State };

export function setSettings(change: Partial<Settings>) {
  const settings = { ...get().settings, ...change };
  set({ settings });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export const paneDoc = (state: State, pane = state.focused): Doc | null => state.docs.find((doc) => doc.id === state.panes[pane]?.docId) ?? null;
export const activeDoc = (state: State) => paneDoc(state);
export const activePage = (state: State) => state.panes[state.focused]?.page ?? 1;
export const pagesPicked = (state: State) => (state.pickedPages.length ? [...state.pickedPages].sort((a, b) => a - b) : [activePage(state)]);
export const scaleOf = (doc: Doc | null, page: number): SheetScale | null => doc?.present.scales[page] ?? null;
export const isDirty = (doc: Doc) => doc.altered || doc.present !== doc.saved;
export const styleFor = (state: State, kind: MarkupKind): MarkupStyle => state.settings.styles[kind] ?? defaultStyle(kind);
export const selected = (state: State): Markup[] => {
  const doc = activeDoc(state);
  if (!doc || !state.selection.length) return [];
  const ids = new Set(state.selection);
  return doc.present.markups.filter((markup) => ids.has(markup.id));
};

export const changeDoc = (id: number, change: Partial<Doc>) => set((s) => ({ docs: s.docs.map((doc) => (doc.id === id ? { ...doc, ...change } : doc)) }));

export function fail(error: unknown) {
  set({ notice: error instanceof Error ? error.message : String(error), busy: null });
}
