import { expect, type Page } from "@playwright/test";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";
import { dragOn, mod, openCopy, openPdf, test } from "./app";

const folderOf = (path: string) => path.replace(/\/\.$/, "");
const names = (page: Page) => page.locator(".thumbnail-label:nth-child(2)");
const choose = async (page: Page, sheet: number, item: string) => {
  await page.locator(".thumbnail").nth(sheet - 1).click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
};

test("page names from a box, bookmarks, renaming and undo", async ({ page }, info) => {
  const path = await openCopy(page, "small", folderOf(info.outputPath(".")));
  await expect(names(page).first()).toHaveText("A-101 - FLOOR PLAN");
  await choose(page, 1, "Reset All Page Labels");
  await expect(names(page).nth(1)).toHaveText("2");
  await page.getByRole("menuitem", { name: "Document" }).click();
  await page.getByRole("menuitem", { name: "Create Page Labels…" }).click();
  await page.getByRole("radio", { name: /Page Region/ }).check();
  await page.getByRole("button", { name: "Select" }).click();
  await dragOn(page, [0.74, 0.9], [0.97, 0.975]);
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("[Region1]");
  await expect(page.getByRole("dialog").locator("output")).toHaveText("SHEET A-101 FLOOR PLAN");
  await page.screenshot({ path: info.outputPath("region.png") });
  await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
  await page.screenshot({ path: info.outputPath("labels.png") });
  await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
  await expect(names(page).nth(1)).toHaveText("SHEET A-102 FLOOR PLAN");
  await page.keyboard.press(`${mod}+z`);
  await expect(names(page).nth(1)).toHaveText("2");
  await choose(page, 2, "Create Page Labels…");
  await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
  await expect(names(page).nth(1)).toHaveText("A-102 - FLOOR PLAN");
  await expect(names(page).first()).toHaveText("1");
  await choose(page, 1, "Rename Page Label");
  await page.getByRole("dialog").getByRole("textbox").fill("COVER");
  await page.keyboard.press("Enter");
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
  await openPdf(page, path);
  await expect(names(page).first()).toHaveText("COVER");
  await expect(names(page).nth(1)).toHaveText("A-102 - FLOOR PLAN");
});

test("copying, cutting and pasting pages", async ({ page }, info) => {
  await openCopy(page, "plain", folderOf(info.outputPath(".")));
  await page.locator(".thumbnail").first().click({ button: "right" });
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.getByRole("menuitem", { name: "Copy Pages" }).click();
  await choose(page, 3, "Paste Pages");
  await expect(names(page)).toHaveText(["A-101 - FLOOR PLAN", "A-102 - FLOOR PLAN", "A-103 - FLOOR PLAN", "A-101 - FLOOR PLAN"]);
  await choose(page, 2, "Cut Pages");
  await expect(names(page)).toHaveText(["A-101 - FLOOR PLAN", "A-103 - FLOOR PLAN", "A-101 - FLOOR PLAN"]);
});

async function scanOf(page: Page, lines: [string, number, number, number][], width: number, height: number, folder: string, turn = 0) {
  const drawn = await PDFDocument.create();
  const font = await drawn.embedFont(StandardFonts.Helvetica);
  const picture = await page.evaluate(
    ({ lines, width, height }) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [width * 2.5, height * 2.5];
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fbfaf6";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#222";
      ctx.scale(2.5, 2.5);
      for (const [text, x, y, size] of lines) {
        ctx.font = `${size}px Arial`;
        ctx.fillText(text, x, y);
      }
      return canvas.toDataURL("image/jpeg", 0.8);
    },
    { lines, width, height },
  );
  const image = await drawn.embedJpg(picture);
  for (let n = 0; n < 2; n++) {
    const sheet = drawn.addPage([width, height]);
    sheet.drawImage(image, { x: 0, y: 0, width, height });
    if (n) sheet.drawText("ALREADY TYPED", { x: 60, y: 60, size: 12, font, color: rgb(0, 0, 0) });
  }
  if (turn) drawn.getPages().forEach((sheet) => sheet.setRotation({ type: "degrees", angle: turn } as never));
  const path = `${folder}/scan.pdf`;
  await writeFile(path, await drawn.save());
  return path;
}

for (const [kind, width, height] of [["letter", 612, 792], ["sheet", 2592, 1728]] as const) {
  test(`OCR makes a scanned ${kind} searchable`, async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.goto("/");
    const path = await scanOf(page, [["DIVISION 22 PLUMBING", 90, 120, 18], ["Provide copper piping at the mechanical room.", 90, 160, 12], ["Geotechnical Data", width - 180, height - 60, 13]], width, height, folderOf(info.outputPath(".")));
    await openPdf(page, path);
    await page.keyboard.press(`${mod}+Shift+o`);
    const started = Date.now();
    await page.getByRole("button", { name: "Run OCR" }).click();
    await expect(page.locator(".notice")).toHaveText("Added searchable text to 1 page. 1 page already had text.", { timeout: 45_000 });
    console.log(kind, Date.now() - started, "ms");
    await page.keyboard.press(`${mod}+s`);
    await expect(page.locator(".unsaved")).toHaveCount(0);
    await openPdf(page, path);
    await page.keyboard.press(`${mod}+f`);
    await page.getByRole("textbox", { name: "Search" }).fill("copper piping");
    await page.keyboard.press("Enter");
    await expect(page.locator(".hit-row:not(.page)")).toHaveCount(1);
    await page.locator(".hit-row:not(.page) .hit").click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath("found.png") });
    await page.getByRole("textbox", { name: "Search" }).fill("Geotechnical Data");
    await page.keyboard.press("Enter");
    await expect(page.locator(".hit-row:not(.page)")).toHaveCount(1);
    expect((await PDFDocument.load(await readFile(path))).getPageCount()).toBe(2);
  });
}

test.describe("on Windows", () => {
  test.use({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36" });
  test("window buttons sit in the menu row", async ({ page }, info) => {
    await openCopy(page, "plain", folderOf(info.outputPath(".")));
    const close = (await page.locator(".window-button").last().boundingBox())!;
    const file = (await page.getByRole("menuitem", { name: "File", exact: true }).boundingBox())!;
    expect([close.x + close.width, close.y]).toEqual([1680, file.y]);
    await page.screenshot({ path: info.outputPath("windows.png") });
  });
});
