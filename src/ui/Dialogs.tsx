import { X } from "@phosphor-icons/react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { calibrated, customScale, PRECISIONS, PRESETS, type SheetScale } from "../engine/scale";
import { parsePages } from "../engine/pages";
import { formatLength, parseLength } from "../engine/units";
import { command, COMMANDS, keysText, TOOLBARS } from "../state/commands";
import { changePages, createPdf, extractPages, setLabels, setScale, settleUnsaved } from "../state/documents";
import { bookmarkLabels, createLabels, readText, regionLabel, type ReadingJob } from "../state/reading";
import { activeDoc, activePage, DEFAULT_TOOLBARS, get, set, setSettings, useSlice, useStore, type AfterSaving, type LabelPlan, type PageDialog } from "../state/store";
import { setTool } from "../state/tools";
import { jumpTo } from "./Bars";
import { ICONS } from "./glyphs";
import { LinkDialog } from "./LinkDialog";
import { OverlayDialog } from "./OverlayDialog";
import { HeadersDialog, NumberDialog, RecoverDialog, ReplaceDialog, SetupDialog, StampDialog } from "./PageDialogs";
import { PrintDialog } from "./PrintDialog";
import { NumberField } from "./StyleControls";

const close = () => set({ dialog: null });

export function Shell({ title, children, wide, className = "" }: { title: string; children: React.ReactNode; wide?: boolean; className?: string }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content className={`dialog${wide ? " wide" : ""} ${className}`} aria-describedby={undefined} onKeyDown={(event) => event.stopPropagation()} onCloseAutoFocus={(event) => event.preventDefault()}>
          <header className="dialog-head">
            <Dialog.Title className="dialog-title">{title}</Dialog.Title>
            <Dialog.Close className="dialog-close" aria-label="Close window" tabIndex={-1}><X size={14} /></Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Ratio = { preset: string; paper: string; real: string };

const ratioOf = (feetPerPoint: number | undefined): Ratio => {
  const preset = PRESETS.find((p) => Math.abs(p.feetPerPoint / (feetPerPoint ?? 0) - 1) < 1e-6)?.label ?? "";
  return { preset, paper: '1"', real: feetPerPoint ? formatLength(feetPerPoint * 72, 32) : "" };
};

function RatioRow({ label, custom, value, first, onChange }: { label: string; custom: boolean; value: Ratio; first?: boolean; onChange: (value: Ratio) => void }) {
  if (!custom)
    return (
      <select autoFocus={first} aria-label={label} value={value.preset} onChange={(event) => onChange({ ...value, preset: event.target.value })}>
        <option value="" disabled>Scale Not Set</option>
        {PRESETS.map((p) => <option key={p.label}>{p.label}</option>)}
      </select>
    );
  const typed = (text: string) => (/^[\d\s./-]+$/.test(text.trim()) ? `${text.trim()}"` : text);
  return (
    <div className="ratio">
      <input aria-label={`${label} on paper`} value={value.paper} onChange={(event) => onChange({ ...value, paper: event.target.value })} onBlur={() => onChange({ ...value, paper: typed(value.paper) })} />
      <span>=</span>
      <input aria-label={`${label} actual length`} placeholder={'20\'-0"'} value={value.real} onChange={(event) => onChange({ ...value, real: event.target.value })} />
    </div>
  );
}

function ScaleDialog({ pages }: { pages?: number[] }) {
  const doc = activeDoc(get())!;
  const total = doc.pages.length;
  const here = pages ?? [activePage(get())];
  const now = doc.present.scales[here[0]!] ?? null;
  const current = here.length === 1 ? `Current (${here[0]})` : here.join(",");
  const everything = `All Pages (${total})`;
  const [range, setRange] = useState(current);
  const [starts] = useState({ x: ratioOf(now?.feetPerPoint), y: ratioOf(now?.feetPerPointY ?? now?.feetPerPoint) });
  const [x, setX] = useState(starts.x);
  const [y, setY] = useState(starts.y);
  const [custom, setCustom] = useState(!!now && (!starts.x.preset || !starts.y.preset));
  const [apart, setApart] = useState(!!now?.feetPerPointY);
  const [precision, setPrecision] = useState(now ? (now.precision ?? 16) : 4);
  const chosen = range === current ? here : range === everything ? doc.pages.map((_, i) => i + 1) : parsePages(range, total);
  const resolve = (ratio: Ratio, start: Ratio, known: SheetScale | null): SheetScale | null => {
    if (!custom) return PRESETS.find((p) => p.label === ratio.preset) ?? null;
    if (known && ratio.paper === start.paper && ratio.real === start.real) return known;
    const [paper, real] = [parseLength(/["']/.test(ratio.paper) ? ratio.paper : `${ratio.paper}"`), parseLength(ratio.real)];
    return paper && real ? customScale(paper, real) : null;
  };
  const across = resolve(x, starts.x, now && { feetPerPoint: now.feetPerPoint, label: now.label.split(" | ")[0]! });
  const up = apart ? resolve(y, starts.y, now?.feetPerPointY ? { feetPerPoint: now.feetPerPointY, label: now.label.split(" | ")[1] ?? now.label } : now) : null;
  const ready = !!chosen && !!across && (!apart || !!up);
  const apply = () => {
    if (!ready) return;
    setScale(chosen, { ...across, precision, ...(up ? { feetPerPointY: up.feetPerPoint, label: `${across.label} | ${up.label}` } : {}) });
    close();
  };
  return (
    <Shell title="Apply Scale to Pages" className="scale">
      <form className="fields" onSubmit={(event) => { event.preventDefault(); apply(); }}>
        <div className="field">
          <span>Pages:</span>
          <div className="stacked">
            <span className="combo">
              <input aria-label="Pages" value={range} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setRange(event.target.value)} />
              <select aria-label="Page choices" tabIndex={-1} value="" onChange={(event) => setRange(event.target.value)}>
                <option value="" hidden />
                <option>{current}</option>
                <option>{everything}</option>
              </select>
            </span>
            <small><i>e.g. 3-5 or 1,5</i></small>
          </div>
        </div>
        <div className="field">
          <span>Scale:</span>
          <div className="radios">
            <label><input type="radio" name="scale" checked={!custom} onChange={() => setCustom(false)} />Preset</label>
            <label><input type="radio" name="scale" checked={custom} onChange={() => setCustom(true)} />Custom</label>
          </div>
        </div>
        <div className="field"><span>{apart ? "X:" : ""}</span><RatioRow first label={apart ? "X scale" : "Scale"} custom={custom} value={x} onChange={setX} /></div>
        <div className="field"><span /><label className="check"><input type="checkbox" checked={apart} onChange={(event) => setApart(event.target.checked)} />Separate Y Scale</label></div>
        {apart && <div className="field"><span>Y:</span><RatioRow label="Y scale" custom={custom} value={y} onChange={setY} /></div>}
        <div className="field">
          <span>Precision:</span>
          <select aria-label="Precision" value={precision} onChange={(event) => setPrecision(Number(event.target.value))}>
            {PRECISIONS.map((parts) => <option key={parts} value={parts}>{parts === 1 ? "1" : `1/${parts}`}</option>)}
          </select>
        </div>
        <div className="dialog-buttons">
          <span className="spacer" />
          <button className="button primary" disabled={!ready}>Apply Scale</button>
          <button type="button" className="button" onClick={close}>Cancel</button>
        </div>
      </form>
    </Shell>
  );
}

function CalibrateDialog({ distance }: { distance: number }) {
  const [length, setLength] = useState("");
  const [all, setAll] = useState(false);
  const feet = parseLength(length);
  const apply = () => {
    const doc = activeDoc(get());
    if (!feet || !doc) return;
    setScale(all ? doc.pages.map((_, i) => i + 1) : [activePage(get())], calibrated(distance, feet));
    close();
    setTool({ kind: "pan" });
  };
  return (
    <Shell title="Calibrate">
      <form onSubmit={(event) => { event.preventDefault(); apply(); }}>
        <label className="field">
          <span>Actual length</span>
          <input autoFocus placeholder={'20\'-6"'} value={length} onChange={(event) => setLength(event.target.value)} />
        </label>
        <p className="hint">{length && !feet ? "Type a length like 20'-6\" or 20.5." : feet ? `${formatLength(feet)} between the two points.` : "How long is the line you just drew?"}</p>
        <label className="check"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />Apply to all pages</label>
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary" disabled={!feet}>Set Scale</button>
        </div>
      </form>
    </Shell>
  );
}

function UnsavedDialog({ docIds, after }: { docIds: number[]; after: AfterSaving }) {
  const names = get().docs.filter((doc) => docIds.includes(doc.id)).map((doc) => doc.name);
  return (
    <Shell title={names.length === 1 ? "Save changes?" : `Save changes to ${names.length} files?`}>
      <p className="dialog-text">{names.join(", ")} {names.length === 1 ? "has" : "have"} changes that aren't saved yet.</p>
      <div className="dialog-buttons">
        <button className="button" onClick={() => void settleUnsaved(false)}>Don't Save</button>
        <span className="spacer" />
        <button className="button" onClick={close}>Cancel</button>
        <button className="button primary" autoFocus onClick={() => void settleUnsaved(true)}>{{ close: "Save", quit: "Save and Quit", update: "Save and Update" }[after]}</button>
      </div>
    </Shell>
  );
}

function GoToDialog() {
  const [text, setText] = useState("");
  const [missed, setMissed] = useState(false);
  return (
    <Shell title="Go to Page">
      <form onSubmit={(event) => { event.preventDefault(); if (jumpTo(text)) close(); else setMissed(true); }}>
        <label className="field">
          <span>Page</span>
          <input autoFocus placeholder="A-201 or 14" value={text} onChange={(event) => { setText(event.target.value); setMissed(false); }} />
        </label>
        {missed && <p className="hint">No page has that number or label.</p>}
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary">Go</button>
        </div>
      </form>
    </Shell>
  );
}

function AuthorDialog() {
  const [name, setName] = useState(get().settings.author);
  return (
    <Shell title="Your Name on Markups">
      <form onSubmit={(event) => { event.preventDefault(); setSettings({ author: name.trim() }); close(); }}>
        <label className="field">
          <span>Author</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary">Save</button>
        </div>
      </form>
    </Shell>
  );
}

function ShortcutsDialog() {
  return (
    <Shell title="Keyboard Shortcuts" wide>
      <dl className="shortcuts">
        {COMMANDS.filter((c) => c.keys && !c.later).map((c) => (
          <div key={c.id}>
            <dt>{c.measure ? `Measure ${c.label}` : c.label}</dt>
            <dd><kbd>{keysText(c.keys!)}</kbd></dd>
          </div>
        ))}
      </dl>
      <div className="dialog-buttons">
        <span className="spacer" />
        <button className="button primary" onClick={close}>Close</button>
      </div>
    </Shell>
  );
}

export const Buttons = ({ action, ready = true, danger }: { action: string; ready?: boolean; danger?: boolean }) => (
  <div className="dialog-buttons">
    <span className="spacer" />
    <button type="button" className="button" onClick={close}>Cancel</button>
    <button className={`button ${danger ? "danger" : "primary"}`} disabled={!ready}>{action}</button>
  </div>
);

const PAGE_TITLES: Record<PageDialog, [string, string]> = {
  rotate: ["Rotate Pages", "Rotate"],
  extract: ["Extract Pages", "Extract…"],
  delete: ["Delete Pages", "Delete"],
  flatten: ["Flatten Markups", "Flatten"],
};
const TURNS_BY: [number, string][] = [[90, "Clockwise 90°"], [-90, "Counterclockwise 90°"], [180, "180°"]];

type Which = "selected" | "current" | "all" | "range";

export function usePages(selected: number[] | null | undefined, start: Which) {
  const total = activeDoc(get())?.pages.length ?? 0;
  const current = activePage(get());
  const [which, setWhich] = useState<Which>(selected ? "selected" : start);
  const [range, setRange] = useState("");
  const pages = which === "selected" ? selected! : which === "current" ? [current] : which === "all" ? Array.from({ length: total }, (_, i) => i + 1) : parsePages(range, total);
  const option = (value: Which, label: string) => <label><input type="radio" name="pages" checked={which === value} onChange={() => setWhich(value)} />{label}</label>;
  const choices = (all = true) => (
    <>
      <div className="choices" role="radiogroup" aria-label="Pages">
        {selected && option("selected", selected.length === 1 ? `Selected page (${selected[0]})` : `Selected pages (${selected.length})`)}
        {!selected && option("current", `Current page (${current})`)}
        {all && option("all", `All pages (${total})`)}
        <label>
          <input type="radio" name="pages" checked={which === "range"} onChange={() => setWhich("range")} />
          Pages
          <input aria-label="Page range" placeholder="1-3, 5" value={range} onFocus={() => setWhich("range")} onChange={(event) => setRange(event.target.value)} />
        </label>
      </div>
      {which === "range" && range && !pages && <p className="hint">Type page numbers from 1 to {total}, like 1-3, 5.</p>}
    </>
  );
  return { pages, total, choices };
}

function PagesDialog({ op, selected }: { op: PageDialog; selected?: number[] }) {
  const { pages, total, choices } = usePages(selected, op === "flatten" ? "all" : "current");
  const [degrees, setDegrees] = useState(90);
  const everything = op === "delete" && pages?.length === total;
  const [title, action] = PAGE_TITLES[op];
  const apply = () => {
    if (!pages || everything) return;
    close();
    if (op === "extract") void extractPages(pages);
    else void changePages(op === "rotate" ? { kind: "rotate", pages, degrees } : { kind: op, pages });
  };
  return (
    <Shell title={title}>
      <form onSubmit={(event) => { event.preventDefault(); apply(); }}>
        {choices(op !== "delete")}
        {everything && <p className="hint">A PDF needs at least one page left.</p>}
        {op === "rotate" && (
          <label className="field spaced">
            <span>Direction</span>
            <select value={degrees} onChange={(event) => setDegrees(Number(event.target.value))}>
              {TURNS_BY.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        )}
        {op === "flatten" && <p className="hint">Markups on these pages become part of the drawing. You can't edit them after that, and this can't be undone.</p>}
        <Buttons action={action} ready={!!pages && !everything} danger={op === "delete"} />
      </form>
    </Shell>
  );
}

function OcrDialog({ selected }: { selected?: number[] }) {
  const { pages, choices } = usePages(selected, "all");
  const [skip, setSkip] = useState(true);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const job = useRef<ReadingJob | null>(null);
  useEffect(() => () => job.current?.cancel(), []);
  const start = () => {
    if (!pages) return;
    setFailed(false);
    set({ notice: null });
    setReading({ done: 0, total: pages.length });
    const mine = readText(pages, skip, (done) => setReading({ done, total: pages.length }));
    job.current = mine;
    mine.done.then(() => get().dialog?.kind === "ocr" && close(), () => { setReading(null); setFailed(true); });
  };
  return (
    <Shell title="OCR">
      <form onSubmit={(event) => { event.preventDefault(); start(); }}>
        {reading ? (
          <div className="progress" role="status">
            Reading page {Math.min(reading.done + 1, reading.total)} of {reading.total}
            <progress aria-label="Pages read" value={reading.done} max={reading.total} />
          </div>
        ) : (
          <>
            {choices()}
            <label className="check"><input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />Skip pages that already have text</label>
            <p className="hint">Reads scanned pages so you can search, select and copy their text. English only.</p>
            {failed && <p className="hint">The text couldn't be read. Nothing was changed.</p>}
          </>
        )}
        <Buttons action="Run OCR" ready={!!pages && !reading} />
      </form>
    </Shell>
  );
}

function LabelsDialog({ plan }: { plan: LabelPlan }) {
  const doc = activeDoc(get());
  const { pages, choices } = usePages(plan.pages, "all");
  const [from, setFrom] = useState(plan.from);
  if (!doc) return null;
  const marks = bookmarkLabels(doc).size;
  const select = () => {
    close();
    setTool({ kind: "region", labels: { ...plan, from: "region", regions: [], pattern: "" } });
  };
  const making = plan.making;
  const ready = !!pages && (from === "labels" || from === "bookmarks" ? from === "labels" || marks > 0 : plan.regions.length > 0);
  return (
    <Shell title={making === "labels" ? "Create Page Labels" : "Create Bookmarks"}>
      <form onSubmit={(event) => { event.preventDefault(); if (!pages || !ready) return; close(); void createLabels({ ...plan, from }, pages); }}>
        <fieldset className="group">
          <legend>Options</legend>
          <div className="choices" role="radiogroup" aria-label="Options">
            {making === "bookmarks" ? <label><input type="radio" name="from" checked={from === "labels"} onChange={() => setFrom("labels")} />Page Labels</label> : <label><input type="radio" name="from" disabled={!marks} checked={from === "bookmarks"} onChange={() => setFrom("bookmarks")} />Bookmarks{!marks && " (this PDF has none)"}</label>}
            <label>
              <input type="radio" name="from" checked={from === "region"} onChange={() => setFrom("region")} />
              Page Region
              <button type="button" className="button outlined" onClick={select}>Select</button>
              {plan.regions.length > 0 && <span className="muted">{plan.pattern}</span>}
            </label>
          </div>
          {from === "region" && !plan.regions.length && <p className="hint">Click Select, then draw a box around the sheet number or name.</p>}
        </fieldset>
        <fieldset className="group">
          <legend>Page Range</legend>
          {choices()}
        </fieldset>
        <Buttons action="OK" ready={ready} />
      </form>
    </Shell>
  );
}

function RegionDialog({ plan }: { plan: LabelPlan }) {
  const [pattern, setPattern] = useState(plan.pattern);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    const doc = activeDoc(get());
    let live = true;
    if (doc) void regionLabel(doc, activePage(get()), plan.regions, pattern).then((text) => live && setPreview(text));
    return () => void (live = false);
  }, [pattern, plan]);
  const back = (next: LabelPlan) => set({ dialog: { kind: "labels", plan: next } });
  return (
    <Shell title="AutoMark">
      <form onSubmit={(event) => { event.preventDefault(); back({ ...plan, pattern }); }}>
        <label className="field">
          <span>Selection</span>
          <input autoFocus value={pattern} onChange={(event) => setPattern(event.target.value)} />
        </label>
        <div className="field">
          <span>Preview</span>
          <output>{preview ?? ""}</output>
        </div>
        {preview === "" && <p className="hint">There's no text in that box on this page. If it's a scan, run OCR first.</p>}
        <div className="dialog-buttons">
          <button type="button" className="button" onClick={() => { close(); setTool({ kind: "region", labels: { ...plan, pattern } }); }}>Add</button>
          <span className="spacer" />
          <button type="button" className="button" onClick={() => back({ ...plan, regions: [], pattern: "" })}>Cancel</button>
          <button className="button primary" disabled={!pattern.trim()}>OK</button>
        </div>
      </form>
    </Shell>
  );
}

function RenameDialog({ page }: { page: number }) {
  const [name, setName] = useState(activeDoc(get())?.pages[page - 1]?.label ?? "");
  return (
    <Shell title="Rename Page Label">
      <form onSubmit={(event) => { event.preventDefault(); close(); setLabels(new Map([[page, name.trim()]])); }}>
        <label className="field">
          <span>Page {page}</span>
          <input autoFocus value={name} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
        </label>
        <Buttons action="OK" ready={!!name.trim()} />
      </form>
    </Shell>
  );
}

function InsertDialog({ start }: { start?: number }) {
  const doc = activeDoc(get());
  const page = start ?? activePage(get());
  const [after, setAfter] = useState(page);
  const [count, setCount] = useState(1);
  if (!doc) return null;
  const { width, height } = doc.pages[page - 1]!;
  return (
    <Shell title="Insert Blank Pages">
      <form onSubmit={(event) => { event.preventDefault(); close(); void changePages({ kind: "insert", after, width, height, count }); }}>
        <div className="fields">
          <div className="field"><span>After page</span><NumberField label="After page" value={after} min={0} max={doc.pages.length} step={1} onChange={(value) => setAfter(Math.round(value))} /></div>
          <div className="field"><span>How many</span><NumberField label="How many" value={count} min={1} max={500} step={1} onChange={(value) => setCount(Math.round(value))} /></div>
        </div>
        <p className="hint">New pages match the current page: {(width / 72).toFixed(2)} x {(height / 72).toFixed(2)} in.</p>
        <Buttons action="Insert" />
      </form>
    </Shell>
  );
}

export const SHEETS: [string, number, number][] = [
  ["Letter (8.5 x 11 in)", 8.5, 11],
  ["Legal (8.5 x 14 in)", 8.5, 14],
  ["Tabloid (11 x 17 in)", 11, 17],
  ["ARCH C (18 x 24 in)", 18, 24],
  ["ANSI D (22 x 34 in)", 22, 34],
  ["ARCH D (24 x 36 in)", 24, 36],
  ["ARCH E1 (30 x 42 in)", 30, 42],
  ["ARCH E (36 x 48 in)", 36, 48],
];

function NewDialog() {
  const [sheet, setSheet] = useState(0);
  const [wide, setWide] = useState(false);
  const [count, setCount] = useState(1);
  const make = () => {
    const [, short, long] = SHEETS[sheet]!;
    close();
    void createPdf((wide ? long : short) * 72, (wide ? short : long) * 72, count);
  };
  return (
    <Shell title="New PDF">
      <form onSubmit={(event) => { event.preventDefault(); make(); }}>
        <div className="fields">
          <label className="field">
            <span>Page size</span>
            <select autoFocus value={sheet} onChange={(event) => { const next = Number(event.target.value); setSheet(next); setWide(next > 2); }}>
              {SHEETS.map(([name], i) => <option key={name} value={i}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Orientation</span>
            <select value={wide ? "wide" : "tall"} onChange={(event) => setWide(event.target.value === "wide")}>
              <option value="tall">Portrait</option>
              <option value="wide">Landscape</option>
            </select>
          </label>
          <div className="field"><span>Pages</span><NumberField label="Pages" value={count} min={1} max={500} step={1} onChange={(value) => setCount(Math.round(value))} /></div>
        </div>
        <Buttons action="Create…" />
      </form>
    </Shell>
  );
}

function DocumentDialog() {
  const doc = activeDoc(get());
  if (!doc) return null;
  const size = doc.pages[activePage(get()) - 1]!;
  const facts = [["Name", doc.name], ["Location", doc.path], ["Pages", String(doc.pages.length)], ["Page size", `${(size.width / 72).toFixed(2)} x ${(size.height / 72).toFixed(2)} in`], ["Markups", String(doc.present.markups.length)], ["Bookmarks", String(doc.bookmarks.length)]];
  return (
    <Shell title="Document Properties">
      <dl className="facts">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="dialog-buttons">
        <span className="spacer" />
        <button className="button primary" onClick={close}>Close</button>
      </div>
    </Shell>
  );
}

function ToolbarsDialog() {
  const s = useSlice((st) => ({ shown: st.settings.toolbars, hidden: st.settings.hiddenTools }));
  const names = Object.keys(TOOLBARS).filter((name) => TOOLBARS[name]!.length);
  const [open, setOpen] = useState(s.shown[0] ?? names[0]!);
  const flip = (list: string[], item: string) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);
  return (
    <Shell title="Customize Toolbars" wide>
      <div className="toolbars">
        <div className="toolbars-names">
          {names.map((name) => (
            <div key={name} className={name === open ? "on" : undefined}>
              <input type="checkbox" aria-label={`Show ${name}`} checked={s.shown.includes(name)} onChange={() => setSettings({ toolbars: flip(s.shown, name) })} />
              <button onClick={() => setOpen(name)}>{name}</button>
            </div>
          ))}
        </div>
        <div className="toolbars-tools">
          {TOOLBARS[open]!.filter((id) => id !== "|").map((id) => {
            const Glyph = ICONS[id]!;
            return (
              <label key={id} className="check">
                <input type="checkbox" checked={!s.hidden.includes(id)} onChange={() => setSettings({ hiddenTools: flip(s.hidden, id) })} />
                <Glyph size={18} />
                {command(id).label}
              </label>
            );
          })}
        </div>
      </div>
      <p className="hint">Drag the dotted handle at the left of a toolbar to move it.</p>
      <div className="dialog-buttons">
        <button className="button" onClick={() => setSettings({ toolbars: DEFAULT_TOOLBARS, hiddenTools: [] })}>Reset</button>
        <span className="spacer" />
        <button className="button primary" onClick={close}>Close</button>
      </div>
    </Shell>
  );
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  switch (dialog?.kind) {
    case undefined: return null;
    case "scale": return dialog.distance === null ? <ScaleDialog pages={dialog.pages} /> : <CalibrateDialog distance={dialog.distance} />;
    case "unsaved": return <UnsavedDialog docIds={dialog.docIds} after={dialog.after} />;
    case "goto": return <GoToDialog />;
    case "author": return <AuthorDialog />;
    case "pages": return <PagesDialog op={dialog.op} selected={dialog.pages} />;
    case "link": return <LinkDialog markup={dialog.markup} fresh={dialog.fresh} />;
    case "overlay": return <OverlayDialog />;
    case "print": return <PrintDialog selected={dialog.pages} />;
    case "ocr": return <OcrDialog selected={dialog.pages} />;
    case "labels": return <LabelsDialog plan={dialog.plan} />;
    case "region": return <RegionDialog plan={dialog.plan} />;
    case "rename": return <RenameDialog page={dialog.page} />;
    case "insert": return <InsertDialog start={dialog.after} />;
    case "new": return <NewDialog />;
    case "document": return <DocumentDialog />;
    case "recover": return <RecoverDialog files={dialog.files} />;
    case "setup": return <SetupDialog selected={dialog.pages} />;
    case "replace": return <ReplaceDialog selected={dialog.pages} path={dialog.path} total={dialog.total} />;
    case "number": return <NumberDialog selected={dialog.pages} />;
    case "stamp": return <StampDialog selected={dialog.pages} />;
    case "headers": return <HeadersDialog />;
    case "toolbars": return <ToolbarsDialog />;
    case "shortcuts": return <ShortcutsDialog />;
  }
}
