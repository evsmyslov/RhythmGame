import { test, expect } from "@playwright/test";

async function finishGlassFerry(page) {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.evaluate(async () => {
    // Keep the real handlers, judgement, renderer and record writer. Only drive the local media clock.
    const moduleUrl = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(moduleUrl);
    RhythmGame.prototype.playedTime = () => window.replayTime;
    window.replayTime = 0;
  });
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
  await page.evaluate(async () => {
    const { catalog } = await import("./catalog.js");
    const track = catalog[0];
    const key = (type, lane) => document.dispatchEvent(new KeyboardEvent(type, { code: ["KeyD", "KeyF", "KeyJ", "KeyK"][lane], bubbles: true }));
    // Leave the first tap unplayed. Hit the second 120 ms late, then play through every slide.
    for (const [i, note] of track.notes.entries()) {
      if (!i) continue;
      window.replayTime = note.time + (i === 1 ? .12 : 0);
      let held = note.lane;
      key("keydown", held);
      for (const checkpoint of note.path?.slice(1) || []) {
        window.replayTime = checkpoint.time;
        key("keydown", checkpoint.lane);
        if (held !== checkpoint.lane) key("keyup", held);
        held = checkpoint.lane;
      }
      key("keyup", held);
    }
    window.replayTime = track.duration + 1;
  });
  await expect(page.locator("#result-back")).toBeVisible();
}

test("a deterministic keyboard replay gives the beta score and best", async ({ page }) => {
  await finishGlassFerry(page);
  const summary = await Promise.all(["result-score", "result-accuracy", "result-combo"].map(id => page.locator("#" + id).textContent()));
  expect(summary).toEqual(["42,550", "96%", "85"]);
  await expect(page.locator("#result-hit-timing dd")).toHaveText(["0", "32", "1"]);
  await expect(page.locator("#result-track")).toHaveText("Glass Ferry");
  await expect(page.locator("#result-level")).toContainText("Easy");
  await expect(page.locator("#result-art")).toBeVisible();
  await expect(page.locator("#result-diagnostics")).toBeHidden();
  await expect(page.locator("#result-record")).toContainText("New personal best");
  for (const [width, height] of [[812, 375], [640, 320], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const overlay = page.locator("#stage-overlay");
    await expect(overlay).toBeInViewport();
    for (const id of ["result-title", "result-score", "result-record", "replay-button", "result-back"]) {
      await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
    }
    expect(await overlay.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")));
  expect(best).toEqual({ score: 42550 });
});

test.describe("Russian touch layout", () => {
  test.use({ locale: "ru-RU", hasTouch: true, viewport: { width: 812, height: 375 } });

  test("results keep replay and diagnostics reachable on the landscape screen", async ({ page }, info) => {
    await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
    await finishGlassFerry(page);
    await expect(page.locator("#result-record")).toContainText("Новый личный рекорд");
    await expect(page.locator("#result-level")).toContainText("Легко");
    await expect(page.locator("#result-hit-timing dt")).toHaveText(["Рано", "0 мс", "Поздно"]);
    await expect(page.locator("#result-hit-timing")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#result-diagnostics summary")).toHaveText("Диагностика");
    await expect(page.locator("#result-frames-input")).toBeHidden();
    await expect(page.locator("#replay-button")).toBeFocused();
    await expect(page.locator("#replay-button")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#result-back")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("glass-ferry-results-ru.jpg"), type: "jpeg", quality: 93 });
    await page.locator("#result-diagnostics summary").click();
    await page.locator("#result-frames-input").click();
    await expect(page.locator("#input-timing-data")).toHaveValue(/^kind,lane,eventMs,/);
    await page.keyboard.press("Escape");
    await page.locator("#replay-button").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(page.locator(".scorebar")).toBeVisible();
  });
});
