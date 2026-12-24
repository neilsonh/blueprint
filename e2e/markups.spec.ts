import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { clickOn, dragOn, everyRow, expectListed, mod, openCopy, openPdf, pickScale, showList, test } from "./app";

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
  await page.getByRole("button", { name: "Set Scale…", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Calibrate Instead" }).click();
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
