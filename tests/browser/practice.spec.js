import { test, expect } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test.use({ hasTouch: true, viewport: { width: 812, height: 375 } });

test("four gestures on the real field, then the original Glass Ferry with its best", async ({ page }, info) => {
  const best = "ritm-best-v1:glass-ferry-v2:1";
  await page.addInitScript(key => localStorage.setItem(key, '{"score":7654}'), best);
  await openAttempt(page, { practice: true });
  const hint = page.locator("#practice-hint");
  await expect(hint).toContainText("Tap when");
  await expect(page.locator("#practice-finger")).toHaveAttribute("cx", "10");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(4 * beat); driver.tap(0);
    driver.advance(6 * beat); driver.tap(1);
    driver.advance(7.1 * beat);
  });
  await expect(hint).toContainText("Hold lane three");
  await expect(page.locator("#practice-finger")).toHaveAttribute("cx", "50");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(9 * beat); driver.send(driver.pointer("pointerdown", 2));
    driver.advance(11.1 * beat); driver.send(driver.pointer("pointerup", 2));
    driver.advance(14 * beat); driver.send(driver.pointer("pointerdown", 1, 17));
    driver.advance(15.3 * beat);
  });
  await expect(hint).toContainText("from lane 2 to 3 without lifting");
  await expect(hint).toBeInViewport({ ratio: 1 });
  const finger = Number(await page.locator("#practice-finger").getAttribute("cx"));
  expect(finger).toBeGreaterThan(40);
  expect(finger).toBeLessThan(50);
  await page.screenshot({ path: info.outputPath("practice-slide-en.jpg"), type: "jpeg", quality: 92 });
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.send(driver.pointer("pointermove", 2, 17));
    driver.advance(16.1 * beat); driver.send(driver.pointer("pointerup", 2, 17));
    driver.advance(18 * beat);
  });
  await expect(hint).toContainText("two outer lanes");
  await expect(hint.locator(".second-finger")).toBeVisible();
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
  await expect(page.locator("#practice-review .complete strong")).toHaveText(["Tap", "Hold", "Slide", "Chord"]);
  await expect(page.locator("#result-art")).toHaveAttribute("src", /glass-ferry.webp$/);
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
    const hints = page.getByRole("checkbox", { name: "Подсказки жестов" });
    await expect(hints).toBeChecked();
    await hints.uncheck();
    await page.locator("#start-button").click();
    await page.waitForFunction(() => window.attempt.phase === "playing");
    await expect(page.locator("#practice-hint")).toBeHidden();
    await page.locator("#pause-button").click();
    await expect(hints).not.toBeChecked();
    await expect(page.locator("#practice-button")).toHaveText("К треку Glass Ferry");
    await page.locator("#practice-button").click();
    await expect(page.locator("#ready-detail")).toContainText("34");
    await expect(page.locator("#practice-button")).toHaveText("Пройти тренировку");
    await expect(page.locator("#practice-options")).toBeHidden();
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

test("practice hints stay off across an offline reload and can be restored from pause", async ({ page, context }) => {
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  const hints = page.getByRole("checkbox", { name: "Gesture hints" });
  for (const enabled of [true, false]) {
    await page.locator("#help-button").click();
    await page.locator("#help-practice").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
    await expect(page.locator("#practice-hint")).toBeVisible({ visible: enabled });
    await page.locator("#pause-button").click();
    await expect(hints).toBeChecked({ checked: enabled });
    await hints.setChecked(!enabled);
    if (enabled) await page.reload();
  }
  await page.locator("#restart-button").click();
  await expect(page.locator("#practice-hint")).toBeVisible({ timeout: 10000 });
});

test("small lesson, larger text and reduced motion keep missed gestures separate", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAttempt(page, { practice: true });
  await page.addStyleTag({ content: "html { font-size: 125% }" });
  const hint = page.locator("#practice-hint");
  await page.evaluate(() => {
    const beat = 60000 / 76;
    driver.advance(4 * beat); driver.tap(0);
    driver.advance(6 * beat); driver.tap(1);
    driver.advance(9 * beat); driver.send(driver.pointer("pointerdown", 2));
    driver.advance(11.1 * beat); driver.send(driver.pointer("pointerup", 2));
    driver.advance(14 * beat); driver.tap(1);
    driver.advance(15.3 * beat);
  });
  await expect(hint).toContainText("Slide");
  await expect(page.locator("#practice-finger")).toHaveAttribute("cx", "30");
  expect(await hint.evaluate(el => {
    const field = window.attempt.field;
    const edge = (field.width - field.spanAt(el.offsetTop + el.offsetHeight)) / 2;
    return el.scrollWidth <= el.clientWidth && el.offsetLeft + el.offsetWidth < edge;
  })).toBe(true);
  await page.evaluate(() => {
    driver.advance(20 * 60000 / 76); driver.tap(0);
    driver.advance(18000);
  });
  await expect(page.locator("#practice-review .complete strong")).toHaveText(["Tap", "Hold"]);
  await expect(page.locator("#practice-review li:not(.complete) strong")).toHaveText(["Slide", "Chord"]);
  await expect(page.locator("#practice-calibrate")).toBeInViewport({ ratio: 1 });
});

async function expectCalibrationControlsInView(page) {
  for (const id of ["timing-profile", "timing-start", "timing-value", "timing-save"]) {
    await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
  }
}

test.describe("calibration after practice", () => {
  test.use({ locale: "ru-RU", viewport: { width: 812, height: 375 } });

  test("save the speaker offset offline and apply it on the original song", async ({ page, context }, info) => {
    await openAttempt(page, { practice: true });
    await context.setOffline(true);
    await page.evaluate(() => driver.advance(18000));
    const launch = page.locator("#practice-calibrate");
    await expect(launch).toBeInViewport({ ratio: 1 });
    await launch.click();
    await expect(page.locator("#settings-dialog")).toBeHidden();
    await expect(page.locator("#timing-save")).toHaveText("Сохранить и продолжить");
    await expectCalibrationControlsInView(page);
    await page.locator("#timing-profile").selectOption("speaker");
    await page.locator("#timing-value").fill("32");
    await page.evaluate(() => {
      const create = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function (...args) {
        window.metronomeContext = this;
        return create.apply(this, args);
      };
    });
    await page.locator("#timing-start").click();
    await page.waitForFunction(() => window.metronomeContext?.state === "running");
    expect(await page.evaluate(() => [window.attempt.source, document.getElementById("lobby-music").paused])).toEqual([null, true]);
    await page.screenshot({ path: info.outputPath("practice-calibration-ru.jpg"), type: "jpeg", quality: 92 });
    await page.locator("#timing-save").click();
    await expect(page.locator("#ready-detail")).toContainText("34");
    await expect(page.locator("#start-button")).toBeFocused();
    await page.waitForFunction(() => window.metronomeContext.state === "closed");
    expect(await page.evaluate(() => {
      const game = window.attempt;
      const prefs = JSON.parse(localStorage.getItem("pulsewake-timing-profiles-v1"));
      return [game.phase, game.track.songId, game.timingOffset, game.source, prefs.active, prefs.offsets.speaker];
    })).toEqual(["ready", "glass-ferry-v2", .032, null, "speaker", 32]);
    // The lesson's virtual transport ended at 18 s. Start the full map at its own origin.
    await page.evaluate(() => { window.attempt.playedTime = () => 0; });
    await page.locator("#start-button").click();
    await page.evaluate(() => { window.attempt.playedTime = () => 60 / 76 * 4 + .032; });
    await page.keyboard.press("d");
    await page.locator("#pause-button").click();
    await page.locator("#ready-frames-input").click();
    const [header, event] = (await page.locator("#input-timing-data").inputValue()).split("\n").map(row => row.split(","));
    expect(Number(event[header.indexOf("offsetSec")])).toBe(.032);
  });

  test("back drops the edit, restores the lesson result and allows retry", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 320 });
    await page.addInitScript(() => localStorage.setItem("ritm-timing-offset", "-19"));
    await openAttempt(page, { practice: true });
    await page.evaluate(() => driver.advance(18000));
    const launch = page.locator("#practice-calibrate");
    await launch.click();
    await expectCalibrationControlsInView(page);
    await expect(page.locator("#timing-value")).toHaveValue("-19");
    await page.locator("#timing-value").fill("110");
    await page.locator("#timing-start").click();
    expect(await page.evaluate(() => window.pulsewakeBack())).toBe(true);
    await expect(launch).toBeFocused();
    await expect(page.locator("#result-title")).toHaveText("Тренировка завершена");
    await launch.click();
    await expect(page.locator("#timing-tap")).toBeDisabled();
    await expect(page.locator("#timing-value")).toHaveValue("-19");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { window.attempt.playedTime = () => 0; });
    await page.locator("#replay-button").click();
    await expect(page.locator("#practice-hint")).toBeVisible();
    expect(await page.evaluate(() => [window.attempt.timingOffset, localStorage.getItem("pulsewake-timing-profiles-v1")])).toEqual([-.019, null]);
  });
});
