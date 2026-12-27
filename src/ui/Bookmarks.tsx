import { BookmarkSimple, Plus, Triangle } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Bookmark } from "../bridge";
import { addMark, branchEnd, changeMarks, levelsAt, moved, removeMark, swapMark } from "../state/bookmarks";
import { openLabels } from "../state/commands";
import { goToPage } from "../state/documents";
import { activePage, get, set, useStore, type Doc } from "../state/store";
import { showMenu } from "./ContextMenu";
import { Chevron } from "./glyphs";

const ROW = 26;
const INDENT = 14;
const DRAG_PX = 4;

type Drop = { row: number; gap: number; level: number };

const ADDS = [["Add Before", "before"], ["Add After", "after"], ["Add Child", "child"]] as const;
const addEntries = () => ADDS.map(([label, where]) => ({ label, disabled: !get().pickedMark, run: () => addMark(where) }));

function openMenu(x: number, y: number, mark: Bookmark) {
  set({ pickedMark: mark });
  showMenu(x, y, [
    ...addEntries(),
    "-",
    { label: "Rename", keys: "F2", run: () => set({ namingMark: mark }) },
    { label: "Delete", keys: "Delete", run: removeMark },
    "-",
    { label: "Set to Current Page", run: () => void swapMark(mark, { page: activePage(get()) }) },
  ]);
}

function NameField({ mark }: { mark: Bookmark }) {
  const [title, setTitle] = useState(mark.title);
  const done = useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = title.trim();
    if (keep && next && next !== mark.title) swapMark(mark, { title: next });
    set({ namingMark: null });
  };
  return (
    <input
      autoFocus
      className="bookmark-name"
      aria-label="Bookmark name"
      value={title}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setTitle(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
    />
  );
}

export function Bookmarks({ doc }: { doc: Doc }) {
  const page = useStore(activePage);
  const picked = useStore((s) => s.pickedMark);
  const naming = useStore((s) => s.namingMark);
  const [closed, setClosed] = useState<ReadonlySet<Bookmark>>(new Set());
  const [drop, setDrop] = useState<Drop | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const marks = doc.bookmarks;
  const shown = useMemo(() => {
    const out: { index: number; parent: boolean }[] = [];
    let below = Infinity;
    marks.forEach((mark, index) => {
      if (mark.level > below) return;
      below = closed.has(mark) ? mark.level : Infinity;
      out.push({ index, parent: (marks[index + 1]?.level ?? 0) > mark.level });
    });
    return out;
  }, [marks, closed]);
  const list = useVirtualizer({ count: shown.length, getScrollElement: () => panel.current, estimateSize: () => ROW, overscan: 10 });
  useEffect(() => {
    if (!naming) return;
    const at = marks.indexOf(naming);
    const parents = marks.filter((mark, i) => i < at && closed.has(mark) && branchEnd(marks, i) > at);
    if (parents.length) return setClosed((now) => new Set([...now].filter((mark) => !parents.includes(mark))));
    const row = shown.findIndex(({ index }) => index === at);
    if (row >= 0) list.scrollToIndex(row);
  }, [naming, shown]);

  const flip = (mark: Bookmark) => setClosed((now) => { const next = new Set(now); if (!next.delete(mark)) next.add(mark); return next; });

  const drag = (event: React.PointerEvent, from: number) => {
    if (event.button !== 0) return;
    const [startX, startY] = [event.clientX, event.clientY];
    dragged.current = false;
    let target: Drop | null = null;
    const end = branchEnd(marks, from);
    const move = (now: PointerEvent) => {
      if (!dragged.current && Math.hypot(now.clientX - startX, now.clientY - startY) < DRAG_PX) return;
      dragged.current = true;
      const box = panel.current!.getBoundingClientRect();
      const row = Math.min(shown.length, Math.max(0, Math.round((now.clientY - box.top + panel.current!.scrollTop) / ROW)));
      let gap = shown[row]?.index ?? marks.length;
      if (gap === from) gap = end;
      if (gap > from && gap < end) return setDrop((target = null));
      const above = shown.filter(({ index }) => index < gap && (index < from || index >= end)).at(-1)?.index ?? -1;
      const [least, most] = levelsAt(marks, gap, above);
      const wanted = marks[from]!.level + Math.round((now.clientX - startX) / INDENT);
      setDrop((target = { row, gap, level: Math.min(most, Math.max(least, wanted)) }));
    };
    const stop = (save: boolean) => () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drops);
      window.removeEventListener("pointercancel", leaves);
      setDrop(null);
      const goal = target;
      if (save && goal) changeMarks((now) => (now === marks ? moved(now, from, goal.gap, goal.level) : now));
    };
    const [drops, leaves] = [stop(true), stop(false)];
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drops);
    window.addEventListener("pointercancel", leaves);
  };

  const keys = (event: React.KeyboardEvent) => {
    if (!picked || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = shown.findIndex(({ index }) => marks[index] === picked);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (event.key === "Delete" || event.key === "Backspace") removeMark();
    else if (event.key === "F2") set({ namingMark: picked });
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { if (shown[at]?.parent && closed.has(picked) === (event.key === "ArrowRight")) flip(picked); }
    else if (step) {
      const next = marks[shown[at + step]?.index ?? -1];
      if (next) { set({ pickedMark: next }); if (next.page) goToPage(next.page); list.scrollToIndex(at + step); }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <div className="panel-tools">
        <button className="tool" aria-label="Create Bookmarks" title="Create Bookmarks" disabled={!doc.info} onClick={() => openLabels(null, "bookmarks")}><BookmarkSimple size={17} /></button>
        <button className="tool" aria-label="Add Bookmark" title="Add Bookmark" disabled={!doc.info} onClick={() => addMark()}><Plus size={16} /></button>
        <button className="tool" aria-label="Add Bookmark options" disabled={!doc.info} onClick={(event) => { const { left, bottom } = event.currentTarget.getBoundingClientRect(); showMenu(left, bottom + 2, addEntries()); }}><Chevron size={12} /></button>
      </div>
      {!doc.info && <p className="empty">Reading bookmarks…</p>}
      {doc.info && !marks.length && <p className="empty">No bookmarks</p>}
      <div className="panel-body flush bookmarks" ref={panel} tabIndex={-1} onKeyDown={keys}>
        <div style={{ height: list.getTotalSize(), position: "relative" }}>
          {list.getVirtualItems().map((item) => {
            const { index, parent } = shown[item.index]!;
            const mark = marks[index]!;
            return (
              <div key={index} className={`bookmark${mark === picked ? " picked" : ""}${mark.page === page ? " on" : ""}`} style={{ transform: `translateY(${item.start}px)`, paddingLeft: 6 + mark.level * INDENT }}>
                <button className={`twisty${parent ? "" : " none"}${closed.has(mark) ? "" : " open"}`} aria-label={closed.has(mark) ? "Expand" : "Collapse"} disabled={!parent} onClick={() => flip(mark)}>
                  <Triangle size={8} weight="fill" />
                </button>
                {mark === naming ? (
                  <NameField mark={mark} />
                ) : (
                  <button
                    className="row"
                    title={mark.title}
                    onPointerDown={(event) => drag(event, index)}
                    onClick={() => { if (dragged.current) return; set({ pickedMark: mark }); if (mark.page) goToPage(mark.page); }}
                    onDoubleClick={() => set({ namingMark: mark })}
                    onContextMenu={(event) => { event.preventDefault(); openMenu(event.clientX, event.clientY, mark); }}
                  >
                    {mark.title}
                  </button>
                )}
              </div>
            );
          })}
          {drop && <i className="bookmark-drop" style={{ top: drop.row * ROW, left: 22 + drop.level * INDENT }} />}
        </div>
      </div>
    </>
  );
}

