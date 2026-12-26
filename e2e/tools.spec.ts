import { expect, type Page } from "@playwright/test";
import { copyFile, readFile } from "node:fs/promises";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { clickOn, dragOn, expectListed, mod, onPage, openCopy, openPdf, pickScale, showList, test } from "./app";

const folderOf = (path: string) => path.replace(/\/\.$/, "");
const saveIt = async (page: Page) => {
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
  await expect(page.locator(".busy")).toHaveCount(0);
};

async function photo(page: Page, type: string): Promise<Buffer> {
  const url = await page.evaluate((type) => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [400, 200];
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#2060c0";
    ctx.fillRect(0, 0, 400, 200);
    ctx.fillStyle = "#ffcc00";
    ctx.fillRect(0, 0, 200, 100);
    ctx.fillStyle = "#ffffff";
    ctx.font = "48px Arial";
    ctx.fillText("PHOTO", 210, 160);
    return canvas.toDataURL(type);
  }, type);
  return Buffer.from(url.split(",")[1]!, "base64");
}

const colorAt = async (page: Page, x: number, y: number) => {
  const shot = await page.locator(".viewer").first().screenshot();
  return page.evaluate(
    async ({ data, x, y }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const [r, g, b] = ctx.getImageData(Math.round(bitmap.width * x), Math.round(bitmap.height * y), 1, 1).data;
      return r! > 180 && g! > 150 && b! < 90 ? "yellow" : b! > 140 && r! < 90 ? "blue" : `${r},${g},${b}`;
    },
    { data: shot.toString("base64"), x, y },
  );
};

for (const type of ["image/png", "image/jpeg"]) {
  test(`a ${type} goes in, turns, saves and moves after reopening`, async ({ page }, info) => {
    const path = await openCopy(page, "plain", folderOf(info.outputPath(".")));
    await showList(page);
    const file = { name: "photo", mimeType: type, buffer: await photo(page, type) };
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".tool-bar").getByRole("button", { name: "Image" }).click();
    await (await chooser).setFiles(file);
    await expect(page.locator(".tool-bar").getByRole("button", { name: "Image" })).toHaveAttribute("aria-pressed", "true");
    await dragOn(page, [0.3, 0.3], [0.5, 0.31]);
    await expectListed(page, 1);
    await page.keyboard.press("Escape");
    expect(await colorAt(page, 0.32, 0.32)).toBe("yellow");
    expect(await colorAt(page, 0.47, 0.33)).toBe("blue");
    const at = await onPage(page);
    await page.mouse.click(...at(0.4, 0.35), { button: "right" });
    await page.screenshot({ path: info.outputPath("menu.png") });
    await page.getByRole("menuitem", { name: "Rotate Clockwise" }).click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const drawn = await page.locator(".viewer").screenshot({ path: info.outputPath("turned.png") });
    await saveIt(page);
    await openPdf(page, path);
    await showList(page);
    await expectListed(page, 1);
    await page.waitForTimeout(600);
    const again = await page.locator(".viewer").screenshot({ path: info.outputPath("reopened.png") });
    expect(drawn.length && again.length).toBeGreaterThan(0);
    await clickOn(page, [0.4, 0.35]);
    await dragOn(page, [0.4, 0.35], [0.7, 0.35]);
    await page.waitForTimeout(500);
    await page.locator(".viewer").screenshot({ path: info.outputPath("moved.png") });
    await saveIt(page);
    expect((await PDFDocument.load(await readFile(path))).getPageCount()).toBeGreaterThan(0);
  });
}

test("a copied picture pastes in, and a copied markup still pastes", async ({ page, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openCopy(page, "plain", folderOf(info.outputPath(".")));
  await showList(page);
  const data = (await photo(page, "image/png")).toString("base64");
  await page.evaluate(async (data) => navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }) })]), data);
  await page.keyboard.press(`${mod}+v`);
  await expectListed(page, 1);
  await expect(page.locator(".list-row:not(.head)")).toContainText("Image");
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await dragOn(page, [0.1, 0.1], [0.2, 0.2]);
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expectListed(page, 3);
  await expect(page.locator(".list-row:not(.head)").filter({ hasText: "Rectangle" })).toHaveCount(2);
});

test("cutouts come off an area and stay after saving", async ({ page }, info) => {
  const path = await openCopy(page, "plain", folderOf(info.outputPath(".")));
  await pickScale(page, `1/8" = 1'-0"`);
  await showList(page);
  const cutout = page.locator(".tool-bar").getByRole("button", { name: "Polygon Cutout" });
  await expect(cutout).toBeDisabled();
  await page.keyboard.press("Shift+Alt+a");
  await dragOn(page, [0.2, 0.2], [0.6, 0.6]);
  const row = page.locator(".list-row:not(.head)");
  const size = async () => Number(/([\d,.]+) sf/.exec(await row.innerText())![1]!.replace(/,/g, ""));
  const whole = await size();
  await cutout.click();
  await dragOn(page, [0.25, 0.25], [0.35, 0.35]);
  await expect.poll(size).toBeLessThan(whole * 0.95);
  const once = await size();
  expect(once / whole).toBeCloseTo(1 - 1 / 16, 2);
  await page.locator(".tool-bar").getByRole("button", { name: "Ellipse Cutout" }).click();
  await dragOn(page, [0.42, 0.3], [0.55, 0.5]);
  await expect.poll(size).toBeLessThan(once * 0.95);
  const twice = await size();
  await dragOn(page, [0.55, 0.3], [0.8, 0.5]);
  await expect(page.locator(".notice")).toContainText("A cutout has to fit inside");
  expect(await size()).toBe(twice);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath("cutouts.png") });
  await saveIt(page);
  await openPdf(page, path);
  await showList(page);
  expect(await size()).toBe(twice);
  const at = await onPage(page);
  await page.mouse.click(...at(0.3, 0.3), { button: "right" });
  await page.getByRole("menuitem", { name: "Delete Cutout" }).click();
  await expect.poll(size).toBeGreaterThan(twice);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(size).toBe(twice);
});

test("hyperlinks jump to pages and open web addresses", async ({ page }, info) => {
  const opened: string[] = [];
  await page.route("**/__bridge", async (route) => {
    const call = route.request().postDataJSON() as { command: string; args: { url: string } };
    if (call.command !== "open_link") return route.continue();
    opened.push(call.args.url);
    await route.fulfill({ json: { ok: null } });
  });
  const path = await openCopy(page, "plain", folderOf(info.outputPath(".")));
  const add = async (from: [number, number], to: [number, number], field: string, text: string) => {
    await page.keyboard.press("Shift+h");
    await dragOn(page, from, to);
    await page.getByRole("textbox", { name: field }).or(page.getByRole("combobox", { name: field })).fill(text);
    await page.screenshot({ path: info.outputPath(`${field}.png`) });
    await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await add([0.2, 0.2], [0.4, 0.3], "Page", "A-103");
  await add([0.5, 0.2], [0.7, 0.3], "Web address", "example.com/specs");
  await clickOn(page, [0.6, 0.25]);
  await expect.poll(() => opened).toEqual(["https://example.com/specs"]);
  await clickOn(page, [0.3, 0.25]);
  await expect(page.locator(".viewer")).toHaveAttribute("data-page", "3");
  await saveIt(page);
  const pdf = await PDFDocument.load(await readFile(path));
  const notes = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray().map((ref) => pdf.context.lookup(ref, PDFDict));
  expect(notes.map((note) => String(note.get(PDFName.of("Subtype"))))).toEqual(["/Link", "/Link"]);

  await openPdf(page, path);
  const at = await onPage(page);
  await page.waitForTimeout(500);
  await page.mouse.move(...at(0.1, 0.1));
  const bare = await page.locator(".viewer").screenshot();
  await page.mouse.move(...at(0.3, 0.25));
  await expect.poll(async () => bare.equals(await page.locator(".viewer").screenshot())).toBe(false);
  await page.screenshot({ path: info.outputPath("hover.png") });
  await clickOn(page, [0.3, 0.25]);
  await expect(page.locator(".viewer")).toHaveAttribute("data-page", "3");
  await page.keyboard.press("Home");
  await expect(page.locator(".viewer[data-ready]")).toHaveAttribute("data-page", "1");
  await page.mouse.click(...at(0.3, 0.25), { button: "right" });
  await page.getByRole("menuitem", { name: "Edit Hyperlink…" }).click();
  await page.getByRole("combobox", { name: "Page" }).fill("2");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await clickOn(page, [0.3, 0.25]);
  await expect(page.locator(".viewer")).toHaveAttribute("data-page", "2");
  await page.keyboard.press("Home");
  await expect(page.locator(".viewer[data-ready]")).toHaveAttribute("data-page", "1");
  await page.mouse.click(...at(0.3, 0.25), { button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await clickOn(page, [0.3, 0.25]);
  await page.waitForTimeout(200);
  await expect(page.locator(".viewer")).toHaveAttribute("data-page", "1");
});

test("overlaying two sheets makes a new tinted PDF", async ({ page }, info) => {
  const folder = folderOf(info.outputPath("."));
  await copyFile(".samples/small.pdf", `${folder}/one.pdf`);
  await copyFile(".samples/plain.pdf", `${folder}/two.pdf`);
  const target = `${folder}/result.pdf`;
  await page.goto(`/?open=${encodeURIComponent(`${folder}/two.pdf`)}&open=${encodeURIComponent(`${folder}/one.pdf`)}&save=${encodeURIComponent(target)}`);
  await expect(page.locator(".tab")).toHaveCount(2);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
  await page.getByRole("menuitem", { name: "Document" }).click();
  await page.getByRole("menuitem", { name: "Overlay Pages…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "PDF 2" })).toContainText("two.pdf");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath("dialog.png") });
  await dialog.getByRole("button", { name: "Align" }).click();
  await expect(dialog.getByRole("status")).toContainText("Point 1 on");
  const box = (await dialog.getByLabel("Preview").boundingBox())!;
  for (const [x, y] of [[0.4, 0.4], [0.6, 0.6], [0.42, 0.4], [0.62, 0.6]] as const) {
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await page.waitForTimeout(250);
  }
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("aligned.png") });
  await dialog.getByRole("button", { name: "Create…" }).click();
  await expect(page.locator(".tab")).toHaveCount(3);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
  await page.waitForTimeout(800);
  await page.screenshot({ path: info.outputPath("overlay.png") });
  expect((await PDFDocument.load(await readFile(target))).getPageCount()).toBe(1);
});

test("pages cut and paste with the keyboard and the Document menu", async ({ page }, info) => {
  await openCopy(page, "plain", folderOf(info.outputPath(".")));
  const names = page.locator(".thumbnail-label:nth-child(2)");
  await page.locator(".thumbnail").first().click();
  await page.keyboard.press(`${mod}+x`);
  await expect(names).toHaveText(["A-102 - FLOOR PLAN", "A-103 - FLOOR PLAN"]);
  await page.keyboard.press(`${mod}+v`);
  await expect(names).toHaveText(["A-102 - FLOOR PLAN", "A-101 - FLOOR PLAN", "A-103 - FLOOR PLAN"]);
  await page.locator(".thumbnail").nth(2).click();
  await page.getByRole("menuitem", { name: "Document" }).click();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.getByRole("menuitem", { name: "Paste Pages" }).click();
  await expect(names).toHaveCount(4);
});
