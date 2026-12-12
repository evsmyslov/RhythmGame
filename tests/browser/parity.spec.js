import { test, expect } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

test.beforeEach(async ({ page }) => {
  await page.goto("./");
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test("a legacy best survives reload and opens its authored map offline", async ({ page, context }) => {
  await page.evaluate(() => {
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":4567}');
    localStorage.setItem("pulsewake-settings", '{"music":37,"effects":"low"}');
    localStorage.setItem("pulsewake-language", "en");
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator("#settings-button").click();
  await expect(page.locator("#music-level")).toHaveValue("37");
  await expect(page.locator("#effects-mode")).toHaveValue("low");
  await page.locator("#language-button").click();
  await page.locator("#settings-dialog button.icon-button").click();
  await page.locator('#title-pane [data-tab="maps"]').click();
  await expect(page.locator("#map-list button")).toHaveCount(5);
  await page.locator("#play-map").click();
  await expect(page.locator("#ready-record")).toContainText(/4\D?567/);
  await expect(page.locator("#start-button")).toContainText("Начать игру");
});

test("an imported WAV completes, reopens from IndexedDB offline and exports as MP3", async ({ page, context }) => {
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "test-pulses.wav", mimeType: "audio/wav", buffer: waveFile(3) });
  const downloaded = page.waitForEvent("download");
  await page.locator("#download-mp3").click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("test-pulses.mp3");
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const encoded = Buffer.concat(chunks);
  expect(encoded.length).toBeGreaterThan(1000);
  const seconds = await page.evaluate(async bytes => {
    const decoder = new OfflineAudioContext(1, 1, 32000);
    return (await decoder.decodeAudioData(Uint8Array.from(bytes).buffer)).duration;
  }, Array.from(encoded));
  expect(seconds).toBeCloseTo(3, 0);
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-screen")).toBeVisible();
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("2");
  await page.locator("#retry-level").click();
  await expect(page.locator("#ready-level")).toContainText("★★ · Normal");
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#results-screen")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#result-back")).toBeVisible();
  await page.locator("#result-back").click();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  const entry = page.locator("#played-list li").filter({ hasText: "test-pulses.wav" });
  await expect(entry.locator("select")).toHaveValue("2");
  await entry.locator("select").selectOption("5");
  await entry.locator(".history-play").click();
  await expect(page.locator("#ready-detail")).toContainText("★★★★★");
  await page.locator("#start-button").click();
  await expect(page.locator("#result-back")).toBeVisible({ timeout: 15000 });
  await page.locator("#result-back").click();
  await page.reload();
  await expect(page.locator("#recent-title")).toHaveText("test-pulses.wav");
  await expect(page.locator("#recent-detail")).toContainText("★★★★★");
  await expect(page.locator("#recent-cover")).toBeHidden();
  await page.locator("#recent-play").click();
  await expect(page.locator("#ready-detail")).toContainText("★★★★★");
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
});

test("playback starts after count-in, pauses, resumes and restarts at full health", async ({ page }) => {
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await expect(page.locator("#health-meter")).toHaveAttribute("aria-valuenow", "100");
  await expect(page.locator("#game-progress")).toHaveAttribute("aria-valuenow", "0");
  await expect(page.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", "0", { timeout: 10000 });
  await page.locator("#pause-button").click();
  await expect(page.locator("#pause-actions")).toBeVisible();
  await expect(page.locator("#ready-level")).toBeHidden();
  await expect(page.locator("#ready-gestures")).toBeHidden();
  const position = await page.locator("#game-progress").getAttribute("aria-valuenow");
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("2");
  await expect(page.locator("#game-progress")).toHaveAttribute("aria-valuenow", position);
  await expect(page.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", position);
  await page.locator("#pause-button").click();
  await page.locator("#restart-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await expect(page.locator("#game-progress")).toHaveAttribute("aria-valuenow", "0");
  await expect(page.locator("#health-meter")).toHaveAttribute("aria-valuenow", "100");
});

test("missing the hardest authored chart ends in defeat without a best", async ({ page }) => {
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#map-list button").last().click();
  await page.locator("#play-map").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#defeat-actions")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#health-meter")).toHaveAttribute("aria-valuenow", "0");
  expect(await page.evaluate(() => localStorage.getItem("ritm-best-v1:ion-storm-v2:5"))).toBeNull();
});
