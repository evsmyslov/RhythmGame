import { expect, test } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test("a measured stall appears on pause, and each third excludes interruptions", async ({ page, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 640, height: 320 });
  await openAttempt(page, { notes: [], duration: 9, fps: 100 });
  await page.evaluate(() => {
    driver.advance(510);
    driver.advance(800, false);
    driver.advance(1000);
  });
  await page.locator("#pause-button").click();
  const button = page.locator("#ready-frames");
  const data = page.locator("#frame-report-data");
  await button.click();
  const text = await data.inputValue();
  expect(text).toContain("First third · n=70\nMean 14.1 ms · P95 10 ms · P99 300 ms\nMax 300 ms · >12.5 ms 1.4% · >33 ms 1.4%");
  expect(text).not.toContain("Middle third");
  await page.locator("#copy-frame-report").click();
  await expect(page.locator("#frame-copy-status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await expect(page.locator("#copy-frame-report")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("pause-frame-report.jpg"), type: "jpeg", quality: 90 });
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  await page.evaluate(async () => {
    driver.advance(2400, false); // Time on pause.
    await window.attempt.start();
    cancelAnimationFrame(window.attempt.animation);
    driver.advance(2990);
    driver.advance(3400, false); // This interval crosses a third boundary.
    driver.advance(9100);
  });
  await page.locator("#result-diagnostics summary").click();
  await page.locator("#result-frames").click();
  const result = await data.inputValue();
  expect(result).toContain("First third · n=128");
  expect(result).toContain("Middle third · n=258\nMean 10 ms · P95 10 ms · P99 10 ms\nMax 10 ms");
  expect(result).toContain("Last third · n=300\nMean 10 ms · P95 10 ms · P99 10 ms\nMax 10 ms");
  expect(result).not.toContain("410 ms");
  await page.keyboard.press("Escape");
  // The media position restarts at zero while the monotonic clock keeps running.
  await page.evaluate(() => {
    const startMs = performance.now();
    window.attempt.playedTime = () => (performance.now() - startMs) / 1000;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => callback === window.attempt.tick ? 0 : request(callback);
  });
  await page.locator("#replay-button").click();
  await page.waitForFunction(() => window.attempt.phase === "playing", null, { polling: 20 });
  await page.evaluate(() => driver.advance(9130));
  await page.locator("#pause-button").click();
  await button.click();
  await expect(data).toHaveValue(/First third · n=2\nMean 10 ms · P95 10 ms · P99 10 ms\nMax 10 ms/);
  expect(await data.inputValue()).not.toContain("Middle third");
});

test.describe("device report in Russian", () => {
  test.use({ locale: "ru-RU", viewport: { width: 640, height: 320 }, hasTouch: true });
  test("buffering is excluded and a WebView can select the report when clipboard access fails", async ({ page }) => {
    await openAttempt(page, { notes: [], duration: 9, fps: 100, stream: true });
    await page.evaluate(() => {
      driver.media.time = .1;
      driver.advance(100);
      driver.media.state = "buffering";
      driver.advance(800);
    });
    await expect(page.locator("#stream-wait")).toBeVisible();
    await page.evaluate(() => {
      driver.media.state = "playing";
      driver.media.time = .2;
      driver.advance(900);
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    });
    await page.locator("#pause-button").click();
    await page.locator("#ready-frames").click();
    await expect(page.getByRole("dialog", { name: "Интервалы кадров" })).toBeVisible();
    const data = page.locator("#frame-report-data");
    await expect(page.locator("#stream-wait")).toBeHidden();
    await expect(data).toHaveValue(/Буферизация · n=1 · 700 мс/);
    await expect(data).toHaveValue(/Первая треть · n=18\nСреднее 10 мс · P95 10 мс · P99 10 мс\nМакс. 10 мс · >12,5 мс 0%/);
    await page.getByRole("button", { name: "Скопировать отчёт" }).click();
    expect(await data.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd))).toBe(await data.inputValue());
    await expect(page.locator("#frame-copy-status")).toContainText("вручную");
    expect(await page.evaluate(() => window.pulsewakeBack())).toBe(true);
    await expect(page.locator("#ready-frames")).toBeFocused();
    await page.locator("#pause-settings").click();
    await page.locator('[data-pref="frameStats"]').uncheck();
    await page.locator("#settings-dialog .icon-button").click();
    await expect(page.locator("#ready-frames")).toBeHidden();
    expect(await page.evaluate(() => window.attempt.lastSample)).toBeNull();
  });
});
