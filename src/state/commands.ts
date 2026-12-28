import { chooseTarget, backend, mac } from "../bridge";
import { formatQuantity, quantityOf } from "../markup/measure";
import { CUTTABLE, defaultStyle, LABELS, MEASURES, type MarkupKind } from "../markup/types";
import { mapPoints } from "../markup/edit";
import { addMark } from "./bookmarks";
import { copy, cut, duplicate, paste, selectAll } from "./clipboard";
import { changePages, closeDoc, copyPages, cutPages, goToPage, insertPages, nextKey, openDialog, putMarkups, redo, record, removeMarkups, saveDoc, setSplit, travel, undo } from "./documents";
import { activeDoc, activePage, fail, get, pagesPicked, isDirty, scaleOf, selected, set, setSettings, type ChestItem, type PageDialog, type State } from "./store";
import { copySnapshot, emailPages, repairPdf, startReplace } from "./pageTools";
import { summaryPdf } from "./summary";
import { pickPicture, setTool, STAMPS } from "./tools";
import { lookForUpdate } from "./updates";

export type Command = { id: string; label: string; keys?: string; run: () => void; on?: (s: State) => boolean; ready?: (s: State) => boolean; measure?: boolean; later?: boolean };

const hasDoc = (s: State) => activeDoc(s) !== null;
const hasSelection = (s: State) => s.selection.length > 0;
const doc = () => activeDoc(get());

const TYPEWRITER = "typewriter";
const typewriter = (): ChestItem => ({ id: TYPEWRITER, kind: "text", subject: "Typewriter", text: "", style: { ...defaultStyle("text"), lineWidth: 0 }, set: "mine" });
const stampItem = (text: string): ChestItem => {
  const style = defaultStyle("stamp");
  return { id: `stamp:${text}`, kind: "stamp", subject: "Stamp", text, style: { ...style, ...(/REJECT|VOID|NOT|REVISE/.test(text) ? {} : { color: "#0070c0", textColor: "#0070c0" }) }, set: "mine" };
};
export const STAMP_ITEMS = STAMPS.map(stampItem);

const later = (id: string, label: string, keys?: string, measure = false): Command => ({ id, label, keys, measure, later: true, ready: () => false, run: () => {} });
const pagesDialog = (op: PageDialog) => () => set({ dialog: { kind: "pages", op } });
export function openLabels(pages: number[] | null = null, making: "labels" | "bookmarks" = "labels") {
  const current = doc();
  if (current) set({ dialog: { kind: "labels", plan: { making, from: making === "bookmarks" ? "labels" : current.bookmarks.some((mark) => mark.page) ? "bookmarks" : "region", regions: [], pattern: "", pages } } });
}
const repeating = (s: State) => s.reuse || s.sticky || (s.tool.kind === "draw" && MEASURES.has(s.tool.markup));
const toggleReuse = () => set((s) => ({ reuse: !s.reuse, sticky: false }));

export function reorder(front: boolean) {
  const ids = new Set(get().selection);
  record((snapshot) => {
    const moving = snapshot.markups.filter((m) => ids.has(m.id)).map((m) => ({ ...m, native: false }));
    const rest = snapshot.markups.filter((m) => !ids.has(m.id));
    return { ...snapshot, markups: front ? [...rest, ...moving] : [...moving, ...rest] };
  });
}

const draws = (markup: MarkupKind, keys?: string, measure = false): Command => ({
  id: `draw.${markup}`,
  label: LABELS[markup].replace(" Measurement", ""),
  keys,
  measure,
  ready: hasDoc,
  on: (s) => s.tool.kind === "draw" && s.tool.markup === markup && !s.tool.cutout && s.tool.preset?.id !== TYPEWRITER,
  run: () => setTool({ kind: "draw", markup }),
});

const cuts = (id: string, label: string, markup: "polygon" | "ellipse"): Command => ({
  id,
  label,
  measure: true,
  ready: (s) => !!activeDoc(s)?.present.markups.some((m) => CUTTABLE.has(m.kind)),
  on: (s) => s.tool.kind === "draw" && !!s.tool.cutout && s.tool.markup === markup,
  run: () => setTool({ kind: "draw", markup, cutout: true }),
});

const zoom = (kind: "in" | "out" | "fit") => set((s) => ({ zoomRequest: { pane: s.focused, kind, key: nextKey() } }));
const fitTo = (fit: "page" | "width") => (get().fit === fit ? zoom("fit") : set({ fit }));

const shift = (step: -1 | 1) => {
  const chosen = selected(get());
  const current = doc();
  if (!current || !chosen.length) return;
  putMarkups(chosen.map((markup) => mapPoints(markup, (p) => ({ x: p.x + step, y: p.y }))));
};

const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export async function exportList(pages?: number[]) {
  const current = doc();
  if (!current) return;
  const rows = [["Subject", "Page Label", "Page", "Author", "Date", "Status", "Color", "Measurement", "Value", "Unit", "Text", "Comments"]];
  for (const m of current.present.markups.filter((one) => !pages || pages.includes(one.page)).sort((a, b) => a.page - b.page)) {
    const quantity = quantityOf(m, scaleOf(current, m.page));
    rows.push([m.subject, current.pages[m.page - 1]?.label ?? "", String(m.page), m.author, m.modified ? new Date(m.modified).toLocaleString() : "", m.status, m.style.color, quantity ? formatQuantity(quantity, scaleOf(current, m.page)?.precision) : "", quantity ? String(Math.round(quantity.value * 1000) / 1000) : "", quantity?.unit ?? "", m.text, m.comment]);
  }
  const path = await chooseTarget(current.path.replace(/\.pdf$/i, "") + " Markups.csv", "csv");
  if (path) await backend.writeText(path, `\ufeff${rows.map((row) => row.map(quote).join(",")).join("\r\n")}`).catch(fail);
}

export const COMMANDS: Command[] = [
  { id: "file.new", label: "New PDF…", keys: "mod+n", run: () => set({ dialog: { kind: "new" } }) },
  { id: "file.print", label: "Print…", keys: "mod+p", ready: hasDoc, run: () => set({ dialog: { kind: "print" } }) },
  { id: "file.email", label: "Email…", ready: hasDoc, run: () => void emailPages(null) },
  { id: "file.summary", label: "Markup Summary to PDF…", ready: (s) => !!activeDoc(s)?.present.markups.length, run: () => void summaryPdf(null) },
  later("file.notebook", "Notebook"),
  { id: "file.open", label: "Open…", keys: "mod+o", run: () => void openDialog() },
  { id: "file.save", label: "Save", keys: "mod+s", ready: (s) => !!activeDoc(s) && isDirty(activeDoc(s)!), run: () => doc() && void saveDoc(doc()!.id) },
  { id: "file.saveAs", label: "Save As…", keys: "mod+shift+s", ready: hasDoc, run: () => doc() && void saveDoc(doc()!.id, true) },
  { id: "file.close", label: "Close", keys: "mod+w", ready: hasDoc, run: () => doc() && closeDoc(doc()!.id) },
  { id: "file.export", label: "Export Markups List to CSV…", ready: (s) => !!activeDoc(s)?.present.markups.length, run: () => void exportList() },
  { id: "edit.undo", label: "Undo", keys: "mod+z", ready: (s) => !!activeDoc(s)?.past.length, run: undo },
  { id: "edit.redo", label: "Redo", keys: mac ? "mod+shift+z" : "mod+y", ready: (s) => !!activeDoc(s)?.future.length, run: redo },
  { id: "edit.cut", label: "Cut", keys: "mod+x", ready: hasSelection, run: cut },
  { id: "edit.copy", label: "Copy", keys: "mod+c", ready: (s) => hasSelection(s) || !!s.textRects, run: copy },
  { id: "edit.paste", label: "Paste", keys: "mod+v", ready: hasDoc, run: () => paste() },
  { id: "edit.duplicate", label: "Duplicate", ready: hasSelection, run: duplicate },
  { id: "edit.selectAll", label: "Select All Markups on Page", keys: "mod+a", ready: hasDoc, run: selectAll },
  { id: "edit.delete", label: "Delete", keys: "Delete", ready: hasSelection, run: () => removeMarkups(get().selection) },
  { id: "edit.find", label: "Search", keys: "mod+f", ready: hasDoc, run: () => { setSettings({ right: "search" }); window.setTimeout(() => document.querySelector<HTMLInputElement>("#search-field")?.select()); } },
  { id: "view.pan", label: "Pan", keys: "shift+v", ready: hasDoc, on: (s) => s.tool.kind === "pan", run: () => setTool({ kind: "pan" }) },
  { id: "view.select", label: "Select", keys: "v", ready: hasDoc, on: (s) => s.tool.kind === "select", run: () => setTool({ kind: "select" }) },
  { id: "view.selectText", label: "Select Text", keys: "shift+t", ready: hasDoc, on: (s) => s.tool.kind === "selectText", run: () => setTool({ kind: "selectText" }) },
  { id: "view.zoom", label: "Zoom", keys: "z", ready: hasDoc, on: (s) => s.tool.kind === "zoom", run: () => setTool({ kind: "zoom" }) },
  { id: "view.zoomIn", label: "Zoom In", keys: "mod+=", ready: hasDoc, run: () => zoom("in") },
  { id: "view.zoomOut", label: "Zoom Out", keys: "mod+-", ready: hasDoc, run: () => zoom("out") },
  { id: "view.fitPage", label: "Fit Page", keys: "mod+9", ready: hasDoc, on: (s) => s.fit === "page", run: () => fitTo("page") },
  { id: "view.fitWidth", label: "Fit Width", keys: "mod+0", ready: hasDoc, on: (s) => s.fit === "width", run: () => fitTo("width") },
  { id: "view.single", label: "Unsplit", ready: hasDoc, on: (s) => s.split === "none", run: () => setSplit("none") },
  { id: "view.splitVertical", label: "Split Vertical", keys: "mod+2", ready: hasDoc, on: (s) => s.split === "vertical", run: () => setSplit(get().split === "vertical" ? "none" : "vertical") },
  { id: "view.splitHorizontal", label: "Split Horizontal", keys: "mod+shift+2", ready: hasDoc, on: (s) => s.split === "horizontal", run: () => setSplit(get().split === "horizontal" ? "none" : "horizontal") },
  { id: "view.first", label: "First Page", keys: "Home", ready: (s) => hasDoc(s) && activePage(s) > 1, run: () => goToPage(1) },
  { id: "view.previous", label: "Previous Page", keys: "PageUp", ready: (s) => hasDoc(s) && activePage(s) > 1, run: () => goToPage(activePage(get()) - 1, { remember: false }) },
  { id: "view.next", label: "Next Page", keys: "PageDown", ready: (s) => activePage(s) < (activeDoc(s)?.pages.length ?? 0), run: () => goToPage(activePage(get()) + 1, { remember: false }) },
  { id: "view.last", label: "Last Page", keys: "End", ready: (s) => activePage(s) < (activeDoc(s)?.pages.length ?? 0), run: () => goToPage(doc()?.pages.length ?? 1) },
  { id: "view.back", label: "Previous View", keys: "alt+ArrowLeft", ready: (s) => !!s.panes[s.focused]?.back.length, run: () => travel("back") },
  { id: "view.forward", label: "Next View", keys: "alt+ArrowRight", ready: (s) => !!s.panes[s.focused]?.forward.length, run: () => travel("forward") },
  { id: "view.goto", label: "Go to Page…", keys: "mod+g", ready: hasDoc, run: () => set({ dialog: { kind: "goto" } }) },
  { id: "view.dim", label: "Dark Page Background", on: (s) => s.settings.dimmed, run: () => setSettings({ dimmed: !get().settings.dimmed }) },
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
  { id: "document.rotateRight", label: "Rotate Clockwise", keys: "mod+shift+=", ready: hasDoc, run: () => void changePages({ kind: "rotate", pages: [activePage(get())], degrees: 90 }) },
  { id: "document.rotateLeft", label: "Rotate Counterclockwise", keys: "mod+shift+-", ready: hasDoc, run: () => void changePages({ kind: "rotate", pages: [activePage(get())], degrees: -90 }) },
  { id: "document.properties", label: "Document Properties", keys: "mod+d", ready: hasDoc, run: () => set({ dialog: { kind: "document" } }) },
  { id: "document.setup", label: "Page Setup…", ready: hasDoc, run: () => set({ dialog: { kind: "setup" } }) },
  { id: "document.snapshot", label: "Copy Page to Snapshot", keys: "mod+alt+c", ready: hasDoc, run: () => void copySnapshot(activePage(get())) },
  { id: "document.stamp", label: "Apply Stamp…", ready: hasDoc, run: () => set({ dialog: { kind: "stamp" } }) },
  { id: "bookmarks.add", label: "Add Bookmark", keys: "mod+b", ready: hasDoc, run: () => { setSettings({ left: "bookmarks" }); addMark(); } },
  { id: "document.rotate", label: "Rotate Pages…", keys: "mod+shift+r", ready: hasDoc, run: pagesDialog("rotate") },
  { id: "document.insertBlank", label: "Blank Pages…", keys: "mod+shift+n", ready: hasDoc, run: () => set({ dialog: { kind: "insert" } }) },
  { id: "document.insertPages", label: "Pages…", keys: "mod+shift+i", ready: hasDoc, run: () => void insertPages(activePage(get())) },
  { id: "document.extract", label: "Extract Pages…", keys: "mod+shift+x", ready: hasDoc, run: pagesDialog("extract") },
  { id: "document.cutPages", label: "Cut Pages", ready: (s) => pagesPicked(s).length < (activeDoc(s)?.pages.length ?? 0), run: () => void cutPages(pagesPicked(get())) },
  { id: "document.copyPages", label: "Copy Pages", ready: hasDoc, run: () => void copyPages(pagesPicked(get())) },
  { id: "document.pastePages", label: "Paste Pages", ready: (s) => hasDoc(s) && s.pagesCopied, run: () => void changePages({ kind: "paste", after: pagesPicked(get()).at(-1)!, path: null }) },
  later("document.split", "Split Document…"),
  { id: "document.replace", label: "Replace Pages…", keys: "mod+shift+y", ready: hasDoc, run: () => void startReplace() },
  { id: "document.delete", label: "Delete Pages…", keys: "mod+shift+d", ready: (s) => (activeDoc(s)?.pages.length ?? 0) > 1, run: pagesDialog("delete") },
  later("document.crop", "Crop Pages…", "shift+alt+o"),
  { id: "document.number", label: "Number Pages…", ready: hasDoc, run: () => set({ dialog: { kind: "number" } }) },
  { id: "document.labels", label: "Create Page Labels…", ready: hasDoc, run: () => openLabels() },
  { id: "document.headers", label: "Headers & Footers…", ready: (s) => !!activeDoc(s)?.info, run: () => set({ dialog: { kind: "headers" } }) },
  later("document.security", "Security…", "mod+l"),
  later("document.compare", "Compare Documents…"),
  { id: "document.overlay", label: "Overlay Pages…", ready: hasDoc, run: () => set({ dialog: { kind: "overlay" } }) },
  { id: "document.ocr", label: "OCR…", keys: "mod+shift+o", ready: hasDoc, run: () => set({ dialog: { kind: "ocr" } }) },
  later("document.script", "Script…"),
  later("document.translate", "Translate Markups…"),
  later("document.colors", "Color Processing"),
  later("document.reduce", "Reduce File Size…"),
  { id: "document.repair", label: "Repair PDF", ready: hasDoc, run: () => void repairPdf() },
  later("document.archive", "Archive as PDF/A…"),
  { id: "document.flatten", label: "Flatten…", keys: "mod+shift+m", ready: (s) => !!activeDoc(s)?.present.markups.length, run: pagesDialog("flatten") },
  later("document.unflatten", "Unflatten", "mod+shift+u"),
  { id: "tools.typewriter", label: "Typewriter", keys: "w", ready: hasDoc, on: (s) => s.tool.kind === "draw" && s.tool.preset?.id === TYPEWRITER, run: () => setTool({ kind: "draw", markup: "text", preset: typewriter() }) },
  later("tools.note", "Note", "n"),
  later("tools.eraser", "Eraser", "shift+e"),
  { id: "tools.image", label: "Image", ready: hasDoc, on: (s) => s.tool.kind === "draw" && s.tool.markup === "image", run: pickPicture },
  later("tools.snapshot", "Snapshot", "g"),
  later("tools.flag", "Flag", "shift+f"),
  later("tools.content", "PDF Content"),
  later("tools.sketch", "Sketch to Scale"),
  later("tools.form", "Form"),
  later("tools.signature", "Signature"),
  { ...draws("link", "shift+h"), id: "tools.link" },
  later("tools.attach", "File Attachment", "f"),
  { id: "tools.reuse", label: "Reuse", on: repeating, run: toggleReuse },
  { id: "measure.reuse", label: "Reuse", measure: true, on: repeating, run: toggleReuse },
  later("measure.radius3", "3-Point Radius", undefined, true),
  cuts("measure.polygonCutout", "Polygon Cutout", "polygon"),
  cuts("measure.ellipseCutout", "Ellipse Cutout", "ellipse"),
  later("measure.fill", "Dynamic Fill", "j", true),
  { id: "order.front", label: "Bring to Front", ready: hasSelection, run: () => reorder(true) },
  { id: "order.back", label: "Send to Back", ready: hasSelection, run: () => reorder(false) },
  ...STAMP_ITEMS.map((item): Command => ({ id: item.id, label: item.text, ready: hasDoc, on: (s) => s.tool.kind === "draw" && s.tool.preset?.id === item.id, run: () => setTool({ kind: "draw", markup: "stamp", preset: item }) })),
  { id: "toolbars.lock", label: "Lock", on: (s) => s.settings.toolbarsLocked, run: () => setSettings({ toolbarsLocked: !get().settings.toolbarsLocked }) },
  { id: "toolbars.customize", label: "Customize…", run: () => set({ dialog: { kind: "toolbars" } }) },
  draws("text", "t"),
  draws("highlight", "h"),
  draws("pen", "p"),
  draws("callout", "q"),
  draws("cloud", "c"),
  draws("cloudplus", "k"),
  draws("stamp", "s"),
  draws("line", "l"),
  draws("arrow", "a"),
  draws("arc", "shift+c"),
  draws("polyline", "shift+n"),
  draws("dimension", "shift+l"),
  draws("rectangle", "r"),
  draws("ellipse", "e"),
  draws("polygon", "shift+p"),
  { id: "measure.calibrate", label: "Calibrate", measure: true, ready: hasDoc, on: (s) => s.tool.kind === "calibrate", run: () => setTool({ kind: "calibrate" }) },
  { id: "measure.scale", label: "Set Scale…", measure: true, ready: hasDoc, run: () => set({ dialog: { kind: "scale", distance: null } }) },
  draws("length", "shift+alt+l", true),
  draws("polylength", "shift+alt+q", true),
  draws("area", "shift+alt+a", true),
  draws("perimeter", "shift+alt+p", true),
  draws("diameter", "shift+alt+d", true),
  { ...draws("radius", undefined, true), label: "Center Radius" },
  draws("angle", "shift+alt+g", true),
  draws("volume", "shift+alt+v", true),
  draws("count", "shift+alt+c", true),
  { id: "tools.nudgeLeft", label: "Nudge Left", keys: "shift+ArrowLeft", ready: hasSelection, run: () => shift(-1) },
  { id: "tools.nudgeRight", label: "Nudge Right", keys: "shift+ArrowRight", ready: hasSelection, run: () => shift(1) },
  { id: "help.shortcuts", label: "Keyboard Shortcuts", run: () => set({ dialog: { kind: "shortcuts" } }) },
  { id: "help.update", label: "Check for Updates…", run: () => void lookForUpdate(true) },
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


export const TOOLBARS: Record<string, string[]> = {
  Advanced: ["document.flatten", "tools.link", "tools.attach"],
  "Advanced Text": [],
  Alignment: [],
  Appearance: [],
  "Control Point": [],
  "Digital Signature": [],
  Document: ["document.insertBlank", "document.extract", "document.delete"],
  "Document Management": [],
  Edit: ["edit.undo", "edit.redo", "edit.cut", "edit.copy", "edit.paste", "edit.delete"],
  File: ["file.new", "file.open", "file.save", "file.print", "file.email", "file.notebook"],
  Font: [],
  Form: [],
  "Line Style": [],
  Links: [],
  Measure: ["measure.reuse", "measure.scale", "|", "draw.length", "draw.polylength", "draw.area", "draw.perimeter", "draw.diameter", "draw.angle", "draw.radius", "draw.volume", "draw.count", "|", "measure.polygonCutout", "measure.ellipseCutout", "measure.fill"],
  Order: ["order.front", "order.back"],
  Redaction: [],
  Rotation: ["document.rotateLeft", "document.rotateRight"],
  Shapes: ["draw.line", "draw.arrow", "draw.arc", "draw.polyline", "draw.dimension", "draw.rectangle", "draw.ellipse", "draw.polygon"],
  Sketch: [],
  Text: ["draw.text", "draw.highlight", "draw.pen", "draw.cloudplus", "draw.cloud", "draw.callout", "draw.stamp", "tools.image", "tools.snapshot"],
  Zoom: ["view.zoomIn", "view.zoomOut", "view.fitPage", "view.fitWidth"],
};

for (const [name, ids] of Object.entries(TOOLBARS)) {
  COMMANDS.push({
    id: `toolbar.${name}`,
    label: name,
    later: !ids.length,
    ready: () => ids.length > 0,
    on: (s) => s.settings.toolbars.includes(name),
    run: () => {
      const { toolbars } = get().settings;
      setSettings({ toolbars: toolbars.includes(name) ? toolbars.filter((n) => n !== name) : [...toolbars, name] });
    },
  });
}

export const TOOLBAR_MENU = [...Object.keys(TOOLBARS).map((name) => `toolbar.${name}`), "-", "toolbars.lock", "toolbars.customize"];

export type MenuEntry = string | { label: string; entries: MenuEntry[]; icon?: string };
export const MENUS: [string, MenuEntry[]][] = [
  ["Blueprint", ["help.author", "toolbars.customize", "help.shortcuts"]],
  ["File", ["file.new", "file.open", "-", "file.save", "file.saveAs", "file.export", "file.summary", "-", "file.print", "file.email", "-", "file.close"]],
  ["Edit", ["edit.undo", "edit.redo", "-", "edit.cut", "edit.copy", "edit.paste", "edit.duplicate", "edit.delete", "-", "order.front", "order.back", "-", "edit.selectAll", "edit.find"]],
  ["View", ["view.pan", "view.select", "view.selectText", "view.zoom", "-", "view.zoomIn", "view.zoomOut", "view.fitPage", "view.fitWidth", "-", "view.first", "view.previous", "view.next", "view.last", "view.goto", "view.back", "view.forward", "-", "view.single", "view.splitVertical", "view.splitHorizontal", "-", "view.dim", "view.wheel", "view.snap"]],
  ["Document", [
    "document.properties", "-", "document.setup", "document.rotate", "-", "document.cutPages", "document.copyPages", "document.pastePages", "-", { label: "Insert", entries: ["document.insertBlank", "document.insertPages"] }, "document.extract", "document.split", "document.replace", "document.delete", "document.crop", "document.number", "document.labels", "-",
    "document.headers", "document.security", "-", "document.compare", "document.overlay", "-", "document.ocr", "-", "document.script", "-", "document.translate", "document.colors", "-", "document.reduce", "document.repair", "document.archive", "-", "document.flatten", "document.unflatten",
  ]],
  ["Tools", [
    { label: "Markup", entries: ["draw.text", "tools.typewriter", "tools.note", "draw.callout", "-", "draw.pen", "draw.highlight", "tools.eraser", "-", "draw.line", "draw.arrow", "draw.arc", "draw.polyline", "draw.dimension", "-", "draw.rectangle", "draw.ellipse", "draw.polygon", "-", "draw.cloud", "draw.cloudplus", "-", "tools.image", "-", "tools.flag", "-", "tools.content"] },
    { label: "Stamp", icon: "tools.stamps", entries: STAMP_ITEMS.map((item) => item.id) },
    { label: "Measure", entries: ["measure.scale", "-", "draw.length", "draw.polylength", "draw.area", "draw.perimeter", "draw.diameter", "draw.radius", "measure.radius3", "draw.angle", "draw.volume", "-", "measure.polygonCutout", "measure.ellipseCutout", "-", "draw.count", "-", "measure.fill"] },
    "tools.sketch", "tools.form", "tools.signature", "-", "tools.link", "tools.attach", "-", { label: "Toolbars", entries: TOOLBAR_MENU }, "-", "tools.reuse",
  ]],
  ["Window", ["panel.files", "panel.thumbnails", "panel.bookmarks", "panel.chest", "-", "panel.properties", "panel.measurements", "panel.search", "-", "panel.list"]],
  ["Help", ["help.shortcuts", "help.update"]],
];
