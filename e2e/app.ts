import { expect, test as base, type Page } from "@playwright/test";
import { copyFile } from "node:fs/promises";

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error.stack ?? error)));
      page.on("console", (message) => message.type() === "error" && !message.text().includes("404") && problems.push(message.text()));
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export const mod = process.platform === "darwin" ? "Meta" : "Control";

export async function openCopy(page: Page, sample: string, folder: string): Promise<string> {
  const path = `${folder}/${sample}.pdf`;
  await copyFile(`.samples/${sample}.pdf`, path);
  await openPdf(page, path);
  return path;
}

export async function openPdf(page: Page, path: string) {
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(page.locator(".viewer").first()).toHaveAttribute("data-ready", "true");
}

export async function onPage(page: Page) {
  const box = (await page.locator(".viewer").first().boundingBox())!;
  return (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
}

export async function dragOn(page: Page, from: [number, number], to: [number, number]) {
  const at = await onPage(page);
  await page.mouse.move(...at(...from));
  await page.mouse.down();
  await page.mouse.move(...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2), { steps: 3 });
  await page.mouse.move(...at(...to), { steps: 3 });
  await page.mouse.up();
}

export async function clickOn(page: Page, ...points: [number, number][]) {
  const at = await onPage(page);
  for (const point of points) {
    await page.mouse.move(...at(...point));
    await page.mouse.down();
    await page.mouse.up();
  }
}

export async function showList(page: Page) {
  if (!(await page.locator(".markups-list").isVisible())) await page.getByRole("button", { name: "Markups List", exact: true }).click();
}

export const expectListed = (page: Page, total: number) => expect(page.locator(".markups-list")).toHaveAttribute("data-total", String(total));

export async function everyRow(page: Page) {
  const found = new Set<string>();
  const scroll = page.locator(".list-scroll");
  const height = await scroll.evaluate((node) => node.scrollHeight);
  for (let top = 0; top < height; top += 150) {
    await scroll.evaluate((node, to) => new Promise((done) => {
      node.scrollTop = to;
      requestAnimationFrame(() => requestAnimationFrame(done));
    }), top);
    for (const text of await page.locator(".list-row:not(.head)").allInnerTexts()) found.add(text);
  }
  return [...found].sort();
}

export async function pickScale(page: Page, label: string) {
  await page.getByRole("button", { name: "Scale Not Set" }).last().click();
  await page.getByRole("dialog").getByRole("combobox", { name: "Scale" }).selectOption(label);
  await page.getByRole("dialog").getByRole("button", { name: "Apply Scale" }).click();
}
