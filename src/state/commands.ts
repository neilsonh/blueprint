import {
  Angle, ArrowClockwise, ArrowCounterClockwise, ArrowUpRight, BezierCurve, BoundingBox, ChatText, Circle, CircleHalf, ClipboardText, Cloud, Copy, CornersOut, CrosshairSimple, Cube, Cursor, CursorText, Export, FilePlus,
  FloppyDisk, FloppyDiskBack, FolderOpen, Hand, Hash, Highlighter, LineSegment, LineSegments, MagnifyingGlass, MagnifyingGlassMinus, MagnifyingGlassPlus, Path, PencilSimple, Polygon, Rectangle, Ruler, Scissors, Stamp, Textbox, Trash, ArrowsHorizontal, ArrowsOutLineHorizontal, type Icon,
} from "@phosphor-icons/react";
import { CloudPlus, Diameter, Radius } from "../ui/glyphs";
import { chooseTarget, backend, mac } from "../bridge";
import { formatQuantity, quantityOf } from "../markup/measure";
import { LABELS, type MarkupKind } from "../markup/types";
import { copy, cut, duplicate, paste, selectAll } from "./clipboard";
import { changePages, closeDoc, extractPages, goToPage, nextKey, openDialog, putMarkups, redo, removeMarkups, saveDoc, setSplit, travel, undo } from "./documents";
import { activeDoc, activePage, fail, get, isDirty, scaleOf, selected, set, setSettings, type State } from "./store";
import { setTool } from "./tools";

export type Command = { id: string; label: string; icon?: Icon; keys?: string; run: () => void; on?: (s: State) => boolean; ready?: (s: State) => boolean; measure?: boolean };

const hasDoc = (s: State) => activeDoc(s) !== null;
const hasSelection = (s: State) => s.selection.length > 0;
const doc = () => activeDoc(get());

const draws = (markup: MarkupKind, icon: Icon, keys?: string, measure = false): Command => ({
  id: `draw.${markup}`,
  label: LABELS[markup].replace(" Measurement", ""),
  icon,
  keys,
  measure,
  ready: hasDoc,
  on: (s) => s.tool.kind === "draw" && s.tool.markup === markup,
  run: () => setTool({ kind: "draw", markup }),
});

const zoom = (kind: "in" | "out" | "fit") => set((s) => ({ zoomRequest: { pane: s.focused, kind, key: nextKey() } }));
const fitTo = (fit: "page" | "width") => (get().fit === fit ? zoom("fit") : set({ fit }));

const shift = (step: -1 | 1) => {
  const chosen = selected(get());
  const current = doc();
  if (!current || !chosen.length) return;
  putMarkups(chosen.map((markup) => ({ ...markup, points: markup.points.map((p) => ({ x: p.x + step, y: p.y })) })));
};

const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export async function exportList() {
  const current = doc();
  if (!current) return;
  const rows = [["Subject", "Page Label", "Page", "Author", "Date", "Status", "Color", "Measurement", "Value", "Unit", "Text", "Comments"]];
  for (const m of [...current.present.markups].sort((a, b) => a.page - b.page)) {
    const quantity = quantityOf(m, scaleOf(current, m.page)?.feetPerPoint ?? null);
    rows.push([m.subject, current.pages[m.page - 1]?.label ?? "", String(m.page), m.author, m.modified ? new Date(m.modified).toLocaleString() : "", m.status, m.style.color, quantity ? formatQuantity(quantity) : "", quantity ? String(Math.round(quantity.value * 1000) / 1000) : "", quantity?.unit ?? "", m.text, m.comment]);
  }
  const path = await chooseTarget(current.path.replace(/\.pdf$/i, "") + " Markups.csv", "csv");
  if (path) await backend.writeText(path, `\ufeff${rows.map((row) => row.map(quote).join(",")).join("\r\n")}`).catch(fail);
}

export const COMMANDS: Command[] = [
  { id: "file.open", label: "Open…", icon: FolderOpen, keys: "mod+o", run: () => void openDialog() },
  { id: "file.save", label: "Save", icon: FloppyDisk, keys: "mod+s", ready: (s) => !!activeDoc(s) && isDirty(activeDoc(s)!), run: () => doc() && void saveDoc(doc()!.id) },
  { id: "file.saveAs", label: "Save As…", icon: FloppyDiskBack, keys: "mod+shift+s", ready: hasDoc, run: () => doc() && void saveDoc(doc()!.id, true) },
  { id: "file.close", label: "Close", keys: "mod+w", ready: hasDoc, run: () => doc() && closeDoc(doc()!.id) },
  { id: "file.export", label: "Export Markups List to CSV…", icon: Export, ready: (s) => !!activeDoc(s)?.present.markups.length, run: () => void exportList() },
  { id: "edit.undo", label: "Undo", icon: ArrowCounterClockwise, keys: "mod+z", ready: (s) => !!activeDoc(s)?.past.length, run: undo },
  { id: "edit.redo", label: "Redo", icon: ArrowClockwise, keys: mac ? "mod+shift+z" : "mod+y", ready: (s) => !!activeDoc(s)?.future.length, run: redo },
  { id: "edit.cut", label: "Cut", icon: Scissors, keys: "mod+x", ready: hasSelection, run: cut },
  { id: "edit.copy", label: "Copy", icon: Copy, keys: "mod+c", ready: (s) => hasSelection(s) || !!s.textRects, run: copy },
  { id: "edit.paste", label: "Paste", icon: ClipboardText, keys: "mod+v", ready: hasDoc, run: () => paste() },
  { id: "edit.duplicate", label: "Duplicate", keys: "mod+d", ready: hasSelection, run: duplicate },
  { id: "edit.selectAll", label: "Select All Markups on Page", keys: "mod+a", ready: hasDoc, run: selectAll },
  { id: "edit.delete", label: "Delete", icon: Trash, keys: "Delete", ready: hasSelection, run: () => removeMarkups(get().selection) },
  { id: "edit.find", label: "Search", icon: MagnifyingGlass, keys: "mod+f", ready: hasDoc, run: () => { setSettings({ right: "search" }); window.setTimeout(() => document.querySelector<HTMLInputElement>("#search-field")?.select()); } },
  { id: "view.pan", label: "Pan", icon: Hand, keys: "shift+v", ready: hasDoc, on: (s) => s.tool.kind === "pan", run: () => setTool({ kind: "pan" }) },
  { id: "view.select", label: "Select", icon: Cursor, keys: "v", ready: hasDoc, on: (s) => s.tool.kind === "select", run: () => setTool({ kind: "select" }) },
  { id: "view.selectText", label: "Select Text", icon: CursorText, keys: "shift+t", ready: hasDoc, on: (s) => s.tool.kind === "selectText", run: () => setTool({ kind: "selectText" }) },
  { id: "view.zoom", label: "Zoom", icon: MagnifyingGlassPlus, keys: "z", ready: hasDoc, on: (s) => s.tool.kind === "zoom", run: () => setTool({ kind: "zoom" }) },
  { id: "view.zoomIn", label: "Zoom In", icon: MagnifyingGlassPlus, keys: "mod+=", ready: hasDoc, run: () => zoom("in") },
  { id: "view.zoomOut", label: "Zoom Out", icon: MagnifyingGlassMinus, keys: "mod+-", ready: hasDoc, run: () => zoom("out") },
  { id: "view.fitPage", label: "Fit Page", icon: CornersOut, keys: "mod+9", ready: hasDoc, on: (s) => s.fit === "page", run: () => fitTo("page") },
  { id: "view.fitWidth", label: "Fit Width", icon: ArrowsHorizontal, keys: "mod+0", ready: hasDoc, on: (s) => s.fit === "width", run: () => fitTo("width") },
  { id: "view.single", label: "Unsplit", ready: hasDoc, on: (s) => s.split === "none", run: () => setSplit("none") },
  { id: "view.splitVertical", label: "Split Vertical", keys: "mod+2", ready: hasDoc, on: (s) => s.split === "vertical", run: () => setSplit(get().split === "vertical" ? "none" : "vertical") },
  { id: "view.splitHorizontal", label: "Split Horizontal", keys: "mod+shift+2", ready: hasDoc, on: (s) => s.split === "horizontal", run: () => setSplit(get().split === "horizontal" ? "none" : "horizontal") },
  { id: "view.first", label: "First Page", keys: "Home", ready: hasDoc, run: () => goToPage(1) },
  { id: "view.previous", label: "Previous Page", keys: "PageUp", ready: hasDoc, run: () => goToPage(activePage(get()) - 1, { remember: false }) },
  { id: "view.next", label: "Next Page", keys: "PageDown", ready: hasDoc, run: () => goToPage(activePage(get()) + 1, { remember: false }) },
  { id: "view.last", label: "Last Page", keys: "End", ready: hasDoc, run: () => goToPage(doc()?.pages.length ?? 1) },
  { id: "view.back", label: "Previous View", keys: "alt+ArrowLeft", ready: (s) => !!s.panes[s.focused]?.back.length, run: () => travel("back") },
  { id: "view.forward", label: "Next View", keys: "alt+ArrowRight", ready: (s) => !!s.panes[s.focused]?.forward.length, run: () => travel("forward") },
  { id: "view.goto", label: "Go to Page…", keys: "mod+g", ready: hasDoc, run: () => set({ dialog: { kind: "goto" } }) },
  { id: "view.dim", label: "Dark Page Background", icon: CircleHalf, on: (s) => s.settings.dimmed, run: () => setSettings({ dimmed: !get().settings.dimmed }) },
  { id: "view.wheel", label: "Mouse Wheel Zooms", on: (s) => s.settings.wheel === "zoom", run: () => setSettings({ wheel: get().settings.wheel === "zoom" ? "scroll" : "zoom" }) },
  { id: "view.snap", label: "Snap to Content", on: (s) => s.settings.snap, run: () => setSettings({ snap: !get().settings.snap }) },
  { id: "panel.files", label: "File Access", on: (s) => s.settings.left === "files", run: () => toggleLeft("files") },
  { id: "panel.thumbnails", label: "Thumbnails", keys: "alt+t", on: (s) => s.settings.left === "thumbnails", run: () => toggleLeft("thumbnails") },
  { id: "panel.bookmarks", label: "Bookmarks", keys: "alt+b", on: (s) => s.settings.left === "bookmarks", run: () => toggleLeft("bookmarks") },
  { id: "panel.chest", label: "Tool Chest", keys: "alt+x", on: (s) => s.settings.left === "chest", run: () => toggleLeft("chest") },
  { id: "panel.list", label: "Markups List", keys: "alt+l", on: (s) => s.settings.listOpen, run: () => setSettings({ listOpen: !get().settings.listOpen }) },
  { id: "panel.properties", label: "Properties", keys: "alt+p", on: (s) => s.settings.right === "properties", run: () => toggleRight("properties") },
  { id: "panel.measurements", label: "Measurements", keys: "alt+u", on: (s) => s.settings.right === "measurements", run: () => toggleRight("measurements") },
  { id: "panel.search", label: "Search", keys: "alt+1", on: (s) => s.settings.right === "search", run: () => toggleRight("search") },
  { id: "document.rotateRight", label: "Rotate Page Clockwise", icon: ArrowClockwise, keys: "mod+shift+=", ready: hasDoc, run: () => void changePages({ kind: "rotate", pages: [activePage(get())], degrees: 90 }) },
  { id: "document.rotateLeft", label: "Rotate Page Counterclockwise", icon: ArrowCounterClockwise, keys: "mod+shift+-", ready: hasDoc, run: () => void changePages({ kind: "rotate", pages: [activePage(get())], degrees: -90 }) },
  { id: "document.extract", label: "Extract Page…", icon: FilePlus, ready: hasDoc, run: () => void extractPages([activePage(get())]) },
  { id: "document.delete", label: "Delete Page", icon: Trash, ready: (s) => (activeDoc(s)?.pages.length ?? 0) > 1, run: () => void changePages({ kind: "delete", pages: [activePage(get())] }) },
  draws("text", Textbox, "t"),
  draws("highlight", Highlighter, "h"),
  draws("pen", PencilSimple, "p"),
  draws("callout", ChatText, "q"),
  draws("cloud", Cloud, "c"),
  draws("cloudplus", CloudPlus as Icon, "k"),
  draws("stamp", Stamp, "s"),
  draws("line", LineSegment, "l"),
  draws("arrow", ArrowUpRight, "a"),
  draws("arc", BezierCurve, "shift+c"),
  draws("polyline", LineSegments, "shift+n"),
  draws("dimension", ArrowsOutLineHorizontal, "shift+l"),
  draws("rectangle", Rectangle, "r"),
  draws("ellipse", Circle, "e"),
  draws("polygon", Polygon, "shift+p"),
  { id: "measure.calibrate", label: "Calibrate", icon: CrosshairSimple, measure: true, ready: hasDoc, on: (s) => s.tool.kind === "calibrate", run: () => setTool({ kind: "calibrate" }) },
  { id: "measure.scale", label: "Set Scale…", icon: Ruler, measure: true, ready: hasDoc, run: () => set({ dialog: { kind: "scale", distance: null } }) },
  draws("length", ArrowsOutLineHorizontal, "shift+alt+l", true),
  draws("polylength", Path, "shift+alt+q", true),
  draws("area", Polygon, "shift+alt+a", true),
  draws("perimeter", BoundingBox, "shift+alt+p", true),
  draws("diameter", Diameter as Icon, "shift+alt+d", true),
  draws("radius", Radius as Icon, "shift+alt+u", true),
  draws("angle", Angle, "shift+alt+g", true),
  draws("volume", Cube, "shift+alt+v", true),
  draws("count", Hash, "shift+alt+c", true),
  { id: "tools.nudgeLeft", label: "Nudge Left", keys: "shift+ArrowLeft", ready: hasSelection, run: () => shift(-1) },
  { id: "tools.nudgeRight", label: "Nudge Right", keys: "shift+ArrowRight", ready: hasSelection, run: () => shift(1) },
  { id: "help.shortcuts", label: "Keyboard Shortcuts", run: () => set({ dialog: { kind: "shortcuts" } }) },
  { id: "help.author", label: "Your Name on Markups…", run: () => set({ dialog: { kind: "author" } }) },
];

function toggleLeft(left: NonNullable<State["settings"]["left"]>) {
  setSettings({ left: get().settings.left === left ? null : left });
}

function toggleRight(right: NonNullable<State["settings"]["right"]>) {
  setSettings({ right: get().settings.right === right ? null : right });
}

export const command = (id: string) => COMMANDS.find((c) => c.id === id)!;

export function runCommand(id: string) {
  const found = command(id);
  if (!found.ready || found.ready(get())) found.run();
}

const signature = (event: KeyboardEvent) => {
  const plain = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.code.startsWith("Digit") ? event.code.slice(5) : event.code === "Equal" ? "=" : event.code === "Minus" ? "-" : event.key;
  return [event.metaKey || event.ctrlKey ? "mod" : "", event.shiftKey ? "shift" : "", event.altKey ? "alt" : "", plain].filter(Boolean).join("+");
};

const byKeys = new Map(COMMANDS.filter((c) => c.keys).map((c) => [c.keys!, c]));

export function commandFor(event: KeyboardEvent): Command | undefined {
  if (event.key === "Backspace" && !event.metaKey && !event.ctrlKey) return command("edit.delete");
  return byKeys.get(signature(event));
}

const SYMBOLS: Record<string, string> = mac
  ? { mod: "⌘", shift: "⇧", alt: "⌥", ArrowLeft: "←", ArrowRight: "→", PageUp: "Page Up", PageDown: "Page Down" }
  : { mod: "Ctrl", shift: "Shift", alt: "Alt", ArrowLeft: "Left", ArrowRight: "Right", PageUp: "Page Up", PageDown: "Page Down" };

export const keysText = (keys: string) => keys.split("+").map((part) => SYMBOLS[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join(mac ? "" : "+");


export const TOOLBAR: string[][] = [
  ["file.open", "file.save", "file.saveAs"],
  ["edit.undo", "edit.redo"],
  ["draw.text", "draw.highlight", "draw.pen", "draw.callout", "draw.cloud", "draw.cloudplus", "draw.stamp"],
  ["draw.line", "draw.arrow", "draw.arc", "draw.polyline", "draw.dimension", "draw.rectangle", "draw.ellipse", "draw.polygon"],
  ["measure.calibrate", "measure.scale", "draw.length", "draw.polylength", "draw.area", "draw.perimeter", "draw.diameter", "draw.radius", "draw.angle", "draw.volume", "draw.count"],
];

export const MENUS: [string, string[]][] = [
  ["File", ["file.open", "-", "file.save", "file.saveAs", "file.export", "-", "file.close"]],
  ["Edit", ["edit.undo", "edit.redo", "-", "edit.cut", "edit.copy", "edit.paste", "edit.duplicate", "edit.delete", "-", "edit.selectAll", "edit.find"]],
  ["View", ["view.zoomIn", "view.zoomOut", "view.fitPage", "view.fitWidth", "-", "view.first", "view.previous", "view.next", "view.last", "view.goto", "view.back", "view.forward", "-", "view.single", "view.splitVertical", "view.splitHorizontal", "-", "view.dim", "view.wheel"]],
  ["Document", ["document.rotateRight", "document.rotateLeft", "-", "document.extract", "document.delete"]],
  ["Tools", ["view.pan", "view.select", "view.selectText", "view.zoom", "-", "draw.text", "draw.highlight", "draw.pen", "draw.callout", "draw.cloud", "draw.cloudplus", "draw.stamp", "-", "draw.line", "draw.arrow", "draw.arc", "draw.polyline", "draw.dimension", "draw.rectangle", "draw.ellipse", "draw.polygon", "-", "view.snap"]],
  ["Measure", ["measure.calibrate", "measure.scale", "-", "draw.length", "draw.polylength", "draw.area", "draw.perimeter", "draw.diameter", "draw.radius", "draw.angle", "draw.volume", "draw.count"]],
  ["Window", ["panel.files", "panel.thumbnails", "panel.bookmarks", "panel.chest", "-", "panel.properties", "panel.measurements", "panel.search", "-", "panel.list"]],
  ["Help", ["help.shortcuts", "help.author"]],
];
