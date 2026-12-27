import { expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { clickOn, dragOn, expectListed, mod, openCopy, showList, test } from "./app";

const folderOf = (path: string) => path.replace(/\/\.$/, "");
const labels = (page: Page) => page.locator(".thumbnail-label:nth-child(2)");
const marks = (page: Page) => page.locator(".bookmark .row");
const dialog = (page: Page) => page.getByRole("dialog");
const ok = (page: Page, name = "OK") => dialog(page).getByRole("button", { name, exact: true }).click();
const choose = async (page: Page, sheet: number, ...items: string[]) => {
  await page.locator(".thumbnail").nth(sheet - 1).click({ button: "right" });
  for (const item of items) await page.getByRole("menuitem", { name: item }).first().click();
};
const openWith = async (page: Page, sample: string, folder: string, extra: Record<string, string>, host = "") => {
  const path = `${folder}/${sample}.pdf`;
  await copyFile(`.samples/${sample}.pdf`, path);
  await page.goto(`${host}/?${new URLSearchParams({ open: path, ...extra })}`);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
  await expect(labels(page).first()).toBeVisible();
  return path;
};
const save = async (page: Page) => {
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator(".unsaved")).toHaveCount(0);
};
const box = async (page: Page) => {
  await page.keyboard.press("r");
  await dragOn(page, [0.3, 0.3], [0.5, 0.5]);
};

test("bookmarks are added, renamed, nested, moved, deleted and saved", async ({ page }, info) => {
  const path = await openCopy(page, "plain", folderOf(info.outputPath(".")));
  await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(marks(page)).toHaveText(["A-101 - FLOOR PLAN", "A-102 - FLOOR PLAN", "A-103 - FLOOR PLAN"]);
  await marks(page).nth(1).click();
  await page.keyboard.press(`${mod}+b`);
  await page.getByRole("textbox", { name: "Bookmark name" }).fill("Details");
  await page.keyboard.press("Enter");
  await marks(page).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add Child" }).click();
  await page.getByRole("textbox", { name: "Bookmark name" }).fill("Notes");
  await page.keyboard.press("Enter");
  await expect(marks(page)).toHaveText(["A-101 - FLOOR PLAN", "Notes", "A-102 - FLOOR PLAN", "Details", "A-103 - FLOOR PLAN"]);
  const [from, to] = [(await marks(page).nth(4).boundingBox())!, (await marks(page).nth(2).boundingBox())!];
  await page.mouse.move(from.x + 40, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 1, { steps: 4 });
  await page.screenshot({ path: info.outputPath("drag.png") });
  await page.mouse.up();
  await expect(marks(page)).toHaveText(["A-101 - FLOOR PLAN", "Notes", "A-103 - FLOOR PLAN", "A-102 - FLOOR PLAN", "Details"]);
  await marks(page).nth(4).click();
  await page.keyboard.press("Delete");
  await expect(marks(page)).toHaveCount(4);
  await save(page);
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(marks(page)).toHaveText(["A-101 - FLOOR PLAN", "Notes", "A-103 - FLOOR PLAN", "A-102 - FLOOR PLAN"]);
  await page.getByRole("button", { name: "Collapse" }).first().click();
  await expect(marks(page)).toHaveText(["A-101 - FLOOR PLAN", "A-102 - FLOOR PLAN"]);
  await page.getByRole("button", { name: "Create Bookmarks" }).click();
  await ok(page);
  await expect(marks(page)).toHaveCount(5);
  await page.keyboard.press(`${mod}+z`);
  await expect(marks(page)).toHaveCount(2);
});

test("page setup, numbering and stamps on chosen pages", async ({ page }, info) => {
  const path = await openWith(page, "plain", folderOf(info.outputPath(".")), {});
  await box(page);
  await showList(page);
  await expectListed(page, 1);
  await choose(page, 1, "Page Setup…");
  await dialog(page).getByRole("combobox").first().selectOption({ label: "Tabloid (11 x 17 in)" });
  await page.screenshot({ path: info.outputPath("setup.png") });
  await ok(page);
  await expect(page.locator(".busy")).toHaveCount(0);
  await expectListed(page, 1);
  await choose(page, 2, "Number Pages…");
  await dialog(page).getByRole("radio", { name: /All pages/ }).check();
  await dialog(page).getByLabel("Prefix").fill("S-");
  await page.screenshot({ path: info.outputPath("number.png") });
  await ok(page);
  await expect(labels(page)).toHaveText(["S-1", "S-2", "S-3"]);
  await choose(page, 1, "Apply Stamp…");
  await dialog(page).getByRole("radio", { name: /All pages/ }).check();
  await page.screenshot({ path: info.outputPath("stamp.png") });
  await ok(page);
  await expectListed(page, 4);
  await page.screenshot({ path: info.outputPath("stamped.png") });
  await save(page);
  const saved = await PDFDocument.load(await readFile(path));
  expect(saved.getPages().map((one) => [one.getWidth(), one.getHeight()])).toEqual([[1224, 792], [3024, 2160], [3024, 2160]]);
});

test("replacing pages keeps markups when only the content changes", async ({ page }, info) => {
  const folder = folderOf(info.outputPath("."));
  await copyFile(".samples/small.pdf", `${folder}/newer.pdf`);
  await openWith(page, "plain", folder, { pick: `${folder}/newer.pdf` });
  await box(page);
  await showList(page);
  await choose(page, 1, "Replace Pages…");
  await dialog(page).getByRole("textbox", { name: "Replacement pages" }).fill("2-3");
  await expect(dialog(page).getByRole("button", { name: "Replace", exact: true })).toBeDisabled();
  await dialog(page).getByRole("textbox", { name: "Replacement pages" }).fill("4");
  await dialog(page).getByRole("checkbox").check();
  await page.screenshot({ path: info.outputPath("replace.png") });
  await ok(page, "Replace");
  await expect(page.locator(".busy")).toHaveCount(0);
  await expectListed(page, 1);
  await choose(page, 1, "Replace Pages…");
  await ok(page, "Replace");
  await expectListed(page, 0);
  await expect(labels(page)).toHaveCount(3);
});

test("headers and footers can be edited and removed after saving", async ({ page }, info) => {
  const path = await openWith(page, "small", folderOf(info.outputPath(".")), {});
  const edit = async () => {
    await page.getByRole("menuitem", { name: "Document" }).click();
    await page.getByRole("menuitem", { name: "Headers & Footers…" }).click();
  };
  await expect(async () => { await edit(); await expect(dialog(page)).toBeVisible({ timeout: 500 }); }).toPass();
  await dialog(page).getByLabel("Bottom right").click();
  await dialog(page).getByRole("combobox", { name: "Insert" }).selectOption({ label: "Page Number" });
  await dialog(page).getByLabel("Top center").fill("ISSUED FOR REVIEW");
  await dialog(page).getByRole("textbox", { name: "Font size" }).fill("60");
  await dialog(page).getByRole("textbox", { name: "Font size" }).press("Tab");
  await expect(dialog(page).locator("output")).toHaveText("ISSUED FOR REVIEW | 1");
  await page.screenshot({ path: info.outputPath("headers.png") });
  await ok(page);
  await expect(page.locator(".busy")).toHaveCount(0);
  await save(page);
  await page.screenshot({ path: info.outputPath("headed.png") });
  expect(await readFile(path, "latin1")).toContain("BPHeader");
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
  await edit();
  await expect(dialog(page).getByLabel("Top center")).toHaveValue("ISSUED FOR REVIEW");
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await ok(page);
  await expect(page.locator(".busy")).toHaveCount(0);
  await save(page);
  expect(await readFile(path, "latin1")).not.toContain("BPHeader");
});

test("exporting pages and markup summaries", async ({ page }, info) => {
  const folder = folderOf(info.outputPath("."));
  await openWith(page, "plain", folder, { save: `${folder}/out.pdf`, folder });
  await box(page);
  await page.locator(".thumbnail").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Export Pages" }).hover();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.keyboard.press("Escape");
  await choose(page, 1, "Markup Summary", "PDF…");
  await expect(page.getByRole("alert")).toContainText("Markup Summary saved.");
  expect((await PDFDocument.load(await readFile(`${folder}/out.pdf`))).getPageCount()).toBe(1);
  await copyFile(`${folder}/out.pdf`, `${folder}/summary.pdf`);
  for (const [name, start] of [["PNG…", "89504e47"], ["JPEG…", "ffd8ff"], ["TIFF…", "49492a00"]] as const) {
    await page.getByRole("button", { name: "Dismiss" }).click();
    await choose(page, 2, "Export Pages", name);
    await expect(page.getByRole("alert")).toContainText("Exported 1 page.", { timeout: 15_000 });
    expect((await readFile(`${folder}/out.pdf`)).toString("hex").startsWith(start)).toBe(true);
    if (name === "TIFF…") await copyFile(`${folder}/out.pdf`, `${folder}/page.tiff`);
  }
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.locator(".thumbnail").first().click();
  await page.locator(".thumbnail").nth(1).click({ modifiers: ["Shift"] });
  await choose(page, 1, "Export Pages", "PNG…");
  await expect(page.getByRole("alert")).toContainText("Exported 2 pages.", { timeout: 15_000 });
  expect((await readdir(folder)).filter((name) => name.endsWith(".png") && name.includes("Page"))).toEqual(["plain Page 001.png", "plain Page 002.png"]);
});

test("a page copied to a snapshot pastes at its true size", async ({ page, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openWith(page, "plain", folderOf(info.outputPath(".")), {});
  await showList(page);
  await choose(page, 1, "Copy Page to Snapshot");
  await expect(page.locator(".busy")).toHaveCount(0, { timeout: 15_000 });
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain("image/png");
  await page.locator(".thumbnail").nth(1).click();
  await page.keyboard.press(`${mod}+v`);
  await expectListed(page, 1);
});

test("repairing keeps every page, name, bookmark and markup", async ({ page }, info) => {
  const path = await openWith(page, "small", folderOf(info.outputPath(".")), {});
  await box(page);
  await showList(page);
  await choose(page, 1, "Repair PDF");
  await expect(page.getByRole("alert")).toContainText("Repaired");
  await expectListed(page, 1);
  await save(page);
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(labels(page).nth(1)).toHaveText("A-102 - FLOOR PLAN");
  await expectListed(page, 1);
  await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(marks(page)).toHaveCount(6);
  await clickOn(page, [0.3, 0.4]);
});

const PORT = 1431;
async function serve(recovery: string): Promise<ChildProcess> {
  const server = spawn("node_modules/.bin/vite", ["--bypass-lock", "--port", String(PORT)], { env: { ...process.env, BLUEPRINT_BRIDGE: "1", BLUEPRINT_RECOVERY: recovery }, stdio: ["pipe", "ignore", "ignore"] });
  await expect(async () => expect((await fetch(`http://localhost:${PORT}`)).ok).toBe(true)).toPass({ timeout: 15_000 });
  return server;
}
const stopped = (server: ChildProcess) => new Promise<void>((done) => { server.once("exit", () => done()); server.kill(); });

test("unsaved work comes back after a crash", async ({ page }, info) => {
  test.setTimeout(60_000);
  const folder = folderOf(info.outputPath("."));
  const recovery = `${folder}/recovery`;
  const host = `http://localhost:${PORT}`;
  const kept = async () => (await readdir(recovery, { recursive: true }).catch(() => [])).filter((name) => name.endsWith("state.json")).length;
  let server = await serve(recovery);
  try {
    const path = await openWith(page, "plain", folder, {}, host);
    const before = await readFile(path);
    await box(page);
    await expect.poll(kept, { timeout: 10_000 }).toBe(1);
    await save(page);
    await expect.poll(kept).toBe(0);
    await choose(page, 3, "Delete Pages…");
    await ok(page, "Delete");
    await expect(labels(page)).toHaveCount(2);
    await page.locator(".thumbnail").first().click();
    await box(page);
    await expect.poll(kept, { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(2500);
    await stopped(server);
    await page.goto("about:blank");
    server = await serve(recovery);
    await page.goto(`${host}/?recover`);
    await expect(dialog(page)).toContainText("plain.pdf");
    await page.screenshot({ path: info.outputPath("recover.png") });
    await ok(page, "Later");
    await page.goto(`${host}/?recover`);
    await ok(page);
    await expect(labels(page)).toHaveCount(2);
    await showList(page);
    await expectListed(page, 2);
    await expect(page.locator(".unsaved")).toHaveCount(1);
    expect(await kept()).toBe(1);
    await save(page);
    await expect.poll(kept).toBe(0);
    expect((await PDFDocument.load(await readFile(path))).getPageCount()).toBe(2);
    await writeFile(`${folder}/before.pdf`, before);
  } finally {
    await stopped(server);
  }
});
