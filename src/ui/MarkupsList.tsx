import { ArrowBendDownRight, X } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatQuantity, quantityOf } from "../markup/measure";
import { MEASURES, STATUSES, type Markup, type Reply, type Status } from "../markup/types";
import { exportList } from "../state/commands";
import { goToPage, putMarkups, setReplies, startReply, toggleMarkups } from "../state/documents";
import { activeDoc, get, set, setSettings, useSlice, useStore, type Doc, type State } from "../state/store";
import { boundsOfMarkup } from "../state/tools";
import { ListToggle } from "./Bars";
import { openContextMenu, showMenu } from "./ContextMenu";
import { Chevron, EyeOff, Funnel, ICONS, Lens, Share, Sliders } from "./glyphs";
import { Resizer } from "./LeftPanels";

type Item = { markup: Markup; page: string; date: string; words: string; measured: string; value: number };
type Answer = { answer: Reply | null; of: string };
type Row = { subject: string; items: Item[] } | Item | Answer;
type Column = { id: string; label: string; width: number; sort: (item: Item) => string | number };

const COLUMNS: Column[] = [
  { id: "subject", label: "Subject", width: 230, sort: (r) => r.markup.page },
  { id: "page", label: "Page Label", width: 170, sort: (r) => r.markup.page },
  { id: "words", label: "Comments", width: 250, sort: (r) => r.words.toLowerCase() },
  { id: "author", label: "Author", width: 120, sort: (r) => r.markup.author.toLowerCase() },
  { id: "date", label: "Date", width: 160, sort: (r) => r.markup.modified },
  { id: "status", label: "Status", width: 110, sort: (r) => r.markup.status },
  { id: "color", label: "Color", width: 80, sort: (r) => r.markup.style.color },
  { id: "label", label: "Label", width: 120, sort: (r) => (r.markup.label ?? "").toLowerCase() },
  { id: "measured", label: "Measurement", width: 130, sort: (r) => r.value },
];
const MIN_WIDTH = 48;
const ROW = 24;

const DATES = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });

function itemsOf(doc: Doc): Item[] {
  return doc.present.markups.map((markup) => {
    const quantity = MEASURES.has(markup.kind) ? quantityOf(markup, doc.present.scales[markup.page] ?? null) : null;
    const measured = quantity ? formatQuantity(quantity, doc.present.scales[markup.page]?.precision) : "";
    return {
      markup,
      page: doc.pages[markup.page - 1]?.label ?? String(markup.page),
      date: markup.modified ? DATES.format(new Date(markup.modified)) : "",
      words: [measured, markup.text, markup.comment].filter(Boolean).join(" ").replace(/\s+/g, " "),
      measured,
      value: quantity?.value ?? 0,
    };
  });
}

function answersOf(item: Item, replying: State["replying"]): Row[] {
  const { id, replies = [] } = item.markup;
  return [item, ...replies.map((answer): Answer => ({ answer, of: id })), ...(replying?.markup === id && !replying.reply ? [{ answer: null, of: id }] : [])];
}

function ReplyField({ of, answer }: { of: string; answer: Reply | null }) {
  const [text, setText] = useState(answer?.text ?? "");
  const done = useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const [said, now] = [text.trim(), new Date().toISOString()];
    set({ replying: null });
    if (!keep || !said || said === answer?.text) return;
    if (answer) setReplies(of, (all) => all.map((one) => (one.id === answer.id ? { ...one, id: crypto.randomUUID(), text: said, modified: now, source: null } : one)));
    else setReplies(of, (all) => [...all, { id: crypto.randomUUID(), author: get().settings.author, text: said, created: now, modified: now, source: null }]);
  };
  return (
    <input
      autoFocus
      aria-label="Reply"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
    />
  );
}

function resize(event: React.PointerEvent<HTMLElement>, id: string, width: number) {
  event.preventDefault();
  event.stopPropagation();
  const grip = event.currentTarget;
  const from = event.clientX;
  grip.setPointerCapture(event.pointerId);
  const drag = (now: PointerEvent) => setSettings({ columnWidths: { ...get().settings.columnWidths, [id]: Math.max(MIN_WIDTH, width + now.clientX - from) } });
  const stop = () => {
    grip.removeEventListener("pointermove", drag);
    grip.removeEventListener("lostpointercapture", stop);
  };
  grip.addEventListener("pointermove", drag);
  grip.addEventListener("lostpointercapture", stop);
}

export function MarkupsList() {
  const open = useStore((s) => s.settings.listOpen);
  return open ? <List /> : null;
}

function List() {
  const s = useSlice((st) => ({ height: st.settings.listHeight, widths: st.settings.columnWidths, hiddenColumns: st.settings.hiddenColumns, doc: activeDoc(st), selection: st.selection, concealed: st.markupsHidden, replying: st.replying }));
  const [sort, setSort] = useState<{ id: string; down: boolean }>({ id: "subject", down: false });
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const body = useRef<HTMLDivElement>(null);
  const { doc } = s;
  const columns = COLUMNS.filter((c) => !s.hiddenColumns.includes(c.id)).map((c) => ({ ...c, width: s.widths[c.id] ?? c.width }));
  const wide = columns.reduce((sum, c) => sum + c.width, 0);
  const template = columns.map((c) => `${c.width}px`).join(" ");
  const items = useMemo(() => {
    if (!doc) return [];
    const wanted = filter.trim().toLowerCase();
    const by = COLUMNS.find((c) => c.id === sort.id)!.sort;
    return itemsOf(doc)
      .filter((r) => (!status || r.markup.status === status) && (!wanted || `${r.markup.subject} ${r.page} ${r.words} ${r.markup.label ?? ""} ${r.markup.author} ${r.markup.status}`.toLowerCase().includes(wanted)))
      .sort((a, b) => {
        const [x, y] = [by(a), by(b)];
        return (x < y ? -1 : x > y ? 1 : 0) * (sort.down && sort.id !== "subject" ? -1 : 1);
      });
  }, [doc?.present, doc?.pages, filter, status, sort]);
  const groups = useMemo(() => {
    const found = new Map<string, Item[]>();
    for (const item of items) found.set(item.markup.subject, [...(found.get(item.markup.subject) ?? []), item]);
    const names = [...found.keys()].sort((a, b) => a.localeCompare(b));
    if (sort.id === "subject" && sort.down) names.reverse();
    return names.map((subject) => ({ subject, items: found.get(subject)! }));
  }, [items, sort]);
  const rows = useMemo<Row[]>(() => groups.flatMap((group) => [group, ...(folded.has(group.subject) ? [] : group.items.flatMap((item) => answersOf(item, s.replying)))]), [groups, folded, s.replying]);
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => body.current, estimateSize: () => ROW, overscan: 12, scrollPaddingStart: ROW });
  const chosen = new Set(s.selection);
  const focus = s.selection.length === 1 ? s.selection[0] : null;
  useEffect(() => {
    const at = focus ? rows.findIndex((r) => "markup" in r && r.markup.id === focus) : -1;
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [focus]);
  useEffect(() => {
    if (!s.replying) return;
    const { markup, reply } = s.replying;
    const owner = doc?.present.markups.find((m) => m.id === markup);
    if (!owner) return set({ replying: null });
    if (folded.has(owner.subject)) return fold(owner.subject);
    const at = rows.findIndex((r) => "of" in r && r.of === markup && (r.answer?.id ?? null) === reply);
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
    else if (filter || status) {
      setFilter("");
      setStatus(null);
    }
  }, [s.replying, rows]);
  const menuFor = (event: React.MouseEvent, markup: Markup) => {
    event.preventDefault();
    if (!chosen.has(markup.id)) set({ selection: [markup.id] });
    openContextMenu(event.clientX, event.clientY, { raw: { x: -1e6, y: -1e6 } });
  };
  const show = (event: React.MouseEvent, markup: Markup) => {
    const adding = event.metaKey || event.ctrlKey;
    goToPage(markup.page, { rect: boundsOfMarkup(markup) });
    set({ tool: { kind: "pan" }, selection: adding ? (chosen.has(markup.id) ? s.selection.filter((id) => id !== markup.id) : [...s.selection, markup.id]) : [markup.id] });
  };
  const fold = (subject: string) =>
    setFolded((now) => {
      const next = new Set(now);
      if (!next.delete(subject)) next.add(subject);
      return next;
    });
  const below = (event: React.MouseEvent<HTMLElement>) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect();
    return [left, bottom + 2] as const;
  };
  const cell = (id: string, item: Item) => {
    const { markup } = item;
    if (id === "subject") {
      const Glyph = ICONS[`draw.${markup.kind}`] ?? ICONS["draw.highlight"]!;
      return <span key={id} className="list-subject"><Glyph size={16} />{markup.subject}</span>;
    }
    if (id === "color") return <span key={id} className="list-color"><i className="swatch" style={{ background: markup.style.color }} /></span>;
    if (id === "status")
      return (
        <span key={id} onClick={(event) => event.stopPropagation()}>
          <select aria-label="Status" className={markup.status === "None" ? "blank" : undefined} value={markup.status} onChange={(event) => putMarkups([{ ...markup, status: event.target.value as Status }])}>
            {STATUSES.map((name) => <option key={name}>{name}</option>)}
          </select>
        </span>
      );
    const text = { page: item.page, words: item.words, author: markup.author, date: item.date, label: markup.label ?? "", measured: item.measured }[id];
    return <span key={id} title={text}>{text}</span>;
  };
  let edge = 0;
  return (
    <section className="markups-list" style={{ height: s.height }} aria-label="Markups List" data-total={items.length}>
      <Resizer side="top" width={s.height} min={110} max={640} onResize={(listHeight) => setSettings({ listHeight })} />
      <nav className="rail" aria-label="List panels">
        <ListToggle />
      </nav>
      <div className="list-main">
        <header className="list-head">
          <strong>Markups List</strong>
          <button className="toggle" aria-label="Hide Markups" title={s.concealed ? "Show Markups" : "Hide Markups"} aria-pressed={s.concealed} onClick={toggleMarkups}><EyeOff size={18} /></button>
          <span className="search-box">
            <Lens size={14} />
            <input placeholder="Search" aria-label="Filter markups" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
            {filter && <button aria-label="Clear" onClick={() => setFilter("")}><X size={12} /></button>}
          </span>
          <button
            className="labelled"
            aria-pressed={!!status}
            onClick={(event) => showMenu(...below(event), [{ label: "All", checked: !status, run: () => setStatus(null) }, "-", ...STATUSES.map((name) => ({ label: `Status: ${name}`, checked: status === name, run: () => setStatus(name) }))])}
          >
            <Funnel size={18} />
            Filter List
          </button>
          <button
            className="toggle"
            aria-label="Columns"
            title="Columns"
            onClick={(event) =>
              showMenu(...below(event), COLUMNS.slice(1).map((c) => {
                const hidden = s.hiddenColumns.includes(c.id);
                return { label: c.label, checked: !hidden, run: () => setSettings({ hiddenColumns: hidden ? s.hiddenColumns.filter((id) => id !== c.id) : [...s.hiddenColumns, c.id] }) };
              }))
            }
          >
            <Sliders size={18} />
          </button>
          <button className="toggle" aria-label="Export to CSV" title="Export to CSV" disabled={!items.length} onClick={() => void exportList()}><Share size={18} /></button>
        </header>
        <div className="list-scroll" ref={body}>
          <div className="list-grid" style={{ minWidth: wide }}>
            <div className="list-row head" style={{ gridTemplateColumns: template }}>
              {columns.map((column) => (
                <div key={column.id} className={sort.id === column.id ? "sorted" : undefined}>
                  {column.id === "subject" && (
                    <button className="fold-all" aria-label="Expand or collapse all" onClick={() => setFolded(folded.size ? new Set() : new Set(groups.map((g) => g.subject)))}>
                      {folded.size ? "+" : "−"}
                    </button>
                  )}
                  <button className="list-title" onClick={() => setSort({ id: column.id, down: sort.id === column.id && !sort.down })}>
                    {column.label}
                    {sort.id === column.id && <i className={sort.down ? undefined : "up"}><Chevron size={11} /></i>}
                  </button>
                  <i className="column-grip" onPointerDown={(event) => resize(event, column.id, column.width)} />
                </div>
              ))}
            </div>
            {columns.map((column) => <i key={column.id} className="list-line" style={{ left: (edge += column.width) - 1 }} />)}
            <div style={{ height: list.getTotalSize(), position: "relative" }}>
              {list.getVirtualItems().map((virtual) => {
                const row = rows[virtual.index]!;
                const transform = `translateY(${virtual.start}px)`;
                if ("of" in row) {
                  const { answer, of } = row;
                  const writing = s.replying?.markup === of && s.replying.reply === (answer?.id ?? null);
                  return (
                    <div
                      key={`reply-${of}-${answer?.id ?? "new"}`}
                      className="list-row reply"
                      style={{ transform, gridTemplateColumns: template }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        if (answer && !writing) showMenu(event.clientX, event.clientY, [{ label: "Edit", run: () => startReply(of, answer.id) }, { label: "Delete", run: () => setReplies(of, (all) => all.filter((one) => one.id !== answer.id)) }]);
                      }}
                    >
                      {columns.map(({ id }) => {
                        if (id === "subject") return <span key={id} className="list-subject"><ArrowBendDownRight size={14} />{writing && !columns.some((c) => c.id === "words") ? <ReplyField of={of} answer={answer} /> : "Reply"}</span>;
                        if (id === "words") return <span key={id} title={answer?.text}>{writing ? <ReplyField of={of} answer={answer} /> : answer?.text}</span>;
                        return <span key={id}>{answer && id === "author" ? answer.author : answer?.modified && id === "date" ? DATES.format(new Date(answer.modified)) : ""}</span>;
                      })}
                    </div>
                  );
                }
                if (!("markup" in row)) {
                  const shut = folded.has(row.subject);
                  return (
                    <button key={`group-${row.subject}`} className="list-group" aria-expanded={!shut} style={{ transform }} onClick={() => fold(row.subject)}>
                      <Chevron size={13} />
                      {row.subject} ({row.items.length})
                    </button>
                  );
                }
                return (
                  <div key={row.markup.id} className={`list-row${chosen.has(row.markup.id) ? " on" : ""}`} style={{ transform, gridTemplateColumns: template }} onClick={(event) => show(event, row.markup)} onContextMenu={(event) => menuFor(event, row.markup)}>
                    {columns.map((column) => cell(column.id, row))}
                  </div>
                );
              })}
            </div>
          </div>
          {!items.length && <p className="empty">{!doc ? "Open a PDF to see its markups." : !doc.info ? "Reading markups…" : filter || status ? "No markups match that filter." : "No markups yet. Pick a tool from the toolbar and draw on the page."}</p>}
        </div>
      </div>
    </section>
  );
}
