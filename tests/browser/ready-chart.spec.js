import { expect, test } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

test.use({ hasTouch: true, viewport: { width: 640, height: 320 } });

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

async function checkFit(page) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("#start-button")).toBeInViewport({ ratio: 1 });
  expect(await page.locator("#stage-overlay").evaluate(element =>
    [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight])).toEqual([0, 0]);
}

test("all five levels of Glass Ferry offline keep the original chart, ranking and best separate", async ({ page, context }, info) => {
  await page.goto("./");
  await page.evaluate(async () => {
    localStorage.setItem("pulsewake-language", "ru");
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":42550}');
    localStorage.setItem("ritm-best-v1:glass-ferry-remix-v2:5", '{"score":9012}');
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  const original = async () => {
    await expect(page.locator("#ready-title")).toHaveText("Glass Ferry");
    await expect(page.locator("#ready-source")).toHaveText("Авторская карта · 76 BPM · 0:52");
    await expect(page.locator("#ready-description")).toHaveText("Ноты 34");
    await expect(page.locator("#ready-gestures dd")).toHaveText(["2", "6", "0"]);
    await expect(page.locator("#result-board")).toHaveAttribute("data-map", "glass-ferry");
    await expect(page.locator("#ready-record")).toContainText(/42\D?550/);
    await expect(page.locator("#practice-button")).toBeInViewport({ ratio: 1 });
    await checkFit(page);
  };
  await original();
  await page.screenshot({ path: info.outputPath("ready-ru.jpg"), type: "jpeg", quality: 92 });
  for (const level of [2, 3, 4, 5, 1]) {
    await page.locator("#ready-level").click();
    await expect(page.locator("#level-ranking")).toContainText("рейтинг только на 1★");
    await expect(page.locator("#new-difficulty option")).toHaveCount(5);
    await page.locator("#new-difficulty").selectOption(String(level));
    await page.locator("#retry-level").click();
    await expect(page.locator("#defeat-level")).toBeHidden();
    await expect(page.locator("#countdown")).toBeHidden();
    await expect(page.locator("#start-button")).toBeFocused();
    await expect(page.locator("#ready-level")).toContainText("★".repeat(level) + " ·");
    if (level === 1) break;
    await expect(page.locator("#ready-source")).toContainText("Автокарта");
    await expect(page.locator("#ready-description")).not.toHaveText("Ноты 34");
    await expect(page.locator("#result-board")).toHaveAttribute("data-map", "");
    await expect(page.locator("#practice-button")).toBeHidden();
    if (level === 5) await expect(page.locator("#ready-record")).toContainText(/9\D?012/);
    else await expect(page.locator("#ready-record")).toBeHidden();
    await checkFit(page);
  }
  await original();
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await page.locator("#pause-button").click();
  await original();
});

test("a provider clip keeps its source, duration and long title when the level changes", async ({ page }) => {
  const title = "The Blue Hour ".repeat(9).trim();
  const headers = { "access-control-allow-origin": "*" };
  await page.route("https://itunes.apple.com/lookup**", route => route.fulfill({
    headers, json: { results: [{ trackId: 123, kind: "song", trackName: title, artistName: "Test", previewUrl: "https://audio.example/clip.wav" }] }
  }));
  await page.route("https://audio.example/clip.wav", route => route.fulfill({ headers, contentType: "audio/wav", body: waveFile(8) }));
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-url").fill("https://music.apple.com/us/song/123");
  await page.locator("#generate-button").click();
  await page.locator("#play-provider").click();
  await expect(page.locator("#ready-source")).toHaveText("Apple Music · Preview · 0:08");
  await page.locator("#ready-level").click();
  await expect(page.locator("#level-ranking")).toBeHidden();
  await page.locator("#new-difficulty").selectOption("4");
  await page.locator("#retry-level").click();
  await expect(page.locator("#ready-level")).toContainText("★★★★ · Expert");
  await expect(page.locator("#ready-title")).toHaveText("Test — " + title);
  await expect(page.locator("#ready-source")).toHaveText("Apple Music · Preview · 0:08");
  await checkFit(page);
});
