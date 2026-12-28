import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickFile, save as pickTarget } from "@tauri-apps/plugin-dialog";
import type { PagePoint, Rect } from "./engine/geometry";
import type { Ink, PrintArea } from "./engine/print";
import type { SheetScale } from "./engine/scale";
import type { ImageOp, Op } from "./markup/graphics";
import type { LinkTarget } from "./markup/types";

export type Matrix = [number, number, number, number, number, number];
export type Handle = { id: number; path: string; name: string };
export type PageInfo = { width: number; height: number; matrix: Matrix; scale: SheetScale | null };
export type Bookmark = { title: string; page: number | null; level: number; source: number | null };
export type Rescued = { key: string; name: string; path: string; when: number };
export type HeaderDrawing = { data: string; drawings: { page: number; ops: Op[] }[] };
export type ComposedPage = { width: number; height: number; ops: (Op | (ImageOp & { named: string }))[] };
export type PdfAnnotation = {
  object: number;
  page: number;
  subtype: string;
  intent: string;
  rect: Rect;
  points: PagePoint[];
  strokes: PagePoint[][];
  quads: Rect[];
  callout: PagePoint[];
  inset: [number, number, number, number] | null;
  color: string | null;
  fill: string | null;
  width: number;
  dashed: boolean;
  opacity: number;
  cloud: boolean;
  arrowStart: boolean;
  arrowEnd: boolean;
  contents: string;
  subject: string;
  author: string;
  created: string;
  modified: string;
  appearance: string;
  align: number;
  data: string | null;
  dataMatrix: Matrix | null;
  picture: boolean;
  target: LinkTarget;
  replies: { object: number; author: string; contents: string; created: string; modified: string }[];
};
export type DocumentInfo = { pages: PageInfo[]; bookmarks: Bookmark[]; annotations: PdfAnnotation[]; locked: boolean; headers: string[] };
export type Edits = { markups: object[]; removed: number[]; replies: object[]; scales: Record<number, SheetScale | null>; labels: string[] | null; bookmarks: Bookmark[] | null };
export type PageOp = { kind: "rotate"; pages: number[]; degrees: number } | { kind: "delete" | "flatten"; pages: number[] } | { kind: "insert"; after: number; width: number; height: number; count: number } | { kind: "paste"; after: number; path: string | null } | { kind: "ocr"; read: { page: number; words: { text: string; rect: Rect }[] }[] } | { kind: "resize"; pages: number[]; width: number; height: number; fit: boolean } | { kind: "replace"; pages: number[]; path: string; from: number[]; contentOnly: boolean } | { kind: "headers"; headers: HeaderDrawing[] };

export type OverlayLayer = { id: number; page: number; color: string; matrix: Matrix };

export type PrintAreas = { portrait: PrintArea; landscape: PrintArea };
export type Sides = "one" | "long" | "short";
export type Paper = { id: number; name: string; width: number; height: number };
export type Printer = { papers: Paper[]; paper: number | null; color: boolean; canColor: boolean; canDuplex: boolean; sides: Sides; copies: number; areas: PrintAreas };
export type PrintJob = { printer: string; title: string; paper: number | null; copies: number; collate: boolean; sides: Sides; color: boolean };
export type PrintedStrip = { ink: Ink; columns: number; rows: number; x: number; y: number; width: number; height: number };

export const native = isTauri();
export const mac = /Mac/.test(navigator.userAgent);
export const windows = /Windows/.test(navigator.userAgent);

async function viaBridge<T>(command: string, args: object): Promise<T> {
  const reply = (await (await fetch("/__bridge", { method: "POST", body: JSON.stringify({ command, args }) })).json()) as { ok: T; error?: string };
  if (reply.error) throw new Error(reply.error);
  return reply.ok;
}

async function call<T>(command: string, args: object): Promise<T> {
  if (import.meta.env.DEV && !native) return viaBridge<T>(command, args);
  try {
    return await invoke<T>(command, args as Record<string, unknown>);
  } catch (error) {
    throw new Error(String(error));
  }
}

const unpacked = (reply: ArrayBuffer | string) => (typeof reply === "string" ? (Uint8Array.from(atob(reply), (c) => c.charCodeAt(0)).buffer as ArrayBuffer) : reply);

async function sendStrip(strip: PrintedStrip, bits: Uint8Array<ArrayBuffer>): Promise<void> {
  if (import.meta.env.DEV && !native) return void (await fetch("/__print", { method: "POST", headers: { strip: JSON.stringify(strip) }, body: bits }));
  try {
    await invoke("print_strip", bits, { headers: { strip: JSON.stringify(strip) } });
  } catch (error) {
    throw new Error(String(error));
  }
}

const encoded = (bytes: Uint8Array) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 32_768) text += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(text);
};
const plainHeader = (text: string) => JSON.stringify(text).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function sendBytes(command: string, bytes: Uint8Array<ArrayBuffer>, args: Record<string, string | number | boolean>): Promise<void> {
  if (import.meta.env.DEV && !native) return viaBridge<void>(command, { ...args, bytes: encoded(bytes) });
  const headers = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === "string" ? plainHeader(value) : String(value)]));
  try {
    await invoke(command, bytes, { headers });
  } catch (error) {
    throw new Error(String(error));
  }
}

const asked = new URLSearchParams(location.search);

export const backend = {
  keep: (id: number, state: string) => call<void>("keep", { id, state }),
  keepPicture: (id: number, picture: string, data: string) => call<void>("keep_picture", { id, picture, data }),
  forget: (id: number) => call<void>("forget", { id }),
  recoverable: () => (native || asked.has("recover") ? call<Rescued[]>("recoverable", {}) : Promise.resolve([])),
  recover: (key: string) => call<{ handle: Handle; state: string; pictures: Record<string, string> }>("recover", { key }),
  discard: (key: string) => call<void>("discard", { key }),
  repair: (id: number, bytes: Uint8Array<ArrayBuffer>, pages: number) => sendBytes("repair", bytes, { id, pages }),
  writeFile: (path: string, bytes: Uint8Array<ArrayBuffer>, fresh: boolean) => sendBytes("write_file", bytes, { path, fresh }),
  compose: (path: string, sheets: ComposedPage[], pictures: Record<string, string>) => call<void>("compose", { path, sheets, pictures }),
  pageCount: (path: string) => call<number>("page_count", { path }),
  email: (id: number, edits: Edits, pages: number[] | null) => call<void>("email", { id, edits, pages }),
  open: (path: string) => call<Handle>("open", { path }),
  bytes: async (id: number): Promise<ArrayBuffer> => unpacked(await call<ArrayBuffer | string>("bytes", { id })),
  printable: async (id: number, edits: Edits, markups: boolean): Promise<ArrayBuffer> => unpacked(await call<ArrayBuffer | string>("printable", { id, edits, markups })),
  printers: () => call<{ name: string; preferred: boolean }[]>("printers", {}),
  printer: (name: string, paper: number | null) => call<Printer>("printer", { name, paper }),
  printerProperties: (name: string, paper: number | null) => call<Printer>("printer_properties", { name, paper }),
  startPrint: (job: PrintJob) => call<{ repeat: number; jpeg: boolean; areas: PrintAreas }>("start_print", { job }),
  printStep: (step: { step: "begin"; landscape: boolean } | { step: "end" | "finish" }) => call<void>("print_step", step),
  printStrip: sendStrip,
  cancelPrint: () => call<void>("cancel_print", {}),
  inspect: (id: number) => call<DocumentInfo>("inspect", { id }),
  close: (id: number) => call<void>("close", { id }),
  save: (id: number, path: string | null, edits: Edits) => call<Handle>("save", { id, path, edits }),
  changePages: (id: number, edits: Edits, op: PageOp) => call<void>("change_pages", { id, edits, op }),
  copyPages: (id: number, edits: Edits, pages: number[]) => call<void>("copy_pages", { id, edits, pages }),
  extract: (id: number, edits: Edits, pages: number[], path: string) => call<void>("extract", { id, edits, pages, path }),
  create: (path: string, width: number, height: number, count: number) => call<void>("create", { path, width, height, count }),
  user: () => call<string>("user", {}),
  writeText: (path: string, content: string) => call<void>("write_text", { path, content }),
  picture: (id: number, object: number) => call<string>("picture", { id, object }),
  openLink: (url: string) => call<void>("open_link", { url }),
  overlay: (layers: OverlayLayer[], path: string) => call<void>("overlay", { layers, path }),
  requested: () => (native ? call<string[]>("requested", {}) : Promise.resolve(new URLSearchParams(location.search).getAll("open"))),
};

const PDF = [{ name: "PDF", extensions: ["pdf"] }];

export async function choosePdfs(): Promise<string[]> {
  if (!native) return [];
  return (await pickFile({ multiple: true, filters: PDF })) ?? [];
}

export async function choosePdf(): Promise<string | null> {
  return native ? pickFile({ multiple: false, filters: PDF }) : asked.get("pick");
}

export async function chooseFolder(): Promise<string | null> {
  return native ? pickFile({ directory: true }) : asked.get("folder");
}

export async function chooseTarget(suggested: string, extension = "pdf"): Promise<string | null> {
  if (!native) return new URLSearchParams(location.search).get("save");
  return pickTarget({ defaultPath: suggested, filters: extension === "pdf" ? PDF : [{ name: extension.toUpperCase(), extensions: [extension] }] });
}

export function onFiles(open: (paths: string[]) => void, hovering: (over: boolean) => void): () => void {
  if (!native) return () => {};
  const collect = () => void backend.requested().then(open);
  const listening = listen("files-requested", collect);
  void listening.then(collect);
  const stops = [
    listening,
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      hovering(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") open(payload.paths.filter((path) => path.toLowerCase().endsWith(".pdf")));
    }),
  ];
  return () => stops.forEach((stop) => void stop.then((run) => run()));
}

export function onQuit(allowed: () => boolean): () => void {
  if (!native) return () => {};
  const stop = getCurrentWindow().onCloseRequested((event) => {
    if (!allowed()) event.preventDefault();
  });
  return () => void stop.then((run) => run());
}

export const windowButtons = {
  minimize: () => void getCurrentWindow().minimize(),
  maximize: () => void getCurrentWindow().toggleMaximize(),
  close: () => void getCurrentWindow().close(),
};

export function onMaximized(tell: (maximized: boolean) => void): () => void {
  if (!native) return () => {};
  const window = getCurrentWindow();
  const check = () => void window.isMaximized().then(tell);
  check();
  const stop = window.onResized(check);
  return () => void stop.then((run) => run());
}

export const quit = () => (native ? getCurrentWindow().destroy() : Promise.resolve());
