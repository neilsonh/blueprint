import { expect } from "@playwright/test";
import { onPage, openCopy, test } from "./app";

test.describe.configure({ mode: "serial" });

test("a heavy sixty page set stays quick", async ({ page }, info) => {
  await page.goto("/");
  await page.waitForTimeout(1500);
  const opening = Date.now();
  await openCopy(page, "heavy", info.outputPath(".").replace(/\/\.$/, ""));
  const opened = Date.now() - opening;
  const turns: number[] = [];
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(700);
    turns.push(
      await page.evaluate(
        () =>
          new Promise<number>((done) => {
            const viewer = document.querySelector<HTMLElement>(".viewer")!;
            const start = performance.now();
            const next = String(Number(viewer.dataset.page) + 1);
            const check = () => (viewer.dataset.page === next && viewer.dataset.ready ? done(performance.now() - start) : requestAnimationFrame(check));
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", code: "PageDown" }));
            check();
          }),
      ),
    );
  }
  const at = await onPage(page);
  await page.mouse.move(...at(0.5, 0.5));
  await page.evaluate(() => {
    const frames: number[] = [];
    let last = performance.now();
    const tick = (now: number) => {
      frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Object.assign(window, { frames });
  });
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i % 20 < 12 ? -60 : 80);
  await page.mouse.down();
  for (let i = 0; i < 40; i++) await page.mouse.move(...at(0.5 + Math.sin(i / 6) * 0.2, 0.5 + Math.cos(i / 6) * 0.2));
  await page.mouse.up();
  const frames = (await page.evaluate(() => (window as unknown as { frames: number[] }).frames)).slice(1).sort((a, b) => a - b);
  const numbers = { opened, turns: turns.map(Math.round), frames: frames.length, typical: frames[Math.floor(frames.length * 0.5)], slow: frames[Math.floor(frames.length * 0.95)], worst: frames.at(-1) };
  console.log(JSON.stringify(numbers));
  expect(numbers.typical).toBeLessThan(25);
  expect(numbers.slow).toBeLessThan(50);
});
