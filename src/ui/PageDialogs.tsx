import { useRef, useState } from "react";
import type { Rescued } from "../bridge";
import { fillHeader, headerPages, placeHeader, SPOTS, TOKENS, type Header, type HeaderPages, type Spot } from "../engine/headers";
import { NUMBER_STYLES, numberOf, numberPages, type NumberStyle } from "../engine/numbering";
import { parsePages } from "../engine/pages";
import { cssFont, faceOf, textWidth } from "../markup/graphics";
import type { FontName } from "../markup/types";
import { STAMP_ITEMS } from "../state/commands";
import { changePages, recoverFiles, setLabels } from "../state/documents";
import { applyStamp, headersOf, resizePages, writeHeaders, type Anchor } from "../state/pageTools";
import { activeDoc, activePage, get, set } from "../state/store";
import { Buttons, SHEETS, Shell, usePages } from "./Dialogs";
import { ColorButton, NumberField } from "./StyleControls";

const close = () => set({ dialog: null });
const inches = (points: number) => Math.round((points / 72) * 100) / 100;

export function SetupDialog({ selected }: { selected?: number[] }) {
  const { pages, choices } = usePages(selected, "current");
  const now = activeDoc(get())!.pages[(selected?.[0] ?? activePage(get())) - 1]!;
  const [size, setSize] = useState({ width: inches(now.width), height: inches(now.height) });
  const [fit, setFit] = useState(true);
  const wide = size.width > size.height;
  const [short, long] = [Math.min(size.width, size.height), Math.max(size.width, size.height)];
  const sheet = SHEETS.findIndex(([, a, b]) => a === short && b === long);
  const put = (a: number, b: number, across: boolean) => setSize(across ? { width: Math.max(a, b), height: Math.min(a, b) } : { width: Math.min(a, b), height: Math.max(a, b) });
  return (
    <Shell title="Page Setup">
      <form onSubmit={(event) => { event.preventDefault(); if (!pages) return; close(); void resizePages(pages, size.width * 72, size.height * 72, fit); }}>
        <fieldset className="group">
          <legend>Change Media Size (Inches)</legend>
          <div className="fields">
            <label className="field">
              <span>Media Size</span>
              <select autoFocus value={sheet} onChange={(event) => { const found = SHEETS[Number(event.target.value)]; if (found) put(found[1], found[2], wide); }}>
                <option value={-1}>Custom Page Size</option>
                {SHEETS.map(([name], i) => <option key={name} value={i}>{name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Orientation</span>
              <select value={wide ? "wide" : "tall"} onChange={(event) => put(size.width, size.height, event.target.value === "wide")}>
                <option value="tall">Portrait</option>
                <option value="wide">Landscape</option>
              </select>
            </label>
            <div className="field"><span>Width</span><NumberField label="Width" value={size.width} digits={2} min={1} max={200} step={0.5} onChange={(width) => setSize({ ...size, width })} /></div>
            <div className="field"><span>Height</span><NumberField label="Height" value={size.height} digits={2} min={1} max={200} step={0.5} onChange={(height) => setSize({ ...size, height })} /></div>
          </div>
          <label className="check"><input type="checkbox" checked={fit} onChange={(event) => setFit(event.target.checked)} />AutoScale</label>
        </fieldset>
        <fieldset className="group">
          <legend>Page Range</legend>
          {choices()}
        </fieldset>
        <Buttons action="OK" ready={!!pages} />
      </form>
    </Shell>
  );
}

export function ReplaceDialog({ selected, path, total }: { selected?: number[]; path: string; total: number }) {
  const { pages, choices } = usePages(selected, "current");
  const [range, setRange] = useState(total === 1 ? "1" : `1-${Math.min(total, selected?.length ?? 1)}`);
  const [contentOnly, setContentOnly] = useState(false);
  const from = parsePages(range, total);
  const ready = !!pages && !!from && pages.length === from.length;
  return (
    <Shell title="Replace Pages">
      <form onSubmit={(event) => { event.preventDefault(); if (!ready) return; close(); void changePages({ kind: "replace", pages, path, from, contentOnly }); }}>
        <fieldset className="group">
          <legend>Remove Pages</legend>
          {choices()}
        </fieldset>
        <fieldset className="group">
          <legend>Replace with</legend>
          <p className="dialog-text link-goal">{path.split(/[\\/]/).at(-1)}</p>
          <label className="field spaced">
            <span>Pages</span>
            <div><input aria-label="Replacement pages" autoFocus value={range} onChange={(event) => setRange(event.target.value)} />of {total}</div>
          </label>
          <label className="check"><input type="checkbox" checked={contentOnly} onChange={(event) => setContentOnly(event.target.checked)} />Replace page content only</label>
        </fieldset>
        {pages && from && !ready && <p className="hint" role="alert">Removing {pages.length}, replacing with {from.length}. The counts must match.</p>}
        <Buttons action="Replace" ready={ready} />
      </form>
    </Shell>
  );
}

export function NumberDialog({ selected }: { selected?: number[] }) {
  const { pages, choices } = usePages(selected, "all");
  const [style, setStyle] = useState<NumberStyle>("decimal");
  const [prefix, setPrefix] = useState("");
  const [start, setStart] = useState(1);
  return (
    <Shell title="Page Numbering and Labeling">
      <form onSubmit={(event) => { event.preventDefault(); if (!pages) return; close(); setLabels(numberPages(pages, style, prefix, start)); }}>
        <fieldset className="group">
          <legend>Numbering</legend>
          <div className="fields">
            <label className="field">
              <span>Style</span>
              <select autoFocus value={style} onChange={(event) => setStyle(event.target.value as NumberStyle)}>
                {NUMBER_STYLES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            <label className="field"><span>Prefix</span><input value={prefix} onChange={(event) => setPrefix(event.target.value)} /></label>
            <div className="field"><span>Start</span><NumberField label="Start" value={start} min={1} max={9999} step={1} onChange={(value) => setStart(Math.round(value))} /></div>
            <div className="field"><span>Preview</span><output>{prefix + numberOf(style, start)}</output></div>
          </div>
        </fieldset>
        <fieldset className="group">
          <legend>Page Range</legend>
          {choices()}
        </fieldset>
        <Buttons action="OK" ready={!!pages} />
      </form>
    </Shell>
  );
}

const THIRDS = [0, 0.5, 1] as const;
const DOWN = ["Top", "Middle", "Bottom"];
const ACROSS = ["left", "center", "right"];

export function StampDialog({ selected }: { selected?: number[] }) {
  const { pages, choices } = usePages(selected, "current");
  const [text, setText] = useState(STAMP_ITEMS[0]!.text);
  const [anchor, setAnchor] = useState<Anchor>({ across: 1, down: 0, x: 1, y: 1 });
  const [scale, setScale] = useState(100);
  const [opacity, setOpacity] = useState(100);
  const [locked, setLocked] = useState(false);
  return (
    <Shell title="Apply Stamp">
      <form onSubmit={(event) => { event.preventDefault(); if (!pages) return; close(); applyStamp(pages, text, anchor, scale / 100, opacity / 100, locked); }}>
        <fieldset className="group">
          <legend>Pages</legend>
          {choices()}
        </fieldset>
        <fieldset className="group">
          <legend>Stamp</legend>
          <div className="fields">
            <label className="field">
              <span>Stamp</span>
              <select value={text} onChange={(event) => setText(event.target.value)}>{STAMP_ITEMS.map((item) => <option key={item.id}>{item.text}</option>)}</select>
            </label>
            <div className="field"><span>Scale</span><NumberField label="Scale" value={scale} min={10} max={1000} step={10} suffix="%" onChange={setScale} /></div>
            <div className="field"><span>Opacity</span><NumberField label="Opacity" value={opacity} min={5} max={100} step={5} suffix="%" onChange={setOpacity} /></div>
          </div>
          <label className="check"><input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} />Lock</label>
        </fieldset>
        <fieldset className="group">
          <legend>Stamp Position</legend>
          <div className="fields">
            <div className="field">
              <span>Anchor</span>
              <div className="anchors" role="radiogroup" aria-label="Anchor">
                {THIRDS.flatMap((down, row) => THIRDS.map((across, column) => (
                  <input key={`${row}${column}`} type="radio" name="anchor" aria-label={`${DOWN[row]} ${ACROSS[column]}`} checked={anchor.across === across && anchor.down === down} onChange={() => setAnchor({ ...anchor, across, down })} />
                )))}
              </div>
            </div>
            <div className="field"><span>X offset</span><NumberField label="X offset" value={anchor.x} digits={2} min={-100} max={100} step={0.25} suffix=" in" onChange={(x) => setAnchor({ ...anchor, x })} /></div>
            <div className="field"><span>Y offset</span><NumberField label="Y offset" value={anchor.y} digits={2} min={-100} max={100} step={0.25} suffix=" in" onChange={(y) => setAnchor({ ...anchor, y })} /></div>
          </div>
        </fieldset>
        <Buttons action="OK" ready={!!pages} />
      </form>
    </Shell>
  );
}

const SPOT_NAMES: Record<Spot, string> = { topLeft: "Top left", topCenter: "Top center", topRight: "Top right", bottomLeft: "Bottom left", bottomCenter: "Bottom center", bottomRight: "Bottom right" };
const RANGES: [HeaderPages, string][] = [["all", "All Pages"], ["custom", "Custom Range"], ["even", "Even Pages"], ["odd", "Odd Pages"], ["portrait", "Portrait Pages"], ["landscape", "Landscape Pages"]];
const SIDES = ["top", "bottom", "left", "right"] as const;
const fresh = (number: number): Header => ({
  name: `Header/Footer ${number}`,
  text: { topLeft: "", topCenter: "", topRight: "", bottomLeft: "", bottomCenter: "", bottomRight: "" },
  font: "Helvetica", size: 12, color: "#000000", bold: false, italic: false,
  margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
  pages: "all", range: "",
});

export function HeadersDialog() {
  const doc = activeDoc(get())!;
  const [headers, setHeaders] = useState<Header[]>(() => { const own = headersOf(doc); return own.length ? own : [fresh(1)]; });
  const [at, setAt] = useState(0);
  const [spot, setSpot] = useState<Spot>("topLeft");
  const [now] = useState(() => new Date());
  const fields = useRef<Partial<Record<Spot, HTMLInputElement | null>>>({});
  const header = headers[at];
  const change = (next: Partial<Header>) => setHeaders((all) => all.map((one, i) => (i === at ? { ...one, ...next } : one)));
  const custom = header ? parsePages(header.range, doc.pages.length) : null;
  const chosen = header ? headerPages(header, doc.pages, custom) : [];
  const shown = chosen.includes(activePage(get())) ? activePage(get()) : chosen[0];
  const page = doc.pages[(shown ?? activePage(get())) - 1]!;
  const facts = { page: shown ?? 1, total: doc.pages.length, label: page.label, file: doc.name, now, nth: Math.max(0, chosen.indexOf(shown ?? 1)) };
  const insert = (token: string) => {
    if (!header) return;
    const field = fields.current[spot];
    const [from, to] = [field?.selectionStart ?? header.text[spot].length, field?.selectionEnd ?? header.text[spot].length];
    change({ text: { ...header.text, [spot]: header.text[spot].slice(0, from) + token + header.text[spot].slice(to) } });
  };
  const ready = headers.every((one) => one.pages !== "custom" || parsePages(one.range, doc.pages.length));
  return (
    <Shell title="Headers & Footers" wide>
      <form onSubmit={(event) => { event.preventDefault(); if (!ready) return; close(); void writeHeaders(headers.filter((one) => SPOTS.some((name) => one.text[name].trim()))); }}>
        <div className="headers">
          <div className="headers-list">
            <div className="headers-names" role="listbox" aria-label="Headers / Footers">
              {headers.map((one, i) => <button key={i} type="button" role="option" aria-selected={i === at} className="row" onClick={() => setAt(i)}>{one.name}</button>)}
            </div>
            <div className="headers-buttons">
              <button type="button" className="button" onClick={() => { setHeaders([...headers, fresh(headers.length + 1)]); setAt(headers.length); }}>Add</button>
              <button type="button" className="button" disabled={!header} onClick={() => { setHeaders(headers.filter((_, i) => i !== at)); setAt(Math.max(0, at - 1)); }}>Delete</button>
            </div>
          </div>
          {header && (
            <div className="headers-edit">
              <div className="fields">
                <label className="field"><span>Name</span><input value={header.name} onChange={(event) => change({ name: event.target.value })} /></label>
              </div>
              <div className="headers-spots">
                {SPOTS.map((name) => (
                  <label key={name}>
                    {SPOT_NAMES[name]}
                    <input ref={(node) => void (fields.current[name] = node)} value={header.text[name]} onFocus={() => setSpot(name)} onChange={(event) => change({ text: { ...header.text, [name]: event.target.value } })} />
                  </label>
                ))}
              </div>
              <div className="headers-look">
                <select aria-label="Insert" value="" onChange={(event) => insert(event.target.value)}>
                  <option value="" disabled>Insert…</option>
                  {TOKENS.map(([name, token]) => <option key={token} value={token}>{name}</option>)}
                </select>
                <select aria-label="Font" value={header.font} onChange={(event) => change({ font: event.target.value as FontName })}><option>Helvetica</option><option>Times</option><option>Courier</option></select>
                <NumberField label="Font size" value={header.size} min={4} max={200} step={1} onChange={(size) => change({ size })} />
                <ColorButton label="Text color" value={header.color} onPick={(color) => color && change({ color })} />
                <label className="check"><input type="checkbox" checked={header.bold} onChange={(event) => change({ bold: event.target.checked })} />Bold</label>
                <label className="check"><input type="checkbox" checked={header.italic} onChange={(event) => change({ italic: event.target.checked })} />Italic</label>
              </div>
              <div className="headers-look">
                Margins (in)
                {SIDES.map((side) => <span key={side} className="margin">{side[0]!.toUpperCase() + side.slice(1)}<NumberField label={`${side[0]!.toUpperCase()}${side.slice(1)} margin`} value={header.margins[side]} digits={2} min={0} max={20} step={0.25} onChange={(value) => change({ margins: { ...header.margins, [side]: value } })} /></span>)}
              </div>
              <div className="headers-look">
                Pages
                <select aria-label="Header pages" value={header.pages} onChange={(event) => change({ pages: event.target.value as HeaderPages })}>{RANGES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
                {header.pages === "custom" && <input aria-label="Header page range" placeholder="1-3, 5" value={header.range} onChange={(event) => change({ range: event.target.value })} />}
              </div>
              <svg className="headers-preview" role="img" aria-label="Preview" viewBox={`0 0 ${page.width} ${page.height}`}>
                <rect width={page.width} height={page.height} fill="#fff" />
                {shown && placeHeader(header, page, facts, (text) => textWidth(text, faceOf(header), header.size)).map(({ x, y, text }, i) => <text key={i} x={x} y={y} fill={header.color} style={{ font: cssFont(faceOf(header), header.size) }}>{text}</text>)}
              </svg>
              <output className="sr-only">{SPOTS.map((name) => fillHeader(header.text[name], facts)).filter(Boolean).join(" | ")}</output>
            </div>
          )}
        </div>
        <Buttons action="OK" ready={ready} />
      </form>
    </Shell>
  );
}

export function RecoverDialog({ files }: { files: Rescued[] }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const mark = (remove: boolean) => setRemoved((now) => new Set(files.map((file) => file.key).filter((key) => (picked.has(key) ? remove : now.has(key)))));
  const flip = (key: string) => setPicked((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });
  return (
    <Shell title="Recover Unsaved Changes" wide>
      <div className="recover" role="table" aria-label="Files">
        <div role="row" className="recover-row head"><span /><span>File Name</span><span>Path</span><span>Last Change</span><span>Status</span></div>
        {files.map((file) => (
          <label key={file.key} role="row" className="recover-row">
            <input type="checkbox" checked={picked.has(file.key)} onChange={() => flip(file.key)} />
            <span>{file.name}</span>
            <span title={file.path}>{file.path}</span>
            <span>{new Date(file.when).toLocaleString()}</span>
            <span>{removed.has(file.key) ? "Remove" : "Recover"}</span>
          </label>
        ))}
      </div>
      <div className="dialog-buttons">
        <button className="button" onClick={() => setPicked(new Set(files.map((file) => file.key)))}>Select All</button>
        <button className="button" disabled={!picked.size} onClick={() => mark(false)}>Recover</button>
        <button className="button" disabled={!picked.size} onClick={() => mark(true)}>Remove</button>
        <span className="spacer" />
        <button className="button" onClick={close}>Later</button>
        <button className="button primary" autoFocus onClick={() => { close(); void recoverFiles(files.filter((file) => !removed.has(file.key)), files.filter((file) => removed.has(file.key))); }}>OK</button>
      </div>
    </Shell>
  );
}
