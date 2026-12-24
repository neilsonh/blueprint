import { expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import type { PrintArea } from "../src/engine/print";
import { dragOn, mod, openCopy, test } from "./app";

type Strip = { ink: "mono" | "gray" | "color" | "jpeg"; columns: number; rows: number; x: number; y: number; width: number; height: number };
type Sheet = { landscape: boolean; strips: { strip: Strip; bits: Buffer }[]; ended: boolean };

const area = (dpi: number, width: number, height: number): PrintArea => ({ dpiX: dpi, dpiY: dpi, paperWidth: width * dpi, paperHeight: height * dpi, left: dpi / 6, top: dpi / 6, width: width * dpi - dpi / 3, height: height * dpi - dpi / 3 });
const areas = (dpi: number, [short, long]: [number, number]) => ({ portrait: area(dpi, short, long), landscape: area(dpi, long, short) });
const PAPERS = [{ id: 1, name: "Letter", width: 612, height: 792 }, { id: 17, name: "Tabloid", width: 792, height: 1224 }];

async function pretendPrinter(page: Page, { repeat = 1, jpeg = false, slow = 0, dpi = 600 } = {}) {
  const seen = { jobs: [] as Record<string, unknown>[], sheets: [] as Sheet[], finished: false, cancelled: false };
  await page.route("**/__bridge", async (route) => {
    const { command, args } = route.request().postDataJSON() as { command: string; args: { paper: number | null; job: Record<string, unknown>; step: string; landscape: boolean } };
    const describe = (paper: number | null) => ({ papers: PAPERS, paper: paper ?? 1, color: true, canColor: true, canDuplex: true, sides: "one", copies: 1, areas: areas(dpi, paper === 17 ? [11, 17] : [8.5, 11]) });
    const answers: Record<string, () => unknown> = {
      printers: () => [{ name: "Front Office", preferred: false }, { name: "Plan Room", preferred: true }],
      printer: () => describe(args.paper),
      printer_properties: () => ({ ...describe(17), sides: "long", copies: 3 }),
      start_print: () => {
        seen.jobs.push(args.job);
        return { repeat, jpeg, areas: areas(dpi, args.job.paper === 17 ? [11, 17] : [8.5, 11]) };
      },
      print_step: () => {
        if (args.step === "begin") seen.sheets.push({ landscape: args.landscape, strips: [], ended: false });
        else if (args.step === "end") seen.sheets.at(-1)!.ended = true;
        else seen.finished = true;
        return null;
      },
      cancel_print: () => ((seen.cancelled = true), null),
    };
    const answer = answers[command];
    if (answer) await route.fulfill({ json: { ok: answer() } });
    else await route.continue();
  });
  await page.route("**/__print", async (route) => {
    if (slow) await new Promise((done) => setTimeout(done, slow));
    seen.sheets.at(-1)!.strips.push({ strip: JSON.parse(route.request().headers().strip!) as Strip, bits: route.request().postDataBuffer()! });
    await route.fulfill({ body: "" });
  });
  return seen;
}

async function onPaper(page: Page, sheet: Sheet, file: string) {
  const strips = sheet.strips.map(({ strip, bits }) => ({ strip, bits: bits.toString("base64") }));
  const result = await page.evaluate(async (strips) => {
    const last = strips.at(-1)!.strip;
    const canvas = new OffscreenCanvas(Math.max(...strips.map(({ strip }) => strip.x + strip.width)), last.y + last.height);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    for (const { strip, bits } of strips) {
      const bytes = Uint8Array.from(atob(bits), (c) => c.charCodeAt(0));
      let picture: ImageBitmap;
      if (strip.ink === "jpeg") picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      else {
        const depth = strip.ink === "mono" ? 1 : strip.ink === "gray" ? 8 : 24;
        const stride = Math.ceil((strip.columns * depth) / 32) * 4;
        const data = new ImageData(strip.columns, strip.rows);
        for (let y = 0; y < strip.rows; y++)
          for (let x = 0; x < strip.columns; x++) {
            const from = (strip.rows - 1 - y) * stride;
            const at = (y * strip.columns + x) * 4;
            const level = depth === 1 ? (bytes[from + (x >> 3)]! & (0x80 >> (x % 8)) ? 255 : 0) : bytes[from + x]!;
            data.data.set(depth === 24 ? [bytes[from + x * 3 + 2]!, bytes[from + x * 3 + 1]!, bytes[from + x * 3]!, 255] : [level, level, level, 255], at);
          }
        picture = await createImageBitmap(data);
      }
      ctx.drawImage(picture, strip.x, strip.y, strip.width, strip.height);
    }
    const all = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let [red, dark] = [0, 0];
    for (let i = 0; i < all.length; i += 4) {
      if (all[i]! > 180 && all[i + 1]! < 90) red++;
      if (all[i]! < 60 && all[i + 1]! < 60) dark++;
    }
    const small = new OffscreenCanvas(canvas.width / 4, canvas.height / 4);
    const shrink = small.getContext("2d")!;
    shrink.imageSmoothingQuality = "high";
    shrink.drawImage(canvas, 0, 0, small.width, small.height);
    const png = new Uint8Array(await (await small.convertToBlob()).arrayBuffer());
    return { red, dark, png: Array.from(png) };
  }, strips);
  await writeFile(file, Buffer.from(result.png));
  return result;
}

const openPrint = async (page: Page) => {
  await page.keyboard.press(`${mod}+p`);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
};
const print = (page: Page) => page.getByRole("button", { name: "Print", exact: true }).click();

test("printing sends the chosen pages with unsaved markups", async ({ page }, info) => {
  await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
  const seen = await pretendPrinter(page, { dpi: 300 });
  await page.locator(".tool-bar").getByRole("button", { name: /^Rectangle/ }).first().click();
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await openPrint(page);
  await expect(page.getByLabel("Printer", { exact: true })).toHaveValue("Plan Room");
  await page.getByLabel("Paper", { exact: true }).selectOption("Tabloid");
  await page.getByLabel("Page range").fill("1, 3");
  await expect(page.getByText("Sheet 1 of 2")).toBeVisible();
  await expect(page.getByText("on 17 x 11 in paper")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("dialog.png") });
  await print(page);
  await expect(page.locator(".notice")).toHaveText("Sent to Plan Room.", { timeout: 20_000 });
  expect(seen.jobs).toEqual([{ printer: "Plan Room", title: "small.pdf", paper: 17, copies: 1, collate: true, sides: "one", color: true }]);
  expect(seen.sheets.map((sheet) => [sheet.landscape, sheet.ended, sheet.strips[0]!.strip.ink])).toEqual([[true, true, "color"], [false, true, "gray"]]);
  expect(seen.finished).toBe(true);
  const first = await onPaper(page, seen.sheets[0]!, info.outputPath("sheet1.png"));
  expect(first.red).toBeGreaterThan(1000);
  expect(first.dark).toBeGreaterThan(1000);
  expect((await onPaper(page, seen.sheets[1]!, info.outputPath("sheet2.png"))).dark).toBeGreaterThan(1000);
});

test("markups can be left off, and copies the printer can't make are repeated", async ({ page }, info) => {
  await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  const seen = await pretendPrinter(page, { repeat: 2, jpeg: true });
  await page.locator(".tool-bar").getByRole("button", { name: /^Rectangle/ }).first().click();
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await openPrint(page);
  await page.getByRole("button", { name: "Properties…" }).click();
  await expect(page.getByLabel("Copies")).toHaveValue("3");
  await expect(page.getByLabel("Sides")).toHaveValue("long");
  await page.getByLabel("Page range").fill("1-2");
  await page.getByLabel("Print markups").uncheck();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
  await print(page);
  await expect(page.locator(".notice")).toHaveText("Sent to Plan Room.", { timeout: 20_000 });
  expect(seen.sheets.map((sheet) => sheet.strips[0]!.strip.ink)).toEqual(["mono", "mono", "mono", "mono"]);
  expect((await onPaper(page, seen.sheets[0]!, info.outputPath("clean.png"))).red).toBe(0);
  await openPrint(page);
  await page.getByLabel("Page range").fill("1");
  await print(page);
  await expect(page.locator(".notice")).toHaveText("Sent to Plan Room.", { timeout: 20_000 });
  expect(seen.sheets[4]!.strips[0]!.strip.ink).toBe("jpeg");
  expect((await onPaper(page, seen.sheets[4]!, info.outputPath("jpeg.png"))).red).toBeGreaterThan(1000);
});

test("a running print can be cancelled", async ({ page }, info) => {
  await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
  const seen = await pretendPrinter(page, { slow: 250 });
  await openPrint(page);
  await print(page);
  await expect(page.getByText(/Printing sheet/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => seen.cancelled).toBe(true);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
  expect(seen.finished).toBe(false);
});
