import { CaretDown, CaretRight, CaretUp, X } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { boundsOf } from "../engine/geometry";
import { PRESETS } from "../engine/scale";
import { placeBounds, turnBy } from "../markup/edit";
import { formatQuantity, measureText, quantityOf, type Quantity } from "../markup/measure";
import { CUTTABLE, ENDED, FILLABLE, LABELS, MEASURES, SPUN, STATUSES, TURNS, type Markup, type Status } from "../markup/types";
import { runCommand } from "../state/commands";
import { putMarkups, setScale, startReply } from "../state/documents";
import { editText } from "../state/tools";
import { clearSearch, highlightHits, search, showHit } from "../state/search";
import { activeDoc, activePage, get, scaleOf, selected, setSettings, useSlice, useStore, type RightPanel } from "../state/store";
import { addToChest, setAsDefault } from "./ContextMenu";
import { Chevron, Cog, ICONS, Lens, RulerFlat, SearchPages, SearchPictures, type Glyph } from "./glyphs";
import { Resizer } from "./LeftPanels";
import { CaptionEdit, changeStyle, ColorButton, EndPicker, FontPicker, FontStyles, hatched, HatchPicker, lined, LinePicker, NumberField, saves, segmented, setColor, setFill, SizePicker, styled, useStyleTarget, writes } from "./StyleControls";

const PANELS: [RightPanel, string, Glyph][] = [
  ["properties", "Properties", Cog],
  ["measurements", "Measurements", RulerFlat],
  ["search", "Search", Lens],
];

export function RightRail() {
  const right = useStore((s) => s.settings.right);
  return (
    <nav className="rail right" aria-label="Tools panels">
      {PANELS.map(([id, label, Glyph]) => (
        <button key={id} className="rail-button" aria-label={label} title={label} aria-pressed={right === id} onClick={() => setSettings({ right: right === id ? null : id })}>
          <Glyph />
        </button>
      ))}
    </nav>
  );
}

export function RightPanels() {
  const s = useSlice((st) => ({ right: st.settings.right, width: st.settings.rightWidth }));
  const { kind } = useStyleTarget();
  if (!s.right) return null;
  const [, name, Own] = PANELS.find(([id]) => id === s.right)!;
  const special = s.right === "properties" && kind;
  const title = special ? (MEASURES.has(kind) ? LABELS[kind] : `${LABELS[kind]} Properties`) : name;
  const Icon = special ? (ICONS[`draw.${kind}`] ?? Own) : Own;
  return (
    <aside className="panel right" style={{ width: s.width }} aria-label={name}>
      <Resizer side="right" width={s.width} min={260} max={640} onResize={(rightWidth) => setSettings({ rightWidth })} />
      <header className="panel-head">
        {special && <Icon size={18} />}
        {title}
      </header>
      {s.right === "properties" ? <Properties /> : s.right === "measurements" ? <Measurements /> : <Search />}
    </aside>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const shut = useStore((s) => s.settings.shut.includes(id));
  const toggle = () => {
    const now = get().settings.shut;
    setSettings({ shut: shut ? now.filter((other) => other !== id) : [...now, id] });
  };
  return (
    <section className="section">
      <button className="section-head" aria-expanded={!shut} onClick={toggle}>
        <Chevron size={14} />
        {title}
      </button>
      {!shut && children}
    </section>
  );
}

function TextField({ label, value, lines, hint, onCommit }: { label: string; value: string; lines?: number; hint?: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const shared = {
    "aria-label": label,
    value: text,
    placeholder: hint,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
    onBlur: () => text !== value && onCommit(text),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (saves(event)) return event.currentTarget.blur();
      event.stopPropagation();
      if (event.key === "Enter" && !lines) event.currentTarget.blur();
    },
  };
  return lines ? <textarea className="paper" rows={lines} {...shared} /> : <Field label={label}><input {...shared} /></Field>;
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field">
    <span>{label}:</span>
    <div>{children}</div>
  </div>
);

const POINTS_PER_INCH = 72;
const FAR = 100000;

function Layout({ one }: { one: Markup }) {
  const inches = (label: string, points: number, put: (points: number) => Markup, min = -FAR) => (
    <Field key={label} label={label}>
      <NumberField label={label} value={points / POINTS_PER_INCH} digits={4} min={min} max={FAR} step={0.125} onChange={(value) => putMarkups([put(value * POINTS_PER_INCH)])} />
      <small>Inches</small>
    </Field>
  );
  const [a, b] = one.points;
  if (one.points.length === 2 && ["line", "arrow", "length", "dimension"].includes(one.kind)) {
    const move = (index: number, change: { x?: number; y?: number }) => ({ ...one, points: one.points.map((p, i) => (i === index ? { ...p, ...change } : p)) });
    const length = Math.hypot(b!.x - a!.x, b!.y - a!.y);
    return (
      <>
        {inches("X1", a!.x, (x) => move(0, { x }))}
        {inches("Y1", a!.y, (y) => move(0, { y }))}
        {inches("X2", b!.x, (x) => move(1, { x }))}
        {inches("Y2", b!.y, (y) => move(1, { y }))}
        {inches("Length", length, (next) => (length ? move(1, { x: a!.x + ((b!.x - a!.x) * next) / length, y: a!.y + ((b!.y - a!.y) * next) / length }) : one), 0.01)}
      </>
    );
  }
  const box = boundsOf(one.points);
  return (
    <>
      {inches("X", box.x, (x) => placeBounds(one, { x }))}
      {inches("Y", box.y, (y) => placeBounds(one, { y }))}
      {box.width > 0 && inches("Document Width", box.width, (width) => placeBounds(one, { width }), 0.01)}
      {box.height > 0 && inches("Document Height", box.height, (height) => placeBounds(one, { height }), 0.01)}
      {(SPUN.has(one.kind) || TURNS.has(one.kind)) && (
        <Field label="Rotation">
          <NumberField label="Rotation" value={one.turned ?? 0} digits={Number.isInteger(one.turned ?? 0) ? 0 : 1} min={-360} max={360} step={1} onChange={(degrees) => putMarkups([turnBy(one, degrees - (one.turned ?? 0))])} />
          <small>°</small>
        </Field>
      )}
    </>
  );
}

const Check = ({ label, on, set: put }: { label: string; on: boolean; set: (on: boolean) => void }) => (
  <label className="check">
    <input type="checkbox" checked={on} onChange={(event) => put(event.target.checked)} />
    {label}
  </label>
);

function Properties() {
  const { kind, style, locked } = useStyleTarget();
  const chosen = useSlice((s) => selected(s));
  const one = chosen.length === 1 ? chosen[0]! : null;
  const scale = useStore((s) => (one ? scaleOf(activeDoc(s), one.page) : scaleOf(activeDoc(s), activePage(s))));
  if (!kind || !style) return <p className="empty">Select a markup or a drawing tool to see its properties.</p>;
  const change = (patch: Partial<Markup>) => putMarkups(chosen.map((m) => ({ ...m, ...patch })));
  const measures = MEASURES.has(kind);
  const highlight = <Check label="Highlight" on={!!style.highlight} set={(on) => changeStyle({ highlight: on })} />;
  return (
    <div className="panel-body sections" key={one?.id}>
      {chosen.length > 0 && (
        <Section id="general" title="General">
          {one && (
            <fieldset className="fields" disabled={locked}>
              <TextField label="Author" value={one.author} onCommit={(author) => change({ author })} />
              <TextField label="Subject" value={one.subject} onCommit={(subject) => change({ subject })} />
              {measures && <TextField label="Label" value={one.label ?? ""} onCommit={(label) => change({ label })} />}
              <TextField label="Comment" value={one.comment} lines={4} hint={measures ? measureText(one, scale) : undefined} onCommit={(comment) => change({ comment })} />
              {one.modified && <small className="modified">Modified: {new Date(one.modified).toLocaleString()}</small>}
            </fieldset>
          )}
          <Field label="Status">
            <select aria-label="Status" value={chosen[0]!.status} onChange={(event) => change({ status: event.target.value as Status })}>
              {STATUSES.map((status) => <option key={status}>{status}</option>)}
            </select>
          </Field>
          <div className="lock-row">
            <Check label="Lock" on={locked} set={(on) => change({ locked: on })} />
            {one && one.kind !== "link" && <button className="text-link" onClick={() => startReply(one.id)}>({one.replies?.length ?? 0}) Replies</button>}
          </div>
        </Section>
      )}
      <Section id="appearance" title="Appearance">
        <fieldset className="fields" disabled={locked}>
          <Field label="Color"><ColorButton label="Color" value={style.color} onPick={(color) => setColor(kind, color)} /></Field>
          {FILLABLE.has(kind) && <Field label="Fill Color"><ColorButton label="Fill color" value={style.fill} none onPick={setFill} />{styled(kind) && highlight}</Field>}
          {!FILLABLE.has(kind) && styled(kind) && highlight}
          {hatched(kind) && (
            <>
              <Field label="Hatch">
                <HatchPicker value={style.hatch} />
                {style.hatch && <ColorButton label="Hatch color" value={style.hatchColor ?? style.color} onPick={(hatchColor) => hatchColor && changeStyle({ hatchColor })} />}
              </Field>
              <Field label="Scale"><NumberField label="Hatch scale" value={(style.hatchScale ?? 1) * 100} min={50} max={200} step={5} onChange={(v) => changeStyle({ hatchScale: v / 100 })} /></Field>
            </>
          )}
          <Field label="Opacity"><NumberField label="Opacity" value={style.opacity * 100} min={5} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ opacity: v / 100 })} /></Field>
          {FILLABLE.has(kind) && <Field label="Fill Opacity"><NumberField label="Fill opacity" value={style.fillOpacity * 100} min={0} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ fillOpacity: v / 100 })} /></Field>}
          {lined(kind) && <Field label="Line Width"><NumberField label="Line width" value={style.lineWidth} digits={2} min={0} max={48} step={0.5} suffix=" pt" onChange={(lineWidth) => changeStyle({ lineWidth })} /></Field>}
          {styled(kind) && <Field label="Style"><LinePicker value={style.lineStyle} width={110} /></Field>}
          {ENDED.has(kind) && (
            <>
              <Field label="Start"><EndPicker side="start" value={style.start} /></Field>
              <Field label="End"><EndPicker side="end" value={style.end} /></Field>
            </>
          )}
          {measures && kind !== "count" && (
            <>
              {segmented(kind) && <Check label="Show Segment Values" on={!!style.segments} set={(segments) => changeStyle({ segments })} />}
              {segmented(kind) && (
                <fieldset className="aligns" disabled={!style.segments}>
                  {([["Align to Segment", false], ["Align Horizontally", true]] as const).map(([label, flat]) => (
                    <label key={label} className="check"><input type="radio" name="segments" checked={!!style.segmentsFlat === flat} onChange={() => changeStyle({ segmentsFlat: flat })} />{label}</label>
                  ))}
                </fieldset>
              )}
              <div className="caption-row">
                <Check label="Show Caption" on={style.caption !== false} set={(caption) => changeStyle({ caption })} />
                <CaptionEdit kind={kind} style={style} />
              </div>
              {CUTTABLE.has(kind) && <Check label="Show Centroid" on={!!style.centroid} set={(centroid) => changeStyle({ centroid })} />}
            </>
          )}
          {writes(kind) && (
            <>
              <Field label="Font"><FontPicker value={style.font} /></Field>
              <Field label="Font Size"><SizePicker value={style.fontSize} /></Field>
              <Field label="Font Color"><ColorButton label="Text color" value={style.textColor} onPick={(textColor) => textColor && changeStyle({ textColor })} /></Field>
              <Field label="Font Style"><FontStyles style={style} /></Field>
            </>
          )}
        </fieldset>
      </Section>
      {one?.kind === "link" && (
        <Section id="link" title="Action">
          <Field label={one.target?.url ? "Web Address" : "Page"}><span className="link-goal">{one.target?.url ?? activeDoc(get())?.pages[(one.target?.page ?? 0) - 1]?.label ?? "None"}</span></Field>
          <div className="buttons"><button className="button" disabled={locked} onClick={editText}>Edit…</button></div>
        </Section>
      )}
      {one && (
        <Section id="layout" title="Layout">
          <fieldset className="fields" disabled={locked}>
            <Layout one={one} />
            {one.kind === "volume" && <Field label="Depth"><NumberField label="Depth" value={one.depth} digits={2} min={0.01} max={10000} step={0.5} suffix=" ft" onChange={(depth) => change({ depth })} /></Field>}
          </fieldset>
        </Section>
      )}
      {one && (
        <Section id="options" title="Options">
          <div className="buttons">
            <button className="button" onClick={addToChest}>Add to Tool Chest</button>
            <button className="button" onClick={setAsDefault}>Set as Default</button>
          </div>
        </Section>
      )}
    </div>
  );
}

function Measurements() {
  const s = useSlice((st) => ({ doc: activeDoc(st), page: activePage(st), scale: scaleOf(activeDoc(st), activePage(st)) }));
  const markups = s.doc?.present.markups;
  const scales = s.doc?.present.scales;
  const totals = useMemo(() => {
    const sums = new Map<string, { subject: string; count: number; quantity: Quantity }>();
    for (const m of markups ?? []) {
      if (!MEASURES.has(m.kind) || m.kind === "angle") continue;
      const quantity = quantityOf(m, scales?.[m.page] ?? null);
      if (!quantity) continue;
      const key = `${m.subject}|${quantity.unit}`;
      const sum = sums.get(key) ?? { subject: m.subject, count: 0, quantity: { value: 0, unit: quantity.unit } };
      sums.set(key, { ...sum, count: sum.count + 1, quantity: { value: sum.quantity.value + quantity.value, unit: quantity.unit } });
    }
    return [...sums.values()];
  }, [markups, scales]);
  if (!s.doc) return <p className="empty">Open a PDF to measure it.</p>;
  return (
    <div className="panel-body sections">
      <Section id="scale" title="Scale">
        <Field label="Page Scale">
          <select aria-label="Page scale" value={s.scale?.label ?? ""} onChange={(event) => setScale([s.page], PRESETS.find((p) => p.label === event.target.value) ?? null)}>
            <option value="">Scale Not Set</option>
            {s.scale && !PRESETS.some((p) => p.label === s.scale!.label) && <option>{s.scale.label}</option>}
            {PRESETS.map((preset) => <option key={preset.label}>{preset.label}</option>)}
          </select>
        </Field>
      <div className="buttons">
        <button className="button" onClick={() => runCommand("measure.calibrate")}>Calibrate</button>
        <button className="button" disabled={!s.scale} onClick={() => setScale(s.doc!.pages.map((_, i) => i + 1), s.scale)}>Apply to All Pages</button>
      </div>
      </Section>
      <Section id="totals" title="Totals">
      {totals.length ? (
        <table className="totals">
          <tbody>
            {totals.map((total) => (
              <tr key={`${total.subject}${total.quantity.unit}`}>
                <td>{total.subject}</td>
                <td>{total.count}</td>
                <td>{formatQuantity(total.quantity, s.scale?.precision)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">Measurements you draw add up here.</p>
      )}
      </Section>
    </div>
  );
}

const UNBUILT = "Not built yet";

function Search() {
  const s = useSlice((st) => ({ hits: st.hits, active: st.activeHit, doc: activeDoc(st), page: activePage(st) }));
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [wholeWord, setWholeWord] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [inPages, setInPages] = useState(true);
  const [inMarkups, setInMarkups] = useState(false);
  const [onlyPage, setOnlyPage] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const panel = useRef<HTMLDivElement>(null);
  const key = `${s.doc?.id}:${s.doc?.revision}`;
  const pages = onlyPage ? s.page : 0;
  useEffect(() => void search(asked, { wholeWord, matchCase, inPages, inMarkups, pages: pages ? [pages] : null }, (done, total) => setProgress([done, total])), [asked, wholeWord, matchCase, inPages, inMarkups, pages, key]);
  const go = (back = false) => {
    if (query.trim() !== asked) setAsked(query.trim());
    else showHit(s.active + (back ? -1 : 1));
  };
  useEffect(() => clearSearch, []);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    setChecked(new Set());
    setClosed(new Set());
  }, [asked, wholeWord, matchCase, inPages, inMarkups, pages, key]);
  const rows = useMemo(() => {
    const out: ({ page: number; hits: number[] } | number)[] = [];
    let group: { page: number; hits: number[] } | null = null;
    s.hits.forEach((hit, i) => {
      if (group?.page !== hit.page) out.push((group = { page: hit.page, hits: [] }));
      group.hits.push(i);
      if (!closed.has(hit.page)) out.push(i);
    });
    return out;
  }, [s.hits, closed]);
  const toggle = (indexes: number[], on: boolean) =>
    setChecked((now) => {
      const next = new Set(now);
      for (const i of indexes) on ? next.add(i) : next.delete(i);
      return next;
    });
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => panel.current, estimateSize: () => 25, overscan: 12 });
  const place = rows.indexOf(s.active);
  useEffect(() => {
    if (place >= 0) list.scrollToIndex(place, { align: "auto" });
  }, [place]);
  const [done, total] = progress;
  const searching = done < total;
  return (
    <>
      <div className="search-form">
        <div className="search-modes">
          <button className="boxed icon" aria-label="Text Search" title="Text Search" aria-pressed="true"><SearchPages size={18} /></button>
          <button className="boxed icon" aria-label="Visual Search" title={`Visual Search (${UNBUILT.toLowerCase()})`} disabled><SearchPictures size={18} /></button>
        </div>
        <form className="search-line" onSubmit={(event) => { event.preventDefault(); go(); }}>
          <span className="search-box">
            <Lens size={14} />
            <input
              id="search-field"
              placeholder="Search"
              aria-label="Search"
              autoFocus
              value={query}
              disabled={!s.doc}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape") event.currentTarget.blur();
                if (event.key === "Enter" && event.shiftKey) {
                  event.preventDefault();
                  go(true);
                }
              }}
            />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setAsked(""); }}><X size={12} /></button>}
          </span>
          <button className="button outlined" disabled={!s.doc || !query.trim()}>Search</button>
        </form>
        <select aria-label="Search in" value={onlyPage ? "page" : "document"} onChange={(event) => setOnlyPage(event.target.value === "page")}>
          <option value="document">Current Document</option>
          <option value="page">Current Page</option>
        </select>
      </div>
      <Section id="search-options" title="Options">
        <div className="checks">
          <Check label="Search Pages" on={inPages} set={setInPages} />
          <Check label="Search Markups" on={inMarkups} set={setInMarkups} />
          <Check label="Case Sensitive" on={matchCase} set={setMatchCase} />
          <Check label="Whole Words Only" on={wholeWord} set={setWholeWord} />
        </div>
      </Section>
      <header className="results-head">
        <strong>Results</strong>
        <span aria-live="polite">{!asked ? "" : searching ? `${s.hits.length} found, page ${done} of ${total}` : `${s.hits.length} found`}</span>
        <button className="toggle" aria-label="Previous result" disabled={!s.hits.length} onClick={() => showHit(s.active - 1)}><CaretUp size={14} /></button>
        <button className="toggle" aria-label="Next result" disabled={!s.hits.length} onClick={() => showHit(s.active + 1)}><CaretDown size={14} /></button>
      </header>
      {s.hits.length > 0 && (
        <div className="hit-actions">
          <Check label="Check all" on={checked.size === s.hits.length} set={(on) => toggle(s.hits.map((_, i) => i), on)} />
          <button className="button small" disabled={!checked.size} onClick={() => highlightHits([...checked])}>Highlight Checked</button>
        </div>
      )}
      <div className="panel-body flush" ref={panel}>
        <div style={{ height: list.getTotalSize(), position: "relative" }}>
          {list.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            if (typeof row !== "number") {
              const label = s.doc?.pages[row.page - 1]?.label ?? String(row.page);
              const shut = closed.has(row.page);
              return (
                <div key={`page-${row.page}`} className="hit-row page" style={{ transform: `translateY(${item.start}px)` }}>
                  <button
                    className="twist"
                    aria-label={shut ? `Expand ${label}` : `Collapse ${label}`}
                    onClick={() =>
                      setClosed((now) => {
                        const next = new Set(now);
                        if (!next.delete(row.page)) next.add(row.page);
                        return next;
                      })
                    }
                  >
                    {shut ? <CaretRight size={11} /> : <CaretDown size={11} />}
                  </button>
                  <input type="checkbox" aria-label={`Check all on ${label}`} checked={row.hits.every((i) => checked.has(i))} onChange={(event) => toggle(row.hits, event.target.checked)} />
                  <button className="hit" onClick={() => showHit(row.hits[0]!)}>{label} ({row.hits.length})</button>
                </div>
              );
            }
            const hit = s.hits[row];
            if (!hit) return null;
            return (
              <div key={row} className={`hit-row${row === s.active ? " on" : ""}`} style={{ transform: `translateY(${item.start}px)` }}>
                <input type="checkbox" aria-label={`Check result ${row + 1}`} checked={checked.has(row)} onChange={(event) => toggle([row], event.target.checked)} />
                <button className="hit" onClick={() => showHit(row)}>{hit.before}<mark>{hit.match}</mark>{hit.after}</button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

