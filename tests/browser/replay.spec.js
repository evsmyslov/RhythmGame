import { test, expect } from "@playwright/test";

test("a deterministic keyboard replay gives the beta score and best", async ({ page }) => {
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
  const summary = await Promise.all(["result-score", "result-accuracy", "result-combo"].map(id => page.locator("#" + id).textContent()));
  expect(summary).toEqual(["42,550", "96%", "85"]);
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")));
  expect(best).toEqual({ score: 42550 });
});
