import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { clickOn, dragOn, everyRow, expectListed, mod, onPage, openCopy, openPdf, pickScale, showList, test } from "./app";

const DRAGGED = ["Text Box", "Callout", "Cloud", "Line", "Arrow", "Arc", "Dimension", "Rectangle", "Ellipse", "Polygon", "Pen", "Highlight", "Length", "Area", "Perimeter", "Diameter", "Center Radius", "Volume"];
const CLICKED = ["Polyline", "Polylength", "Angle", "Count"];

async function drawEverything(page: Page) {
  const names = [...DRAGGED, ...CLICKED, "Cloud+", "Stamp"];
  for (const [i, name] of names.entries()) {
    const x = 0.12 + (i % 6) * 0.13;
    const y = 0.08 + Math.floor(i / 6) * 0.22;
    const button = page.locator(".tool-bar").getByRole("button", { name: new RegExp(`^${name.replace("+", "\\+")}( \\(|$)`) });
    await button.first().click();
    if (name === "Stamp") await clickOn(page, [x + 0.05, y + 0.05]);
    else if (CLICKED.includes(name)) {
      await clickOn(page, [x, y], [x + 0.05, y + 0.1], [x + 0.09, y + 0.02]);
      if (name !== "Angle") await page.keyboard.press("Enter");
    } else await dragOn(page, [x, y], [x + 0.08, y + 0.1]);
    if (name === "Cloud+") await clickOn(page, [x + 0.1, y + 0.13]);
    const editor = page.locator(".inline-editor");
    if (["Text Box", "Callout", "Cloud+"].includes(name)) {
      await expect(editor).toBeFocused();
      await page.keyboard.type(`${name} note`);
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
    }
  }
  return names.length;
}

async function annotationsOf(path: string) {
  const pdf = await PDFDocument.load(await readFile(path));
  return { pdf, dicts: pdf.getPages().flatMap((p) => (p.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? []).map((ref) => pdf.context.lookup(ref, PDFDict))) };
}

for (const pageNumber of [1, 3]) {
  test(`every tool draws, saves and reopens on page ${pageNumber}`, async ({ page }, info) => {
    const path = await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
    for (let i = 1; i < pageNumber; i++) await page.keyboard.press("PageDown");
    await expect(page.locator(".viewer[data-ready]")).toHaveAttribute("data-page", String(pageNumber));
    await pickScale(page, `1/8" = 1'-0"`);
    const total = await drawEverything(page);
    await showList(page);
    await expectListed(page, total);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const drawn = await page.locator(".viewer").screenshot({ path: info.outputPath("drawn.png") });
    const rows = await everyRow(page);
    expect(rows).toHaveLength(total);
    const original = await readFile(path);
    await page.keyboard.press(`${mod}+s`);
    await expect(page.locator(".unsaved")).toHaveCount(0);
    await expect(page.locator(".busy")).toHaveCount(0);

    const saved = await readFile(path);
    expect(saved.subarray(0, original.length).equals(original)).toBe(true);
    const { dicts, pdf } = await annotationsOf(path);
    expect(dicts).toHaveLength(total);
    for (const dict of dicts) expect(dict.lookupMaybe(PDFName.of("AP"), PDFDict)).toBeTruthy();

    await openPdf(page, path);
    for (let i = 1; i < pageNumber; i++) await page.keyboard.press("PageDown");
    await showList(page);
    await expectListed(page, total);
    expect(await everyRow(page)).toEqual(rows);
    await page.waitForTimeout(600);
    await page.locator(".viewer").screenshot({ path: info.outputPath("reopened.png") });

    for (const dict of dicts) for (const key of ["BPData", "BPRect", "BPModified", "BPContents", "BPMatrix"]) dict.delete(PDFName.of(key));
    const foreign = path.replace(".pdf", "-elsewhere.pdf");
    await writeFile(foreign, await pdf.save());
    await openPdf(page, foreign);
    for (let i = 1; i < pageNumber; i++) await page.keyboard.press("PageDown");
    await showList(page);
    await expectListed(page, total - 1);
    await page.waitForTimeout(600);
    await page.locator(".viewer").screenshot({ path: info.outputPath("elsewhere.png") });
    expect(drawn.length).toBeGreaterThan(0);
  });
}

test("moving, undoing, copying and deleting a markup", async ({ page }, info) => {
  await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await showList(page);
  await page.keyboard.press("r");
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await expectListed(page, 1);
  await expect(page.locator(".properties-kind")).toHaveAttribute("aria-label", "Rectangle");
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expectListed(page, 2);
  await page.keyboard.press("Delete");
  await expectListed(page, 1);
  await page.keyboard.press(`${mod}+z`);
  await expectListed(page, 2);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expectListed(page, 0);
  await expect(page.locator(".unsaved")).toHaveCount(0);
});

test("closing with unsaved changes asks first", async ({ page }, info) => {
  const path = await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await page.keyboard.press("e");
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await page.locator(".tab-close").click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".tab")).toHaveCount(1);
  await page.locator(".tab-close").click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".start")).toBeVisible();
  expect((await annotationsOf(path)).dicts).toHaveLength(1);
});

test("calibrating sets the scale that measurements use", async ({ page }, info) => {
  await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await showList(page);
  await page.getByRole("button", { name: "Measurements", exact: true }).click();
  await page.getByRole("button", { name: "Calibrate", exact: true }).last().click();
  await dragOn(page, [0.1, 0.05], [0.5, 0.05]);
  await page.getByRole("dialog").getByRole("textbox").fill("40'");
  await page.getByRole("dialog").getByRole("button", { name: "Set Scale" }).click();
  await page.keyboard.press("Shift+Alt+l");
  await dragOn(page, [0.1, 0.05], [0.5, 0.05]);
  await expect(page.locator(".list-row:not(.head)")).toContainText("40'-0\"");
});

test("toolbars, columns, line ends and captions follow the settings", async ({ page }, info) => {
  await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await showList(page);
  const bar = page.getByRole("toolbar", { name: "Tools" });
  await bar.getByRole("group", { name: "Shapes" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rotation" }).click();
  await expect(bar.getByRole("group", { name: "Rotation" })).toHaveCount(0);
  await bar.getByRole("group", { name: "Shapes" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Zoom" }).click();
  await expect(bar.getByRole("group", { name: "Zoom" })).toHaveCount(1);
  await page.keyboard.press("l");
  await dragOn(page, [0.3, 0.3], [0.6, 0.5]);
  await page.getByRole("button", { name: "End", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Closed arrow" }).click();
  await page.getByRole("button", { name: "Properties", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Properties" });
  await panel.getByRole("textbox", { name: "X1" }).fill("2");
  await panel.getByRole("textbox", { name: "X1" }).press("Enter");
  await expect(panel.getByRole("textbox", { name: "X1" })).toHaveValue("2.0000");
  await page.reload();
  await expect(bar.getByRole("group", { name: "Zoom" })).toHaveCount(1);
});

test("flattening puts markups into the drawing and hiding only hides them", async ({ page }, info) => {
  const path = await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await showList(page);
  await page.keyboard.press("r");
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await page.getByRole("button", { name: "Hide Markups" }).click();
  await expectListed(page, 1);
  await page.getByRole("button", { name: "Hide Markups" }).click();
  await page.keyboard.press(`${mod}+Shift+m`);
  await page.getByRole("dialog").getByRole("button", { name: "Flatten" }).click();
  await expectListed(page, 0);
  await page.waitForTimeout(500);
  await page.locator(".viewer").screenshot({ path: info.outputPath("flattened.png") });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
  expect((await annotationsOf(path)).dicts).toHaveLength(0);
});

test("an area with no scale asks for one, then selects from anywhere inside", async ({ page }, info) => {
  const path = await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await showList(page);
  const row = page.locator(".list-row:not(.head)");
  const panel = page.getByRole("complementary", { name: "Properties" });
  await page.keyboard.press("Shift+Alt+a");
  await dragOn(page, [0.2, 0.2], [0.6, 0.6]);
  const dialog = page.getByRole("dialog", { name: "Apply Scale to Pages" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Pages" })).toHaveValue("Current (1)");
  await expectListed(page, 1);
  await dialog.getByRole("combobox", { name: "Scale", exact: true }).selectOption(`1/8" = 1'-0"`);
  await page.screenshot({ path: info.outputPath("scale.png") });
  await dialog.getByRole("button", { name: "Apply Scale" }).click();
  await expect(row).toContainText(" sf");
  await dragOn(page, [0.3, 0.3], [0.4, 0.4]);
  await expect(dialog).toHaveCount(0);
  await expectListed(page, 2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".properties-kind")).toHaveCount(0);
  await clickOn(page, [0.52, 0.53]);
  await page.getByRole("button", { name: "Properties", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Subject" })).toHaveValue("Area Measurement");
  const wide = Number(await panel.getByRole("textbox", { name: "Document Width", exact: true }).inputValue());
  await clickOn(page, [0.36, 0.33]);
  await expect.poll(async () => Number(await panel.getByRole("textbox", { name: "Document Width", exact: true }).inputValue())).toBeLessThan(wide * 0.5);

  await panel.getByRole("button", { name: "Fill color" }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: info.outputPath("palette.png") });
  await page.getByRole("button", { name: "#00ff40" }).click();
  await panel.getByRole("textbox", { name: "Fill opacity" }).fill("30");
  await panel.getByRole("textbox", { name: "Fill opacity" }).press("Enter");
  await panel.getByRole("textbox", { name: "Opacity", exact: true }).fill("50");
  await panel.getByRole("textbox", { name: "Opacity", exact: true }).press("Enter");
  await page.waitForTimeout(250);
  await page.screenshot({ path: info.outputPath("filled.png") });

  await panel.getByRole("button", { name: "Color", exact: true }).click();
  await page.getByRole("button", { name: "More colors" }).click();
  await page.getByLabel("Custom color").fill("#123456");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: "Color", exact: true }).click();
  await expect(page.getByRole("button", { name: "#123456" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: `1/8" = 1'-0"` }).last().click();
  await dialog.getByRole("radio", { name: "Custom" }).check();
  await dialog.getByRole("checkbox", { name: "Separate Y Scale" }).check();
  await dialog.getByRole("textbox", { name: "X scale actual length" }).fill("10");
  await dialog.getByRole("textbox", { name: "Y scale actual length" }).fill("20");
  await dialog.getByRole("combobox", { name: "Precision" }).selectOption("1/2");
  await page.screenshot({ path: info.outputPath("custom.png") });
  await dialog.getByRole("button", { name: "Apply Scale" }).click();
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
  const { dicts } = await annotationsOf(path);
  const measure = dicts[0]!.lookup(PDFName.of("Measure"), PDFDict);
  expect(measure.lookupMaybe(PDFName.of("Y"), PDFArray)).toBeTruthy();
  const rows = await everyRow(page);
  await openPdf(page, path);
  await showList(page);
  await expectListed(page, 2);
  expect(await everyRow(page)).toEqual(rows);
});

test("one Escape leaves the tool, the selection and an unfinished shape", async ({ page }, info) => {
  await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await pickScale(page, `1/8" = 1'-0"`);
  await showList(page);
  const tool = (name: string) => page.locator(".tool-bar").getByRole("button", { name: new RegExp(`^${name}( \\(|$)`) }).first();
  await tool("Length").click();
  await dragOn(page, [0.2, 0.2], [0.5, 0.2]);
  await expect(tool("Length")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(tool("Length")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".list-row.on")).toHaveCount(0);
  await tool("Polylength").click();
  await clickOn(page, [0.2, 0.4], [0.4, 0.4], [0.4, 0.5]);
  await page.keyboard.press("Escape");
  await expect(tool("Polylength")).toHaveAttribute("aria-pressed", "false");
  await expectListed(page, 1);
});

test("rotation, hatch, centroid, captions, text styles and replies are saved", async ({ page }, info) => {
  const path = await openCopy(page, "plain", info.outputPath(".").replace(/\/\.$/, ""));
  await pickScale(page, `1/8" = 1'-0"`);
  await showList(page);
  await page.keyboard.press("Shift+Alt+a");
  await dragOn(page, [0.25, 0.2], [0.55, 0.6]);
  await page.keyboard.press("Escape");
  await clickOn(page, [0.3, 0.3]);
  const at = await onPage(page);
  const [middle, top] = [at(0.4, 0.4), at(0.4, 0.2)];
  await page.mouse.move(top[0], top[1] - 26);
  await page.mouse.down();
  await page.mouse.move(middle[0] + 100, middle[1] - 60, { steps: 4 });
  await page.mouse.move(middle[0] + 200, middle[1], { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Properties", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Properties" });
  const box = (name: string) => panel.getByRole("textbox", { name, exact: true });
  await expect.poll(async () => Math.round(Number(await box("Rotation").inputValue()))).toBe(90);
  await box("Rotation").fill("0");
  await box("Rotation").press("Enter");
  await box("Label").fill("Slab");
  await box("Label").press("Enter");
  await panel.getByRole("button", { name: "Hatch", exact: true }).click();
  await page.screenshot({ path: info.outputPath("hatches.png") });
  await page.getByRole("menuitem", { name: "Brick", exact: true }).click();
  await panel.getByRole("checkbox", { name: "Show Centroid" }).check();
  await panel.getByRole("checkbox", { name: "Show Segment Values" }).check();
  await panel.getByRole("radio", { name: "Align Horizontally" }).check();
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("checkbox", { name: "Label" }).check();
  await page.getByRole("checkbox", { name: "Perimeter" }).check();
  await page.keyboard.press("Escape");
  for (const name of ["Underline", "Strikethrough", "Superscript"]) await panel.getByRole("button", { name }).click();
  await page.screenshot({ path: info.outputPath("area.png") });
  await panel.getByRole("button", { name: "Superscript" }).click();
  await panel.getByRole("button", { name: "Strikethrough" }).click();
  await box("Rotation").fill("30");
  await box("Rotation").press("Enter");
  await expect(box("Rotation")).toHaveValue("30");
  const up = (await panel.getByRole("button", { name: "Rotation up" }).boundingBox())!;
  await page.mouse.move(up.x + up.width / 2, up.y + up.height / 2);
  await page.mouse.down();
  await expect.poll(async () => Number(await box("Rotation").inputValue())).toBeGreaterThan(40);
  await page.mouse.up();
  await page.keyboard.press(`${mod}+z`);
  await expect(box("Rotation")).toHaveValue("30");
  await panel.getByRole("button", { name: "(0) Replies" }).click();
  await page.keyboard.type("Check this");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "(1) Replies" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("turned.png") });
  await page.keyboard.press("Escape");
  await page.locator(".tool-bar").getByRole("button", { name: /^Rectangle/ }).first().click();
  await dragOn(page, [0.6, 0.3], [0.8, 0.4]);
  await panel.getByRole("button", { name: "Hatch", exact: true }).click();
  await page.getByRole("menuitem", { name: "20% Dots" }).click();
  await box("Rotation").fill("45");
  await box("Rotation").press("Enter");
  await page.screenshot({ path: info.outputPath("rectangle.png") });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".tab.on, .tab[aria-selected=true]").first()).not.toContainText("*");
  await openPdf(page, path);
  await showList(page);
  await expectListed(page, 2);
  await expect(page.locator(".list-row.reply")).toContainText("Check this");
  await page.locator(".list-row", { hasText: "Area Measurement" }).last().click();
  await expect(box("Rotation")).toHaveValue("30");
  await expect(panel.getByRole("button", { name: "Hatch", exact: true })).toHaveText("Brick");
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("reopened.png") });
  await page.locator(".list-row.reply").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(panel.getByRole("button", { name: "(0) Replies" })).toBeVisible();
  await page.keyboard.press(`${mod}+s`);
  await expect.poll(async () => (await annotationsOf(path)).dicts.length).toBe(2);
});
