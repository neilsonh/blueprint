import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { backend, type Printer, type Sides } from "../bridge";
import { place, type Sizing } from "../engine/print";
import { PrintSource } from "../engine/renderer";
import { editsOf } from "../state/documents";
import { printPages, turned, type PrintRun, type Source, type Turn } from "../state/printing";
import { activeDoc, get, set, useStore } from "../state/store";
import { Shell, usePages } from "./Dialogs";

const PREVIEW = 300;
const PICTURE_SIDE = 900;
const remembered = { printer: "" };
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function useSource(markups: boolean) {
  const ready = useStore((s) => !!activeDoc(s)?.info);
  const [source, setSource] = useState<Source | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const doc = activeDoc(get());
    if (!ready || !doc) return;
    let live = true;
    const drawing = new PrintSource();
    setSource(null);
    setProblem("");
    backend
      .printable(doc.id, editsOf(doc), markups)
      .then((bytes) => drawing.open(bytes))
      .then((pages) => live && setSource({ pages, drawing }))
      .catch((error: unknown) => live && setProblem(message(error)));
    return () => {
      live = false;
      drawing.stop();
    };
  }, [ready, markups]);
  return { source, problem };
}

function Preview({ source, printer, pages, sizing, turn }: { source: Source | null; printer: Printer | null; pages: number[]; sizing: Sizing; turn: Turn }) {
  const [index, setIndex] = useState(0);
  const at = Math.min(index, pages.length - 1);
  const page = pages[at];
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = page ? source?.pages[page - 1] : undefined;
  useEffect(() => {
    if (!source || !page || !size) return;
    const target = canvas.current;
    if (target) target.width = target.height = 0;
    const drawing = source.drawing.picture(page, size, PICTURE_SIDE);
    drawing.promise.then(
      (bitmap) => {
        if (target) {
          [target.width, target.height] = [bitmap.width, bitmap.height];
          target.getContext("2d")!.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      },
      () => {},
    );
    return drawing.cancel;
  }, [source, page, size]);
  const area = printer && size ? (turned(size, turn) ? printer.areas.landscape : printer.areas.portrait) : null;
  const placed = area && size ? place(size, area, sizing) : null;
  const inches = area ? { width: area.paperWidth / area.dpiX, height: area.paperHeight / area.dpiY } : { width: 8.5, height: 11 };
  const zoom = PREVIEW / Math.max(inches.width, inches.height);
  const across = (dots: number) => (area ? (dots / area.dpiX) * zoom : 0);
  const down = (dots: number) => (area ? (dots / area.dpiY) * zoom : 0);
  return (
    <div className="print-preview">
      <div className="print-stage">
        <div className="print-paper" style={{ width: inches.width * zoom, height: inches.height * zoom }}>
          {area && (
            <div className="print-reach" style={{ left: across(area.left), top: down(area.top), width: across(area.width), height: down(area.height) }}>
              {placed && <canvas ref={canvas} aria-label="Print preview" style={{ left: across(placed.x), top: down(placed.y), width: across(placed.width), height: down(placed.height) }} />}
            </div>
          )}
        </div>
      </div>
      <div className="print-pager">
        <button type="button" className="tool" aria-label="Previous sheet" disabled={at <= 0} onClick={() => setIndex(at - 1)}><CaretLeft size={14} /></button>
        <span>{pages.length ? `Sheet ${at + 1} of ${pages.length}` : "No pages"}</span>
        <button type="button" className="tool" aria-label="Next sheet" disabled={at >= pages.length - 1} onClick={() => setIndex(at + 1)}><CaretRight size={14} /></button>
      </div>
      <p className="hint" role="status">{placed ? `Prints at ${Math.round(placed.scale * 1000) / 10}% of full size on ${Math.round(inches.width * 100) / 100} x ${Math.round(inches.height * 100) / 100} in paper.` : "Loading the preview…"}</p>
    </div>
  );
}

export function PrintDialog({ selected }: { selected?: number[] }) {
  const { pages, choices } = usePages(selected, "all");
  const [printers, setPrinters] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  const [paper, setPaper] = useState<number | null>(null);
  const [printer, setPrinter] = useState<Printer | null>(null);
  const [copies, setCopies] = useState("1");
  const [collate, setCollate] = useState(true);
  const [sides, setSides] = useState<Sides>("one");
  const [color, setColor] = useState(true);
  const [turn, setTurn] = useState<Turn>("auto");
  const [fit, setFit] = useState<"fit" | "actual" | "custom">("fit");
  const [percent, setPercent] = useState("50");
  const [markups, setMarkups] = useState(true);
  const [problem, setProblem] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [sheet, setSheet] = useState<{ now: number; total: number } | null>(null);
  const run = useRef<PrintRun | null>(null);
  const asked = useRef(0);
  const { source, problem: unreadable } = useSource(markups);
  useEffect(() => () => run.current?.cancel(), []);

  const adopt = (found: Printer) => {
    setPrinter(found);
    setPaper(found.paper);
    setSides(found.sides);
    setColor(found.color);
    setCopies(String(found.copies));
  };
  const look = (load: Promise<Printer>, use: (found: Printer) => void) => {
    const mine = ++asked.current;
    setProblem("");
    setWaiting(true);
    load
      .then((found) => mine === asked.current && use(found), (error: unknown) => mine === asked.current && setProblem(message(error)))
      .finally(() => mine === asked.current && setWaiting(false));
  };
  const choose = (next: string) => {
    remembered.printer = next;
    setName(next);
    setPrinter(null);
    look(backend.printer(next, null), adopt);
  };
  useEffect(() => {
    backend.printers().then(
      (found) => {
        setPrinters(found.map((one) => one.name));
        const first = found.find((one) => one.name === remembered.printer) ?? found.find((one) => one.preferred) ?? found[0];
        if (first) choose(first.name);
        else setProblem("No printers are set up on this computer.");
      },
      (error: unknown) => {
        setPrinters([]);
        setProblem(message(error));
      },
    );
  }, []);

  const custom = Number(percent) / 100;
  const sizing: Sizing = fit === "custom" ? (custom >= 0.01 && custom <= 10 ? custom : 1) : fit;
  const count = /^\d+$/.test(copies) ? Number(copies) : 0;
  const ready = !!source && !!printer && !waiting && !!pages && count >= 1 && count <= 999 && (fit !== "custom" || sizing === custom) && !sheet;
  const print = () => {
    const doc = activeDoc(get());
    if (!ready || !doc) return;
    setProblem("");
    set({ notice: null });
    setSheet({ now: 1, total: pages!.length });
    const plan = { job: { printer: name, title: doc.name, paper, copies: count, collate, sides, color }, pages: pages!, sizing, turn };
    const mine = printPages(source!, plan, (now, total) => setSheet({ now, total }));
    run.current = mine;
    mine.done.then(
      (printed) => {
        setSheet(null);
        if (printed && get().dialog?.kind === "print") set({ dialog: null, notice: `Sent to ${name}.` });
      },
      (error: unknown) => {
        setSheet(null);
        setProblem(message(error));
      },
    );
  };

  return (
    <Shell title="Print" wide>
      <form onSubmit={(event) => { event.preventDefault(); print(); }}>
        <div className="print-columns">
          <fieldset className="fields" disabled={!!sheet}>
            <label className="field">
              <span>Printer</span>
              <div>
                <select autoFocus aria-label="Printer" value={name} disabled={!printers?.length} onChange={(event) => choose(event.target.value)}>
                  {printers?.map((one) => <option key={one}>{one}</option>)}
                </select>
                <button type="button" className="button" disabled={!printer || waiting} onClick={() => look(backend.printerProperties(name, paper), adopt)}>Properties…</button>
              </div>
            </label>
            <label className="field">
              <span>Copies</span>
              <div>
                <input className="short" aria-label="Copies" inputMode="numeric" value={copies} onChange={(event) => setCopies(event.target.value)} />
                <span className="check"><input type="checkbox" aria-label="Collate" checked={collate} onChange={(event) => setCollate(event.target.checked)} />Collate</span>
              </div>
            </label>
            <fieldset className="group">
              <legend>Page Range</legend>
              {choices()}
            </fieldset>
            <label className="field">
              <span>Paper</span>
              <select aria-label="Paper" value={paper ?? ""} disabled={!printer?.papers.length} onChange={(event) => { const next = Number(event.target.value); setPaper(next); look(backend.printer(name, next), setPrinter); }}>
                {printer && !printer.papers.some((one) => one.id === paper) && <option value={paper ?? ""}>Printer's setting</option>}
                {printer?.papers.map((one, i) => <option key={`${one.id}:${i}`} value={one.id}>{one.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Orientation</span>
              <select value={turn} onChange={(event) => setTurn(event.target.value as Turn)}>
                <option value="auto">Match each page</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
            <label className="field">
              <span>Scaling</span>
              <div>
                <select value={fit} onChange={(event) => setFit(event.target.value as typeof fit)}>
                  <option value="fit">Fit to paper</option>
                  <option value="actual">Full size (100%)</option>
                  <option value="custom">Custom</option>
                </select>
                {fit === "custom" && <><input className="short" aria-label="Percent" inputMode="decimal" value={percent} onChange={(event) => setPercent(event.target.value)} />%</>}
              </div>
            </label>
            {printer?.canDuplex && (
              <label className="field">
                <span>Sides</span>
                <select value={sides} onChange={(event) => setSides(event.target.value as Sides)}>
                  <option value="one">One side</option>
                  <option value="long">Both sides, flip on long edge</option>
                  <option value="short">Both sides, flip on short edge</option>
                </select>
              </label>
            )}
            <div className="field">
              <span />
              <div>
                <label className="check"><input type="checkbox" checked={markups} onChange={(event) => setMarkups(event.target.checked)} />Print markups</label>
                {printer?.canColor && <label className="check"><input type="checkbox" checked={!color} onChange={(event) => setColor(!event.target.checked)} />Black and white</label>}
              </div>
            </div>
          </fieldset>
          <Preview source={source} printer={printer} pages={pages ?? []} sizing={sizing} turn={turn} />
        </div>
        {sheet && (
          <div className="progress" role="status">
            Printing sheet {sheet.now} of {sheet.total}
            <progress aria-label="Sheets printed" value={sheet.now - 1} max={sheet.total} />
          </div>
        )}
        {(problem || unreadable) && <p className="hint" role="alert">{problem || unreadable}</p>}
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={() => (sheet ? run.current?.cancel() : set({ dialog: null }))}>Cancel</button>
          <button className="button primary" disabled={!ready}>Print</button>
        </div>
      </form>
    </Shell>
  );
}
