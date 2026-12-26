import { CaretDown, Triangle, X } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { boundsOf } from "../engine/geometry";
import { graphicsOf } from "../markup/graphics";
import { paintMarkup } from "../markup/paint";
import { createMarkup, LABELS } from "../markup/types";
import { readCamera, readView, watchCamera } from "../state/cameras";
import { runCommand, STAMP_ITEMS } from "../state/commands";
import { goToPage, openPath } from "../state/documents";
import { activeDoc, activePage, get, set, setSettings, useSlice, useStore, type ChestItem, type Doc, type LeftPanel } from "../state/store";
import { setTool, stampBox } from "../state/tools";
import { fileName, ListToggle } from "./Bars";
import { openPageMenu, showMenu } from "./ContextMenu";
import { Bookmarks as BookmarksIcon, Chest, Files as FilesIcon, PeakIcon, Thumbs, type Glyph } from "./glyphs";

const PANELS: [LeftPanel, string, Glyph][] = [
  ["files", "File Access", FilesIcon],
  ["thumbnails", "Thumbnails", Thumbs],
  ["chest", "Tool Chest", Chest],
  ["bookmarks", "Bookmarks", BookmarksIcon],
];

export function LeftRail() {
  const left = useStore((s) => s.settings.left);
  const listOpen = useStore((s) => s.settings.listOpen);
  return (
    <nav className="rail" aria-label="Panels">
      {PANELS.map(([id, label, Glyph]) => (
        <button key={id} className="rail-button" aria-label={label} title={label} aria-pressed={left === id} onClick={() => setSettings({ left: left === id ? null : id })}>
          <Glyph />
        </button>
      ))}
      <span className="spacer" />
      {!listOpen && <ListToggle />}
    </nav>
  );
}

export function Resizer({ side, width, min, max, onResize }: { side: "left" | "right" | "top"; width: number; min: number; max: number; onResize: (width: number) => void }) {
  return (
    <div
      className={`resizer ${side}`}
      onPointerDown={(event) => {
        event.preventDefault();
        const handle = event.currentTarget;
        const from = side === "top" ? event.clientY : event.clientX;
        handle.setPointerCapture(event.pointerId);
        const drag = (now: PointerEvent) => {
          const by = (side === "top" ? now.clientY : now.clientX) - from;
          onResize(Math.min(max, Math.max(min, width + (side === "left" ? by : -by))));
        };
        const stop = () => {
          handle.removeEventListener("pointermove", drag);
          handle.removeEventListener("pointerup", stop);
        };
        handle.addEventListener("pointermove", drag);
        handle.addEventListener("pointerup", stop);
      }}
    />
  );
}

export function LeftPanels() {
  const s = useSlice((st) => ({ left: st.settings.left, width: st.settings.leftWidth, doc: activeDoc(st) }));
  if (!s.left) return null;
  const title = PANELS.find(([id]) => id === s.left)![1];
  return (
    <aside className="panel" style={{ width: s.width }} aria-label={title}>
      <header className="panel-head">
        <button
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            showMenu(left, bottom, PANELS.map(([id, label]) => ({ label, run: () => setSettings({ left: id }) })));
          }}
        >
          {title}
          <CaretDown size={11} />
        </button>
      </header>
      {s.left === "files" ? <Files /> : s.left === "chest" ? <ToolChest /> : !s.doc ? <p className="empty">Open a PDF to see its {s.left}.</p> : s.left === "thumbnails" ? <Thumbnails key={`${s.doc.id}:${s.doc.revision}`} doc={s.doc} /> : <Bookmarks doc={s.doc} />}
      <Resizer side="left" width={s.width} min={170} max={760} onResize={(leftWidth) => setSettings({ leftWidth })} />
    </aside>
  );
}

function Files() {
  const recents = useStore((s) => s.settings.recents);
  const open = useStore((s) => s.docs);
  return (
    <div className="panel-body">
      <button className="button wide" onClick={() => runCommand("file.open")}>Open PDF…</button>
      {open.length > 0 && <h3>Open</h3>}
      {open.map((doc) => (
        <button key={doc.id} className="row" title={doc.path} onClick={() => void openPath(doc.path)}>{doc.name}</button>
      ))}
      {recents.length > 0 && <h3>Recents</h3>}
      {recents.map((path) => (
        <span key={path} className="row-pair">
          <button className="row" title={path} onClick={() => void openPath(path)}>{fileName(path)}</button>
          <button className="row-remove" aria-label={`Remove ${fileName(path)} from recents`} onClick={() => setSettings({ recents: recents.filter((p) => p !== path) })}><X size={12} /></button>
        </span>
      ))}
    </div>
  );
}

const LABEL_HEIGHT = 34;
const GAP = 10;

function Thumbnail({ doc, page, width, height, current }: { doc: Doc; page: number; width: number; height: number; current: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = doc.pages[page - 1]!;
  const scale = Math.min(width / size.width, height / size.height);
  const [w, h] = [Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale))];
  const present = useStore((s) => s.docs.find((d) => d.id === doc.id)?.present);
  const [version, setVersion] = useState(0);
  useEffect(() => doc.renderer.onRepaint((changed) => changed === page && setVersion((v) => v + 1)), [doc.renderer, page]);
  useLayoutEffect(() => {
    let live = true;
    const paint = (picture: { bitmap: ImageBitmap; scale: number } | null | undefined) => {
      const canvas = ref.current;
      if (!live || !canvas || !picture) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(picture.bitmap, 0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      for (const markup of present?.markups ?? []) if (markup.page === page && !markup.native) paintMarkup(ctx, markup, present?.scales[page]?.feetPerPoint ?? null, scale);
    };
    const known = doc.renderer.readyThumbnail(page);
    if (known) paint(known);
    else void doc.renderer.thumbnail(page).then(paint);
    return () => {
      live = false;
    };
  }, [doc.renderer, page, w, h, scale, present, version]);
  return (
    <span className="thumbnail-sheet" style={{ width: w, height: h }}>
      <canvas ref={ref} />
      {current && <Region width={size.width} height={size.height} />}
    </span>
  );
}

function Region({ width, height }: { width: number; height: number }) {
  const ref = useRef<HTMLElement>(null);
  const focused = useStore((s) => s.focused);
  useLayoutEffect(() => {
    const place = (pane: number) => {
      const [camera, view, box] = [readCamera(focused), readView(focused), ref.current];
      if (pane !== focused || !camera || !view || !box) return;
      const clamp = (value: number, most: number) => (Math.min(most, Math.max(0, value)) / most) * 100;
      const [left, top] = [clamp(-camera.x / camera.zoom, width), clamp(-camera.y / camera.zoom, height)];
      box.style.left = `${left}%`;
      box.style.top = `${top}%`;
      box.style.width = `${clamp((view.width - camera.x) / camera.zoom, width) - left}%`;
      box.style.height = `${clamp((view.height - camera.y) / camera.zoom, height) - top}%`;
    };
    place(focused);
    return watchCamera(place);
  }, [focused, width, height]);
  return <i ref={ref} className="region" />;
}

const PAGE_KEYS: Record<string, string> = { x: "document.cutPages", c: "document.copyPages", v: "document.pastePages" };
let returning = false;

function Thumbnails({ doc }: { doc: Doc }) {
  const width = useStore((s) => s.settings.thumbnailWidth);
  const page = useStore(activePage);
  const panel = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(360);
  const chosen = useStore((s) => s.pickedPages);
  const setChosen = (next: number[] | ((now: number[]) => number[])) => set((s) => ({ pickedPages: typeof next === "function" ? next(s.pickedPages) : next }));
  useLayoutEffect(() => {
    if (returning) panel.current?.focus({ preventScroll: true });
    returning = false;
  }, []);
  const keys = (event: React.KeyboardEvent) => {
    const id = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey ? PAGE_KEYS[event.key.toLowerCase()] : undefined;
    if (!id || (id === "document.pastePages" && !get().pagesCopied)) return;
    event.preventDefault();
    event.stopPropagation();
    returning = id !== "document.copyPages";
    runCommand(id);
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => panel.current && setRoom(panel.current.clientWidth - GAP));
    observer.observe(panel.current!);
    setRoom(panel.current!.clientWidth - GAP);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor(room / (width + GAP)));
  const tall = useMemo(() => {
    const ratios = doc.pages.slice(0, 200).map((p) => p.height / p.width).sort((a, b) => a - b);
    return Math.min(1.4, Math.max(0.66, ratios[Math.floor(ratios.length / 2)] ?? 0.7));
  }, [doc.pages]);
  const height = Math.round(width * tall);
  const rows = Math.ceil(doc.pages.length / columns);
  const list = useVirtualizer({ count: rows, getScrollElement: () => panel.current, estimateSize: () => height + LABEL_HEIGHT + GAP, overscan: 2 });
  useEffect(() => list.measure(), [height, columns]);
  useEffect(() => list.scrollToIndex(Math.floor((page - 1) / columns), { align: "auto" }), [page, columns]);
  const scales = useStore((s) => s.docs.find((d) => d.id === doc.id)?.present.scales);

  const pick = (event: React.MouseEvent, target: number) => {
    if (event.metaKey || event.ctrlKey) return setChosen((now) => (now.includes(target) ? now.filter((p) => p !== target) : [...(now.length ? now : [page]), target]));
    if (event.shiftKey) return setChosen(Array.from({ length: Math.abs(target - page) + 1 }, (_, i) => Math.min(target, page) + i));
    setChosen([]);
    goToPage(target);
  };
  const menu = (event: React.MouseEvent, target: number) => {
    event.preventDefault();
    const pages = chosen.includes(target) ? [...chosen].sort((a, b) => a - b) : [target];
    if (!chosen.includes(target)) setChosen([]);
    openPageMenu(event.clientX, event.clientY, pages);
  };
  return (
    <>
      <div className="thumbnails" ref={panel} tabIndex={-1} onKeyDown={keys}>
        <div style={{ height: list.getTotalSize(), position: "relative" }}>
          {list.getVirtualItems().map((row) => (
            <div key={row.key} className="thumbnail-row" style={{ transform: `translateY(${row.start}px)`, height: row.size, gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
              {Array.from({ length: columns }, (_, i) => row.index * columns + i + 1)
                .filter((p) => p <= doc.pages.length)
                .map((p) => (
                  <button key={p} className={`thumbnail${p === page ? " on" : ""}${chosen.includes(p) ? " chosen" : ""}`} title={doc.pages[p - 1]!.label} onClick={(event) => pick(event, p)} onContextMenu={(event) => menu(event, p)}>
                    <span className="thumbnail-frame" style={{ width: width + 6, height: height + 6 }}>
                      <Thumbnail doc={doc} page={p} width={width} height={height} current={p === page} />
                    </span>
                    <span className="thumbnail-label" style={{ maxWidth: width + 6 }}>{doc.pages[p - 1]!.label}</span>
                    <span className="thumbnail-label">{scales?.[p]?.label ?? "Scale Not Set"}</span>
                  </button>
                ))}
            </div>
          ))}
        </div>
      </div>
      <footer className="panel-foot">
        <PeakIcon size={14} />
        <input type="range" aria-label="Thumbnail size" min={64} max={300} value={width} onChange={(event) => setSettings({ thumbnailWidth: Number(event.target.value) })} />
        <PeakIcon size={24} />
      </footer>
    </>
  );
}

function Bookmarks({ doc }: { doc: Doc }) {
  const page = useStore(activePage);
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const panel = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const out: { index: number; parent: boolean }[] = [];
    let below = Infinity;
    doc.bookmarks.forEach((mark, index) => {
      if (mark.level > below) return;
      below = closed.has(index) ? mark.level : Infinity;
      out.push({ index, parent: (doc.bookmarks[index + 1]?.level ?? 0) > mark.level });
    });
    return out;
  }, [doc.bookmarks, closed]);
  const list = useVirtualizer({ count: shown.length, getScrollElement: () => panel.current, estimateSize: () => 26, overscan: 10 });
  if (!doc.info) return <p className="empty">Reading bookmarks…</p>;
  if (!doc.bookmarks.length) return <p className="empty">This PDF has no bookmarks.</p>;
  return (
    <div className="panel-body flush" ref={panel}>
      <div style={{ height: list.getTotalSize(), position: "relative" }}>
        {list.getVirtualItems().map((item) => {
          const { index, parent } = shown[item.index]!;
          const mark = doc.bookmarks[index]!;
          return (
            <div key={index} className={`bookmark${mark.page === page ? " on" : ""}`} style={{ transform: `translateY(${item.start}px)`, paddingLeft: 6 + mark.level * 14 }}>
              <button className={`twisty${parent ? "" : " none"}${closed.has(index) ? "" : " open"}`} aria-label={closed.has(index) ? "Expand" : "Collapse"} disabled={!parent} onClick={() => setClosed((now) => { const next = new Set(now); if (!next.delete(index)) next.add(index); return next; })}>
                <Triangle size={8} weight="fill" />
              </button>
              <button className="row" title={mark.title} disabled={!mark.page} onClick={() => mark.page && goToPage(mark.page)}>{mark.title}</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const SAMPLE = { width: 52, height: 34 };

function Sample({ item }: { item: ChestItem }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = SAMPLE.width * dpr;
    canvas.height = SAMPLE.height * dpr;
    const at = (x: number, y: number) => ({ x, y });
    const shapes: Partial<Record<ChestItem["kind"], { x: number; y: number }[]>> = {
      polygon: [at(6, 40), at(30, 4), at(70, 14), at(58, 44)],
      area: [at(6, 40), at(30, 4), at(70, 14), at(58, 44)],
      volume: [at(6, 40), at(30, 4), at(70, 14), at(58, 44)],
      perimeter: [at(6, 40), at(30, 4), at(70, 14), at(58, 44)],
      polyline: [at(4, 40), at(26, 10), at(48, 36), at(76, 6)],
      polylength: [at(4, 40), at(26, 10), at(48, 36), at(76, 6)],
      pen: [at(4, 30), at(20, 8), at(36, 36), at(56, 10), at(76, 28)],
      highlight: [at(4, 24), at(76, 24)],
      angle: [at(70, 6), at(8, 42), at(74, 42)],
      arc: [at(6, 40), at(40, 12), at(74, 40)],
      count: [at(16, 24), at(40, 24), at(64, 24)],
      callout: [at(4, 46), at(24, 6), at(78, 30)],
      cloudplus: [at(2, 6), at(42, 42), at(52, 14), at(80, 32)],
    };
    const points = item.kind === "stamp" ? stampBox({ text: item.text, style: item.style }, at(0, 0)) : (shapes[item.kind] ?? [at(6, 42), at(74, 6)]);
    const markup = { ...createMarkup(item.kind, 1, points, item.style, ""), text: item.text };
    const { bounds } = graphicsOf(markup, 0.1);
    const box = bounds.width ? bounds : boundsOf(points);
    const zoom = Math.min((SAMPLE.width - 6) / box.width, (SAMPLE.height - 6) / box.height, 1);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, ((SAMPLE.width - box.width * zoom) / 2 - box.x * zoom) * dpr, ((SAMPLE.height - box.height * zoom) / 2 - box.y * zoom) * dpr);
    paintMarkup(ctx, markup, 0.1, zoom);
  }, [item]);
  return <canvas ref={ref} style={SAMPLE} />;
}

function ToolChest() {
  const chest = useStore((s) => s.settings.chest);
  const active = useStore((s) => (s.tool.kind === "draw" ? s.tool.preset?.id : undefined));
  const has = useStore((s) => !!activeDoc(s));
  const mine = chest.filter((item) => item.set === "mine");
  const recent = chest.filter((item) => item.set === "recent");
  const grid = (items: ChestItem[], removable = false) => (
    <div className="chest-grid">
      {items.map((item) => (
        <button
          key={item.id}
          className="chest-item"
          aria-pressed={active === item.id}
          disabled={!has}
          title={item.text || item.subject || LABELS[item.kind]}
          onClick={() => setTool({ kind: "draw", markup: item.kind, preset: item })}
          onContextMenu={(event) => {
            event.preventDefault();
            if (removable) showMenu(event.clientX, event.clientY, [{ label: "Remove from Tool Chest", run: () => setSettings({ chest: get().settings.chest.filter((c) => c.id !== item.id) }) }]);
          }}
        >
          <Sample item={item} />
        </button>
      ))}
    </div>
  );
  return (
    <div className="panel-body">
      <h3>Recent Tools</h3>
      {recent.length ? grid(recent) : <p className="empty">Tools you draw with show up here.</p>}
      <h3>My Tools</h3>
      {mine.length ? grid(mine, true) : <p className="empty">Right-click a markup and choose Add to Tool Chest.</p>}
      <h3>Stamps</h3>
      {grid(STAMP_ITEMS)}
    </div>
  );
}
