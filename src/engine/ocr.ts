import languageUrl from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import coreUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import type { Block, PSM, Worker } from "tesseract.js";
import type { Rect } from "./geometry";
import type { PageChars, PageRenderer, PageSize } from "./renderer";

export type FoundWord = { text: string; rect: Rect };
export type Tile = { x: number; y: number; width: number; height: number; core: Rect };

const SCALE = 300 / 72;
const TILE = 3400;
const OVERLAP = 260;
const SURE = 55;
const SURE_IN_DRAWINGS = 65;
const PAGE_LAYOUT = "3" as PSM;
const SCATTERED = "11" as PSM;
const ENGLISH = "eng";
const LSTM_ONLY = 1;

export const readersFor = (cores: number) => Math.min(4, Math.max(1, Math.floor(cores / 2)));

export function tilesOf(width: number, height: number): Tile[] {
  const [across, down] = [Math.ceil(width / TILE), Math.ceil(height / TILE)];
  const [w, h] = [width / across, height / down];
  return Array.from({ length: across * down }, (_, i) => {
    const core = { x: (i % across) * w, y: Math.floor(i / across) * h, width: w, height: h };
    const [x, y] = [Math.max(0, Math.floor(core.x - OVERLAP)), Math.max(0, Math.floor(core.y - OVERLAP))];
    return { x, y, width: Math.min(width, Math.ceil(core.x + w + OVERLAP)) - x, height: Math.min(height, Math.ceil(core.y + h + OVERLAP)) - y, core };
  });
}

const middle = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

export function wordsIn(blocks: Pick<Block, "paragraphs">[], tile: Tile, scale: number, sure: number): FoundWord[] {
  const words = blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words)));
  return words.flatMap(({ text, confidence, bbox }) => {
    if (confidence < sure || !/[\p{L}\p{N}]/u.test(text)) return [];
    const whole = { x: bbox.x0 + tile.x, y: bbox.y0 + tile.y, width: bbox.x1 - bbox.x0, height: bbox.y1 - bbox.y0 };
    const { x, y } = middle(whole);
    if (x < tile.core.x || y < tile.core.y || x >= tile.core.x + tile.core.width || y >= tile.core.y + tile.core.height) return [];
    return [{ text: text.trim(), rect: { x: whole.x / scale, y: whole.y / scale, width: whole.width / scale, height: whole.height / scale } }];
  });
}

export const hasText = (chars: PageChars | null) => !!chars && /\S/.test(chars.text);

export function withoutKnown(words: FoundWord[], chars: PageChars | null): FoundWord[] {
  if (!chars || !hasText(chars)) return words;
  const known = Array.from({ length: chars.text.length }, (_, i) => middle({ x: chars.boxes[i * 4]!, y: chars.boxes[i * 4 + 1]!, width: chars.boxes[i * 4 + 2]!, height: chars.boxes[i * 4 + 3]! })).filter((_, i) => /\S/.test(chars.text[i]!) && chars.boxes[i * 4 + 2]! > 0);
  return words.filter(({ rect }) => !known.some((p) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height));
}

export class TextReader {
  private idle: Worker[] = [];
  private everyone: Worker[] = [];
  private queue: ((worker: Worker) => void)[] = [];
  private stopped = false;

  async start(count: number) {
    const { createWorker } = await import("tesseract.js");
    await Promise.all(
      Array.from({ length: count }, async () => {
        const worker = await new Promise<Worker>((resolve, reject) => {
          const options = { workerPath: workerUrl, corePath: coreUrl, langPath: `${languageUrl}?name=`, workerBlobURL: false, cacheMethod: "none", errorHandler: reject };
          createWorker(ENGLISH, LSTM_ONLY, options).then(resolve, reject);
        });
        if (this.stopped) return void worker.terminate();
        this.everyone.push(worker);
        this.give(worker);
      }),
    );
  }

  private give(worker: Worker) {
    const next = this.queue.shift();
    if (next) next(worker);
    else this.idle.push(worker);
  }

  private take(): Promise<Worker> {
    const worker = this.idle.pop();
    return worker ? Promise.resolve(worker) : new Promise((resolve) => this.queue.push(resolve));
  }

  async read(renderer: PageRenderer, page: number, size: PageSize): Promise<FoundWord[]> {
    const tiles = tilesOf(Math.ceil(size.width * SCALE), Math.ceil(size.height * SCALE));
    const drawing = tiles.length > 1;
    const found = await Promise.all(
      tiles.map(async (tile) => {
        const worker = await this.take();
        try {
          const bitmap = await renderer.region(page, SCALE, tile);
          const canvas = document.createElement("canvas");
          canvas.width = tile.width;
          canvas.height = tile.height;
          canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
          bitmap.close();
          await worker.setParameters({ tessedit_pageseg_mode: drawing ? SCATTERED : PAGE_LAYOUT, user_defined_dpi: "300" });
          const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
          return wordsIn(data.blocks ?? [], tile, SCALE, drawing ? SURE_IN_DRAWINGS : SURE);
        } finally {
          this.give(worker);
        }
      }),
    );
    return found.flat();
  }

  stop() {
    this.stopped = true;
    for (const worker of this.everyone) void worker.terminate();
  }
}
