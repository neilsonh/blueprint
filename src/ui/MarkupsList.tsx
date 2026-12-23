import { CaretDown, CaretUp, Export, X } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatQuantity, quantityOf } from "../markup/measure";
import { MEASURES, STATUSES, type Markup, type Status } from "../markup/types";
import { exportList } from "../state/commands";
import { goToPage, putMarkups } from "../state/documents";
import { activeDoc, set, setSettings, useSlice, type Doc } from "../state/store";
import { boundsOfMarkup } from "../state/tools";
import { Resizer } from "./LeftPanels";

type Row = { markup: Markup; page: string; date: string; words: string; measured: string; value: number };
type Column = { id: string; label: string; width: string; sort: (row: Row) => string | number };

const COLUMNS: Column[] = [
  { id: "subject", label: "Subject", width: "minmax(150px, 1.2fr)", sort: (r) => r.markup.subject.toLowerCase() },
  { id: "page", label: "Page Label", width: "minmax(110px, 1fr)", sort: (r) => r.markup.page },
  { id: "words", label: "Comments", width: "minmax(180px, 2.4fr)", sort: (r) => r.words.toLowerCase() },
  { id: "status", label: "Status", width: "112px", sort: (r) => r.markup.status },
  { id: "author", label: "Author", width: "minmax(90px, .8fr)", sort: (r) => r.markup.author.toLowerCase() },
  { id: "date", label: "Date", width: "150px", sort: (r) => r.markup.modified },
  { id: "color", label: "Color", width: "56px", sort: (r) => r.markup.style.color },
  { id: "measured", label: "Measurement", width: "120px", sort: (r) => r.value },
];
const TEMPLATE = COLUMNS.map((c) => c.width).join(" ");

const DATES = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });

function rowsOf(doc: Doc): Row[] {
  return doc.present.markups.map((markup) => {
    const quantity = MEASURES.has(markup.kind) ? quantityOf(markup, doc.present.scales[markup.page]?.feetPerPoint ?? null) : null;
    return {
      markup,
      page: doc.pages[markup.page - 1]?.label ?? String(markup.page),
      date: markup.modified ? DATES.format(new Date(markup.modified)) : "",
      words: [markup.text, markup.comment].filter(Boolean).join(" ").replace(/\s+/g, " "),
      measured: quantity ? formatQuantity(quantity) : "",
      value: quantity?.value ?? 0,
    };
  });
}

export function MarkupsList() {
  const s = useSlice((st) => ({ open: st.settings.listOpen, height: st.settings.listHeight, doc: activeDoc(st), selection: st.selection }));
  const [sort, setSort] = useState<{ id: string; down: boolean }>({ id: "page", down: false });
  const [filter, setFilter] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const doc = s.open ? s.doc : null;
  const rows = useMemo(() => {
    if (!doc) return [];
    const wanted = filter.trim().toLowerCase();
    const by = COLUMNS.find((c) => c.id === sort.id)!.sort;
    const found = rowsOf(doc).filter((r) => !wanted || `${r.markup.subject} ${r.page} ${r.words} ${r.markup.author} ${r.markup.status}`.toLowerCase().includes(wanted));
    return found.sort((a, b) => {
      const [x, y] = [by(a), by(b)];
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
    });
  }, [doc?.present, doc?.pages, filter, sort]);
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => body.current, estimateSize: () => 25, overscan: 12 });
  const chosen = new Set(s.selection);
  const focus = s.selection.length === 1 ? s.selection[0] : null;
  useEffect(() => {
    const at = focus ? rows.findIndex((r) => r.markup.id === focus) : -1;
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [focus]);
  if (!s.open) return null;
  const show = (event: React.MouseEvent, markup: Markup) => {
    const adding = event.metaKey || event.ctrlKey;
    goToPage(markup.page, { rect: boundsOfMarkup(markup) });
    set({ tool: { kind: "select" }, selection: adding ? (chosen.has(markup.id) ? s.selection.filter((id) => id !== markup.id) : [...s.selection, markup.id]) : [markup.id] });
  };
  return (
    <section className="markups-list" style={{ height: s.height }} aria-label="Markups List">
      <Resizer side="top" width={s.height} min={110} max={640} onResize={(listHeight) => setSettings({ listHeight })} />
      <header className="list-head">
        <strong>Markups List</strong>
        <span className="count">{rows.length}</span>
        <span className="spacer" />
        <input type="text" placeholder="Filter" aria-label="Filter markups" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
        <button className="toggle" aria-label="Export to CSV" title="Export to CSV" disabled={!rows.length} onClick={() => void exportList()}><Export size={16} /></button>
        <button className="toggle" aria-label="Close Markups List" onClick={() => setSettings({ listOpen: false })}><X size={14} /></button>
      </header>
      <div className="list-scroll" ref={body}>
        <div className="list-row head" style={{ gridTemplateColumns: TEMPLATE }}>
          {COLUMNS.map((column) => (
            <button key={column.id} onClick={() => setSort({ id: column.id, down: sort.id === column.id && !sort.down })}>
              {column.label}
              {sort.id === column.id && (sort.down ? <CaretDown size={10} /> : <CaretUp size={10} />)}
            </button>
          ))}
        </div>
        {!rows.length && <p className="empty">{!doc ? "Open a PDF to see its markups." : !doc.info ? "Reading markups…" : filter ? "No markups match that filter." : "No markups yet. Pick a tool from the toolbar and draw on the page."}</p>}
        <div style={{ height: list.getTotalSize(), position: "relative" }}>
          {list.getVirtualItems().map((item) => {
            const { markup, page, date, words, measured } = rows[item.index]!;
            return (
              <div key={markup.id} className={`list-row${chosen.has(markup.id) ? " on" : ""}`} style={{ transform: `translateY(${item.start}px)`, gridTemplateColumns: TEMPLATE }} onClick={(event) => show(event, markup)}>
                <span>{markup.subject}</span>
                <span>{page}</span>
                <span title={words}>{words}</span>
                <span onClick={(event) => event.stopPropagation()}>
                  <select aria-label="Status" value={markup.status} onChange={(event) => putMarkups([{ ...markup, status: event.target.value as Status }])}>
                    {STATUSES.map((status) => <option key={status}>{status}</option>)}
                  </select>
                </span>
                <span>{markup.author}</span>
                <span>{date}</span>
                <span><i className="swatch" style={{ background: markup.style.color }} /></span>
                <span>{measured}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
