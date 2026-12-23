import { CaretDown, CaretUp, Gear, MagnifyingGlass, Ruler, type Icon } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import { PRESETS } from "../engine/scale";
import { formatQuantity, quantityOf, type Quantity } from "../markup/measure";
import { MEASURES, STATUSES, type Markup, type Status } from "../markup/types";
import { runCommand } from "../state/commands";
import { putMarkups, setScale } from "../state/documents";
import { clearSearch, search, showHit } from "../state/search";
import { activeDoc, activePage, get, scaleOf, selected, setSettings, useSlice, useStore, type RightPanel } from "../state/store";
import { Resizer } from "./LeftPanels";
import { NumberField, StyleControls, useStyleTarget } from "./StyleControls";

const PANELS: [RightPanel, string, Icon][] = [
  ["properties", "Properties", Gear],
  ["measurements", "Measurements", Ruler],
  ["search", "Search", MagnifyingGlass],
];

export function RightRail() {
  const right = useStore((s) => s.settings.right);
  return (
    <nav className="rail right" aria-label="Tools panels">
      {PANELS.map(([id, label, Glyph]) => (
        <button key={id} className="rail-button" aria-label={label} title={label} aria-pressed={right === id} onClick={() => setSettings({ right: right === id ? null : id })}>
          <Glyph size={19} />
        </button>
      ))}
    </nav>
  );
}

export function RightPanels() {
  const s = useSlice((st) => ({ right: st.settings.right, width: st.settings.rightWidth }));
  if (!s.right) return null;
  const title = PANELS.find(([id]) => id === s.right)![1];
  return (
    <aside className="panel right" style={{ width: s.width }} aria-label={title}>
      <Resizer side="right" width={s.width} min={240} max={640} onResize={(rightWidth) => setSettings({ rightWidth })} />
      <header className="panel-head">{title}</header>
      {s.right === "properties" ? <Properties /> : s.right === "measurements" ? <Measurements /> : <Search />}
    </aside>
  );
}

function TextField({ label, value, lines, disabled, onCommit }: { label: string; value: string; lines?: number; disabled?: boolean; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const shared = {
    "aria-label": label,
    value: text,
    disabled,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
    onBlur: () => text !== value && onCommit(text),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      event.stopPropagation();
      if (event.key === "Enter" && !lines) event.currentTarget.blur();
    },
  };
  return (
    <div className={lines ? "field tall" : "field"}>
      <span>{label}</span>
      {lines ? <textarea rows={lines} {...shared} /> : <input {...shared} />}
    </div>
  );
}

function Properties() {
  const { kind } = useStyleTarget();
  const chosen = useSlice((s) => selected(s));
  const one = chosen.length === 1 ? chosen[0]! : null;
  if (!kind) return <p className="empty">Select a markup or a drawing tool to see its properties.</p>;
  const change = (patch: Partial<Markup>) => putMarkups(chosen.map((m) => ({ ...m, ...patch })));
  return (
    <div className="panel-body">
      {one && (
        <>
          <h3>General</h3>
          <div className="fields" key={one.id}>
            <TextField label="Subject" value={one.subject} disabled={one.locked} onCommit={(subject) => change({ subject })} />
            <TextField label="Author" value={one.author} disabled={one.locked} onCommit={(author) => change({ author })} />
            <TextField label="Comment" value={one.comment} lines={3} disabled={one.locked} onCommit={(comment) => change({ comment })} />
          </div>
        </>
      )}
      {chosen.length > 0 && (
        <div className="fields">
          <div className="field">
            <span>Status</span>
            <select aria-label="Status" value={chosen[0]!.status} onChange={(event) => change({ status: event.target.value as Status })}>
              {STATUSES.map((status) => <option key={status}>{status}</option>)}
            </select>
          </div>
          <label className="field">
            <span>Locked</span>
            <input type="checkbox" checked={chosen.every((m) => m.locked)} onChange={(event) => change({ locked: event.target.checked })} />
          </label>
        </div>
      )}
      <h3>Appearance</h3>
      <StyleControls />
      {one && (
        <button className="button wide" onClick={() => setSettings({ styles: { ...get().settings.styles, [one.kind]: one.style } })}>Set as Default</button>
      )}
    </div>
  );
}

function Measurements() {
  const s = useSlice((st) => ({ doc: activeDoc(st), page: activePage(st), scale: scaleOf(activeDoc(st), activePage(st)), chosen: st.selection.length === 1 ? st.selection[0] : null }));
  const markups = s.doc?.present.markups;
  const scales = s.doc?.present.scales;
  const totals = useMemo(() => {
    const sums = new Map<string, { subject: string; count: number; quantity: Quantity }>();
    for (const m of markups ?? []) {
      if (!MEASURES.has(m.kind) || m.kind === "angle") continue;
      const quantity = quantityOf(m, scales?.[m.page]?.feetPerPoint ?? null);
      if (!quantity) continue;
      const key = `${m.subject}|${quantity.unit}`;
      const sum = sums.get(key) ?? { subject: m.subject, count: 0, quantity: { value: 0, unit: quantity.unit } };
      sums.set(key, { ...sum, count: sum.count + 1, quantity: { value: sum.quantity.value + quantity.value, unit: quantity.unit } });
    }
    return [...sums.values()];
  }, [markups, scales]);
  if (!s.doc) return <p className="empty">Open a PDF to measure it.</p>;
  const volume = markups?.find((m) => m.id === s.chosen && m.kind === "volume");
  return (
    <div className="panel-body">
      <h3>Scale</h3>
      <div className="fields">
        <div className="field">
          <span>Page scale</span>
          <select aria-label="Page scale" value={s.scale?.label ?? ""} onChange={(event) => setScale([s.page], PRESETS.find((p) => p.label === event.target.value) ?? null)}>
            <option value="">Scale Not Set</option>
            {s.scale && !PRESETS.some((p) => p.label === s.scale!.label) && <option>{s.scale.label}</option>}
            {PRESETS.map((preset) => <option key={preset.label}>{preset.label}</option>)}
          </select>
        </div>
      </div>
      <div className="buttons">
        <button className="button" onClick={() => runCommand("measure.calibrate")}>Calibrate</button>
        <button className="button" disabled={!s.scale} onClick={() => setScale(s.doc!.pages.map((_, i) => i + 1), s.scale)}>Apply to All Pages</button>
      </div>
      {volume && (
        <div className="fields">
          <div className="field">
            <span>Depth</span>
            <NumberField label="Depth" value={volume.depth} min={0.01} max={10000} step={0.5} suffix="ft" onChange={(depth) => putMarkups([{ ...volume, depth }])} />
          </div>
        </div>
      )}
      <h3>Totals</h3>
      {totals.length ? (
        <table className="totals">
          <tbody>
            {totals.map((total) => (
              <tr key={`${total.subject}${total.quantity.unit}`}>
                <td>{total.subject}</td>
                <td>{total.count}</td>
                <td>{formatQuantity(total.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">Measurements you draw add up here.</p>
      )}
    </div>
  );
}

const DELAY_MS = 180;

function Search() {
  const s = useSlice((st) => ({ hits: st.hits, active: st.activeHit, doc: activeDoc(st), page: activePage(st) }));
  const [query, setQuery] = useState("");
  const [wholeWord, setWholeWord] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [onlyPage, setOnlyPage] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const panel = useRef<HTMLDivElement>(null);
  const key = `${s.doc?.id}:${s.doc?.revision}`;
  const pages = onlyPage ? s.page : 0;
  useEffect(() => {
    const timer = window.setTimeout(() => void search(query, { wholeWord, matchCase, pages: pages ? [pages] : null }, (done, total) => setProgress([done, total])), DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query, wholeWord, matchCase, pages, key]);
  useEffect(() => clearSearch, []);
  const list = useVirtualizer({ count: s.hits.length, getScrollElement: () => panel.current, estimateSize: () => 46, overscan: 8 });
  const [done, total] = progress;
  const searching = done < total;
  return (
    <>
      <div className="search-form">
        <input
          id="search-field"
          type="text"
          placeholder="Search"
          aria-label="Search"
          autoFocus
          value={query}
          disabled={!s.doc}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") showHit(s.active + (event.shiftKey ? -1 : 1));
            if (event.key === "Escape") event.currentTarget.blur();
          }}
        />
        <div className="checks">
          <label><input type="checkbox" checked={wholeWord} onChange={(event) => setWholeWord(event.target.checked)} />Whole words</label>
          <label><input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} />Match case</label>
          <label><input type="checkbox" checked={onlyPage} onChange={(event) => setOnlyPage(event.target.checked)} />This page only</label>
        </div>
        <div className="search-status" aria-live="polite">
          <span>{!query.trim() ? "" : searching ? `${s.hits.length} found, page ${done} of ${total}` : `${s.hits.length} found`}</span>
          <button className="toggle" aria-label="Previous result" disabled={!s.hits.length} onClick={() => showHit(s.active - 1)}><CaretUp size={14} /></button>
          <button className="toggle" aria-label="Next result" disabled={!s.hits.length} onClick={() => showHit(s.active + 1)}><CaretDown size={14} /></button>
        </div>
      </div>
      <div className="panel-body flush" ref={panel}>
        <div style={{ height: list.getTotalSize(), position: "relative" }}>
          {list.getVirtualItems().map((item) => {
            const hit = s.hits[item.index];
            if (!hit) return null;
            return (
              <button key={item.key} className={`hit${item.index === s.active ? " on" : ""}`} style={{ transform: `translateY(${item.start}px)` }} onClick={() => showHit(item.index)}>
                <span className="hit-page">{s.doc?.pages[hit.page - 1]?.label}</span>
                <span className="hit-text">{hit.before}<mark>{hit.match}</mark>{hit.after}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

