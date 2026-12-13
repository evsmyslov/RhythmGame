import { expect, test } from "@playwright/test";
import { encodeWave } from "../fixtures/click-track.js";
import { renderRhythmScore, rhythmScores } from "../fixtures/rhythm-corpus.js";

test.use({ hasTouch: true, viewport: { width: 640, height: 320 } });

async function uploadedChart(page, id) {
  const { samples } = renderRhythmScore(rhythmScores.find(score => score.id === id));
  await page.goto("./");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({
    name: id + ".wav", mimeType: "audio/wav", buffer: encodeWave(samples)
  });
  await page.locator('label.difficulty-option:has(input[value="1"])').click();
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-title")).toHaveText(id + ".wav");
}

async function saved(page, legacy = false) {
  return page.evaluate(legacy => new Promise((resolve, reject) => {
    const open = indexedDB.open("pulsewake-played");
    // Never create an empty schema ahead of the game's first library write.
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["entries", "audio"], legacy ? "readwrite" : "readonly");
      const entries = tx.objectStore("entries");
      const rows = entries.getAll();
      const audio = tx.objectStore("audio").getAllKeys();
      rows.onsuccess = () => {
        if (!legacy) return;
        const entry = rows.result[0];
        delete entry.chartVersion;
        entries.put(entry);
      };
      tx.oncomplete = () => { db.close(); resolve({ rows: rows.result, audio: audio.result }); };
      tx.onabort = () => reject(tx.error);
    };
  }), legacy);
}

test("PW-021 sparse song keeps the new chart offline and old library entries open with their own best", async ({ page, context }) => {
  await uploadedChart(page, "straight-76");
  const toggle = page.locator("#chart-variant");
  const count = page.locator("#ready-description");
  await expect(count).toHaveText("Notes 16");
  await expect(page.locator("#ready-source")).toContainText("≈76 BPM");
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await toggle.click();
  await expect(count).toHaveText("Notes 1");
  await toggle.click();
  await page.locator("#start-button").click();
  await page.waitForFunction(() => Number(document.getElementById("game-progress").getAttribute("aria-valuenow")) > 0);
  await expect.poll(async () => (await saved(page)).rows.length).toBe(1);
  const { rows: [entry], audio } = await saved(page);
  expect(entry.chartVersion).toBe(3);
  expect(audio).toEqual([entry.key]);
  await page.evaluate(key => {
    const id = key.slice("audio:".length);
    localStorage.setItem("ritm-best-v1:" + id + "-v2:1", '{"score":345}');
    localStorage.setItem("ritm-best-v1:" + id + "-pulse-v3:1", '{"score":678}');
  }, entry.key);
  await context.setOffline(true);
  const reopen = async () => {
    await page.reload();
    await page.locator("#recent-play").click();
  };
  await reopen();
  await expect(count).toHaveText("Notes 16");
  await expect(page.locator("#ready-record")).toContainText("678");
  await saved(page, true);
  await reopen();
  await expect(count).toHaveText("Notes 1");
  await expect(page.locator("#ready-record")).toContainText("345");
  await toggle.click();
  await expect(page.locator("#ready-record")).toContainText("678");
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("2");
  await page.locator("#retry-level").click();
  await expect(page.locator("#ready-level")).toContainText("★★");
  await expect(page.locator("#ready-record")).toBeHidden();
  await expect(count).toHaveText("Notes 16");
  expect((await saved(page)).rows[0].chartVersion).toBeUndefined();
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-021 a track with rests has no invented fixed tempo or clipped actions", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsewake-language", "ru"));
  await uploadedChart(page, "rests-102");
  await expect(page.locator("#ready-description")).toHaveText("Ноты 13");
  await expect(page.locator("#ready-source")).not.toContainText("BPM");
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[568, 320], [812, 375]]) {
    await page.setViewportSize({ width, height });
    for (const id of ["start-button", "chart-variant"]) {
      await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
    }
    const switcher = page.locator("#chart-variant");
    expect(await switcher.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await page.locator("#stage-overlay").evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
  }
  await page.locator("#chart-variant").click();
  await expect(page.locator("#ready-description")).toHaveText("Ноты 1");
  await expect(page.locator("#chart-variant")).toHaveText("По ударам");
  expect(await page.pageErrors()).toEqual([]);
});
