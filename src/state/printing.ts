import { backend, type PrintJob } from "../bridge";
import { isLandscape, place, stripsOf, type Sizing } from "../engine/print";
import type { PageSize, PrintSource } from "../engine/renderer";

export type Turn = "auto" | "portrait" | "landscape";
export type PrintPlan = { job: PrintJob; pages: number[]; sizing: Sizing; turn: Turn };
export type PrintRun = { done: Promise<boolean>; cancel: () => void };
export type Source = { pages: PageSize[]; drawing: PrintSource };

const CANCELLED = "cancelled";

export const turned = (page: PageSize, turn: Turn) => (turn === "auto" ? isLandscape(page) : turn === "landscape");

export function printPages({ pages, drawing }: Source, plan: PrintPlan, progress: (sheet: number, sheets: number) => void): PrintRun {
  let cancelled = false;
  const run = async () => {
    const { repeat, jpeg, areas } = await backend.startPrint(plan.job);
    const copies = Array.from({ length: repeat });
    const order = plan.job.collate ? copies.flatMap(() => plan.pages) : plan.pages.flatMap((page) => copies.map(() => page));
    for (const [i, page] of order.entries()) {
      progress(i + 1, order.length);
      const size = pages[page - 1]!;
      const landscape = turned(size, plan.turn);
      const area = landscape ? areas.landscape : areas.portrait;
      const ink = await drawing.ink(page, plan.job.color, Math.min(area.dpiX, area.dpiY));
      const strips = stripsOf(place(size, area, plan.sizing), area, ink);
      const draw = (n: number) => (strips[n] ? drawing.strip(page, strips[n], ink, jpeg) : null);
      await backend.printStep({ step: "begin", landscape });
      let next = draw(0);
      for (let n = 0; n < strips.length; n++) {
        const bits = await next;
        next = draw(n + 1);
        next?.catch(() => {});
        if (cancelled || !bits) throw new Error(CANCELLED);
        const { columns, rows, x, y, width, height } = strips[n]!;
        await backend.printStrip({ ink: ink === "color" && jpeg ? "jpeg" : ink, columns, rows, x, y, width, height }, bits);
      }
      await backend.printStep({ step: "end" });
      if (cancelled) throw new Error(CANCELLED);
    }
    await backend.printStep({ step: "finish" });
    return true;
  };
  return {
    done: run().catch(async (error: unknown) => {
      await backend.cancelPrint().catch(() => {});
      if (cancelled || (error instanceof Error && error.message === CANCELLED)) return false;
      throw error;
    }),
    cancel: () => void (cancelled = true),
  };
}
