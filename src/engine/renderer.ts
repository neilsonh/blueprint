import type { Rect } from "./geometry";
import type { Strip } from "./print";
import { SnapIndex } from "./snapping";

export type RenderJob = {
  id: number;
  page: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  background: string;
  priority: number;
  printing?: boolean;
  bare?: boolean;
};

export type PageSize = { width: number; height: number; label: string };
export type PdfLink = { rect: Rect; url: string | null; page: number | null };
export type PageChars = { text: string; boxes: Float32Array };
type Segments = { data: Float64Array; count: number };

export type ToRenderer =
  | { type: "opened"; pages: PageSize[] }
  | { type: "openFailed" }
  | { type: "rendered"; id: number; bitmap: ImageBitmap }
  | { type: "answer"; id: number; value: unknown }
  | { type: "failed"; id: number; cancelled: boolean };

export const PRIORITY = { view: 3, overview: 2, thumbnail: 1, prefetch: 0 } as const;
export const PAPER = "#ffffff";
const OVERVIEW_SIDE = 3072;
const THUMBNAIL_SIDE = 320;
const OVERVIEW_BYTES = 320 * 1024 * 1024;
const KEPT_SNAPS = 4;

export class RenderCancelled extends Error {
  name = "RenderCancelled";
}

export type Rendering = { promise: Promise<ImageBitmap>; cancel: () => void };
export type Picture = { bitmap: ImageBitmap; scale: number };

class Lane {
  private worker = new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
  private nextId = 1;
  private drawings = new Map<number, { resolve: (bitmap: ImageBitmap) => void; reject: (error: Error) => void }>();
  private answers = new Map<number, (value: unknown) => void>();
  private settle: { resolve: (pages: PageSize[]) => void; reject: (error: Error) => void } | null = null;

  constructor() {
    this.worker.onmessage = (event: MessageEvent<ToRenderer>) => this.receive(event.data);
    this.worker.onerror = () => this.receive({ type: "openFailed" });
  }

  private receive(message: ToRenderer) {
    if (message.type === "opened") this.settle?.resolve(message.pages);
    else if (message.type === "openFailed") this.settle?.reject(new Error("This PDF couldn't be opened. It may be damaged or password protected."));
    else if (message.type === "answer") {
      this.answers.get(message.id)?.(message.value);
      this.answers.delete(message.id);
    } else {
      const waiter = this.drawings.get(message.id);
      this.drawings.delete(message.id);
      if (message.type === "rendered") waiter ? waiter.resolve(message.bitmap) : message.bitmap.close();
      else waiter?.reject(message.cancelled ? new RenderCancelled() : new Error("This page couldn't be drawn."));
    }
  }

  open(data: ArrayBuffer): Promise<PageSize[]> {
    return new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
      this.worker.postMessage({ type: "open", data }, [data]);
    });
  }

  render(job: Omit<RenderJob, "id">): Rendering {
    const id = this.nextId++;
    const promise = new Promise<ImageBitmap>((resolve, reject) => {
      this.drawings.set(id, { resolve, reject });
      this.worker.postMessage({ type: "render", job: { ...job, id } });
    });
    return {
      promise,
      cancel: () => {
        const waiter = this.drawings.get(id);
        if (!waiter) return;
        this.drawings.delete(id);
        this.worker.postMessage({ type: "cancel", id });
        waiter.reject(new RenderCancelled());
      },
    };
  }

  ask<T>(type: string, payload: object): Promise<T | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.answers.set(id, resolve as (value: unknown) => void);
      this.worker.postMessage({ type, id, ...payload });
    });
  }

  stop() {
    this.worker.terminate();
    for (const waiter of this.drawings.values()) waiter.reject(new RenderCancelled());
    for (const answer of this.answers.values()) answer(null);
    this.drawings.clear();
    this.answers.clear();
  }
}

const spare: Lane[] = [];

export function warmUp() {
  while (spare.length < 2) spare.push(new Lane());
}

const takeLane = () => spare.shift() ?? new Lane();

export class PrintSource {
  private lane = takeLane();

  open(data: ArrayBuffer): Promise<PageSize[]> {
    window.setTimeout(warmUp, 2000);
    return this.lane.open(data);
  }

  picture(page: number, size: PageSize, side: number): Rendering {
    const scale = side / Math.max(size.width, size.height);
    return this.lane.render({ page, scale, offsetX: 0, offsetY: 0, width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale), background: PAPER, priority: PRIORITY.view, printing: true });
  }

  async ink(page: number, color: boolean, dpi: number): Promise<"mono" | "gray" | "color"> {
    return this.answered(await this.lane.ask<"mono" | "gray" | "color">("ink", { page, color, dpi }));
  }

  async strip(page: number, strip: Strip, ink: "mono" | "gray" | "color", jpeg: boolean): Promise<Uint8Array<ArrayBuffer>> {
    return this.answered(await this.lane.ask<Uint8Array<ArrayBuffer>>("strip", { page, strip, ink, jpeg }));
  }

  async rebuilt(): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = await this.lane.ask<Uint8Array<ArrayBuffer>>("rebuild", {});
    if (!bytes) throw new Error("This PDF couldn't be repaired. Nothing was changed.");
    return bytes;
  }

  private answered<T>(value: T | null): T {
    if (value === null) throw new Error("This page couldn't be drawn for the printer.");
    return value;
  }

  stop() {
    this.lane.stop();
  }
}

export class PageRenderer {
  private front = takeLane();
  private back = takeLane();
  private backReady: Promise<unknown> = Promise.resolve();
  private pages: PageSize[] = [];
  private overviews = new Map<number, Picture>();
  private overviewing = new Map<number, Promise<Picture | null>>();
  private thumbnails = new Map<number, Picture>();
  private thumbnailing = new Map<number, Promise<Picture | null>>();
  private characters = new Map<number, Promise<PageChars | null>>();
  private linked = new Map<number, Promise<PdfLink[]>>();
  private snaps = new Map<number, Promise<SnapIndex | null>>();
  private versions = new Map<number, number>();
  private listeners = new Set<(page: number) => void>();

  async open(data: ArrayBuffer): Promise<PageSize[]> {
    const copy = data.slice(0);
    const pages = this.front.open(data);
    this.backReady = this.back.open(copy).catch(() => {});
    window.setTimeout(warmUp, 2000);
    this.pages = await pages;
    return this.pages;
  }

  render(job: Omit<RenderJob, "id">): Rendering {
    return this.front.render(job);
  }

  region(page: number, scale: number, area: Rect): Promise<ImageBitmap> {
    return this.backReady.then(() => this.back.render({ page, scale, offsetX: -area.x, offsetY: -area.y, width: area.width, height: area.height, background: PAPER, priority: PRIORITY.prefetch }).promise);
  }

  async bare(page: number): Promise<Picture> {
    const { scale, job } = this.wholePage(page, OVERVIEW_SIDE, PRIORITY.prefetch);
    await this.backReady;
    return { scale, bitmap: await this.back.render({ ...job, bare: true }).promise };
  }

  private wholePage(page: number, side: number, priority: number) {
    const size = this.pages[page - 1]!;
    const scale = side / Math.max(size.width, size.height);
    return { scale, job: { page, scale, offsetX: 0, offsetY: 0, width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale), background: PAPER, priority } };
  }

  readyOverview(page: number): Picture | undefined {
    const known = this.overviews.get(page);
    if (known) {
      this.overviews.delete(page);
      this.overviews.set(page, known);
    }
    return known;
  }

  readyThumbnail(page: number): Picture | undefined {
    return this.thumbnails.get(page);
  }

  async overview(page: number, urgent: boolean): Promise<Picture | null> {
    const known = this.readyOverview(page);
    if (known) return known;
    if (!this.pages[page - 1]) return null;
    const running = this.overviewing.get(page);
    if (running && !urgent) return running;
    const version = this.versions.get(page) ?? 0;
    const { scale, job } = this.wholePage(page, OVERVIEW_SIDE, urgent ? PRIORITY.overview : PRIORITY.prefetch);
    if (!urgent) await this.backReady;
    const drawing = (urgent ? this.front : this.back).render(job).promise.then(
      (bitmap) => {
        if ((this.versions.get(page) ?? 0) !== version) {
          bitmap.close();
          return null;
        }
        const existing = this.overviews.get(page);
        if (existing) {
          bitmap.close();
          return existing;
        }
        const picture = { bitmap, scale };
        this.overviews.set(page, picture);
        this.trim(page);
        return picture;
      },
      () => null,
    );
    this.overviewing.set(page, drawing);
    void drawing.finally(() => this.overviewing.get(page) === drawing && this.overviewing.delete(page));
    return running ? Promise.race([running.then((picture) => picture ?? drawing), drawing.then((picture) => picture ?? running)]) : drawing;
  }

  private trim(keep: number) {
    const bytes = (picture: Picture) => picture.bitmap.width * picture.bitmap.height * 4;
    let total = [...this.overviews.values()].reduce((sum, picture) => sum + bytes(picture), 0);
    for (const [page, picture] of this.overviews) {
      if (total <= OVERVIEW_BYTES) return;
      if (page === keep) continue;
      total -= bytes(picture);
      picture.bitmap.close();
      this.overviews.delete(page);
    }
  }

  thumbnail(page: number): Promise<Picture | null> {
    const known = this.thumbnails.get(page);
    if (known) return Promise.resolve(known);
    const running = this.thumbnailing.get(page);
    if (running) return running;
    const version = this.versions.get(page) ?? 0;
    const { scale, job } = this.wholePage(page, THUMBNAIL_SIDE, PRIORITY.thumbnail);
    const drawing = this.backReady
      .then(() => this.back.render(job).promise)
      .then(
        (bitmap) => {
          if ((this.versions.get(page) ?? 0) !== version) return null;
          const picture = { bitmap, scale };
          this.thumbnails.set(page, picture);
          return picture;
        },
        () => null,
      );
    this.thumbnailing.set(page, drawing);
    void drawing.finally(() => this.thumbnailing.delete(page));
    return drawing;
  }

  private once<T>(cache: Map<number, Promise<T>>, page: number, load: () => Promise<T>): Promise<T> {
    let answer = cache.get(page);
    if (!answer) {
      answer = this.backReady.then(load);
      cache.set(page, answer);
    }
    return answer;
  }

  chars(page: number) {
    return this.once(this.characters, page, () => this.back.ask<PageChars>("chars", { page }));
  }

  links(page: number) {
    return this.once(this.linked, page, async () => (await this.back.ask<PdfLink[]>("links", { page })) ?? []);
  }

  snapIndex(page: number) {
    const answer = this.once(this.snaps, page, async () => {
      const found = await this.back.ask<Segments>("segments", { page });
      return found ? SnapIndex.build(found.data, found.count) : null;
    });
    this.snaps.delete(page);
    this.snaps.set(page, answer);
    for (const old of this.snaps.keys()) {
      if (this.snaps.size <= KEPT_SNAPS) break;
      this.snaps.delete(old);
    }
    return answer;
  }

  async hide(page: number, objects: number[]) {
    await Promise.all([this.front.ask("hide", { page, objects }), this.backReady.then(() => this.back.ask("hide", { page, objects }))]);
    this.versions.set(page, (this.versions.get(page) ?? 0) + 1);
    this.overviews.delete(page);
    this.overviewing.delete(page);
    this.thumbnails.delete(page);
    this.thumbnailing.delete(page);
    for (const listener of this.listeners) listener(page);
  }

  onRepaint(listener: (page: number) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  stop() {
    this.front.stop();
    this.back.stop();
    for (const picture of [...this.overviews.values(), ...this.thumbnails.values()]) picture.bitmap.close();
    this.overviews.clear();
    this.thumbnails.clear();
  }
}
