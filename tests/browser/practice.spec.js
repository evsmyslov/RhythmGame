import { test, expect } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test.use({ hasTouch: true, viewport: { width: 812, height: 375 } });

test("four gestures on the real field, then the original Glass Ferry with its best", async ({ page }, info) => {
  const best = "ritm-best-v1:glass-ferry-v2:1";
  await page.addInitScript(key => localStorage.setItem(key, '{"score":7654}'), best);
  await openAttempt(page, { practice: true });
  const hint = page.locator("#practice-hint");
  await expect(hint).toContainText("Tap when");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(4 * beat); driver.tap(0);
    driver.advance(6 * beat); driver.tap(1);
    driver.advance(7.1 * beat);
  });
  await expect(hint).toContainText("Hold lane three");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(9 * beat); driver.send(driver.pointer("pointerdown", 2));
    driver.advance(11.1 * beat); driver.send(driver.pointer("pointerup", 2));
    driver.advance(14 * beat); driver.send(driver.pointer("pointerdown", 1, 17));
    driver.advance(15.3 * beat);
  });
  await expect(hint).toContainText("follow the arrow right");
  await expect(hint).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("practice-slide-en.jpg"), type: "jpeg", quality: 92 });
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.send(driver.pointer("pointermove", 2, 17));
    driver.advance(16.1 * beat); driver.send(driver.pointer("pointerup", 2, 17));
    driver.advance(18 * beat);
  });
  await expect(hint).toContainText("two outer lanes");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(20 * beat);
    driver.send(driver.pointer("pointerdown", 0)); driver.send(driver.pointer("pointerdown", 3));
    driver.send(driver.pointer("pointerup", 0)); driver.send(driver.pointer("pointerup", 3));
    driver.advance(23 * beat);
  });
  await expect(page.locator("#result-title")).toHaveText("Practice complete");
  expect(await page.evaluate(() => driver.state())).toMatchObject({ perfect: 6, misses: 0, phase: "finished" });
  await expect(hint).toBeHidden();
  await expect(page.locator("#result-level")).toHaveText("Unranked");
  await expect(page.locator("#result-record")).toBeHidden();
  await expect(page.locator("#result-board")).toBeHidden();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("ritm-best-v1:")))).toEqual([best]);
  await page.locator("#practice-track").click();
  await expect(page.locator("#ready-record")).toContainText("7,654");
  expect(await page.evaluate(() => window.attempt.notes.length)).toBe(34);
  await page.locator("#back-button").click();
  await expect(page.locator("#recent-track")).toBeHidden();
  await page.locator("#menu-back").click();
  await expect(page.locator("#title-pane")).toBeVisible();
  await expect(page.locator("#recent-track")).toBeHidden();
});

test.describe("Russian training on a small landscape screen", () => {
  test.use({ locale: "ru-RU", viewport: { width: 640, height: 320 }, reducedMotion: "reduce" });
  test("pause the lesson, return to the full song and start a ranked run", async ({ page }) => {
    await openAttempt(page, { practice: true });
    await expect(page.locator("#practice-hint")).toContainText("Нажми");
    await page.locator("#pause-button").click();
    await expect(page.locator("#practice-hint")).toBeHidden();
    await expect(page.locator("#practice-button")).toHaveText("К треку Glass Ferry");
    await page.locator("#practice-button").click();
    await expect(page.locator("#ready-detail")).toContainText("34");
    await expect(page.locator("#practice-button")).toHaveText("Пройти тренировку");
    await expect(page.locator("#practice-button")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#start-button")).toBeInViewport({ ratio: 1 });
    await page.locator("#start-button").click();
    expect(await page.evaluate(() => [window.attempt.phase, window.attempt.track.songId])).toEqual(["playing", "glass-ferry-v2"]);
    await expect(page.locator("#practice-hint")).toBeHidden();
  });
});

test("the training countdown can be cancelled offline and the map still starts", async ({ page, context }) => {
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.locator("#practice-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await page.locator("#pause-button").click();
  await expect(page.locator("#ready-title")).toHaveText("Gesture practice");
  await page.locator("#practice-button").click();
  await expect(page.locator("#ready-detail")).toContainText("34");
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#practice-hint")).toBeHidden();
});
