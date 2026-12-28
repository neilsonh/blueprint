import { expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { copyFile, readFile } from "node:fs/promises";
import { dragOn, mod, onPage, openCopy, test } from "./app";

test("pages, labels, bookmarks, search and split view", async ({ page }, info) => {
  await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
  const field = page.getByRole("textbox", { name: "Page" });
  await expect(field).toHaveValue("A-101 - FLOOR PLAN (1 of 6)");
  await field.click();
  await field.fill("A-104");
  await field.press("Enter");
  await expect(field).toHaveValue("A-104 - FLOOR PLAN (4 of 6)");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(field).toHaveValue("A-101 - FLOOR PLAN (1 of 6)");
  await page.keyboard.press("Alt+b");
  await page.locator(".bookmark .row", { hasText: "A-105" }).click();
  await expect(field).toHaveValue("A-105 - FLOOR PLAN (5 of 6)");
  await page.keyboard.press("Alt+t");
  await page.locator(".thumbnail").nth(1).click();
  await expect(field).toHaveValue("A-102 - FLOOR PLAN (2 of 6)");
  await page.keyboard.press(`${mod}+f`);
  await page.getByRole("textbox", { name: "Search" }).fill("room 412");
  await page.keyboard.press("Enter");
  await expect(page.locator(".hit-row")).toHaveCount(2);
  await page.locator(".hit-row:not(.page) .hit").click();
  await expect(field).toHaveValue("A-104 - FLOOR PLAN (4 of 6)");
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("search.png") });
  await page.getByRole("checkbox", { name: "Check all", exact: true }).check();
  await page.getByRole("button", { name: "Highlight Checked" }).click();
  await expect(page.locator(".unsaved")).toHaveCount(1);
  await page.getByRole("button", { name: /Split Vertical/ }).click();
  await expect(page.locator(".viewer")).toHaveCount(2);
});

test("wheel zooms at the cursor and dragging pans", async ({ page }, info) => {
  await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
  const at = await onPage(page);
  const place = () => page.locator(".viewer .page-layer").evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).toFloat64Array());
  const before = await place();
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => (await place())[0]! / before[0]!).toBeGreaterThan(2);
  const zoomed = await place();
  await page.mouse.down();
  await page.mouse.move(...at(0.6, 0.6), { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await place())[12]! - zoomed[12]!).toBeGreaterThan(50);
  await page.keyboard.press(`${mod}+0`);
});

test("rotating and deleting pages then saving", async ({ page }, info) => {
  const path = await openCopy(page, "small", info.outputPath(".").replace(/\/\.$/, ""));
  await page.keyboard.press(`${mod}+Shift+Equal`);
  await expect(page.locator(".bar-text").last()).toHaveText("30.00 x 42.00 in");
  await page.getByRole("menuitem", { name: "Document" }).click();
  await page.getByRole("menuitem", { name: "Delete Pages…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("textbox", { name: "Page" })).toHaveValue(/of 5\)/);
  await expect(page.locator(".unsaved")).toHaveCount(1);
  await expect(page.locator(".thumbnail")).toHaveCount(5);
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
  expect((await PDFDocument.load(await readFile(path))).getPageCount()).toBe(5);
});

test("two documents sit in tabs and only the changed one is starred", async ({ page }, info) => {
  const folder = info.outputPath(".").replace(/\/\.$/, "");
  const [one, two] = [`${folder}/one.pdf`, `${folder}/two.pdf`];
  await copyFile(".samples/plain.pdf", one);
  await copyFile(".samples/small.pdf", two);
  await page.goto(`/?open=${encodeURIComponent(one)}&open=${encodeURIComponent(two)}`);
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveText(["one", "two"]);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
  await tabs.first().click();
  await expect(page.locator(".thumbnail")).toHaveCount(3);
  await page.keyboard.press("r");
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
  await expect(tabs).toHaveText(["one*", "two"]);
  await tabs.last().click();
  await expect(tabs).toHaveText(["one*", "two"]);
  await tabs.first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("tabs.png") });
  await page.keyboard.press(`${mod}+s`);
  await expect(tabs).toHaveText(["one", "two"]);
});
