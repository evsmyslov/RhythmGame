import { test, expect } from "@playwright/test";

test.use({ locale: "ru-RU", viewport: { width: 812, height: 375 }, hasTouch: true });

test("find an old map, replay it from the title and remove it without losing the best", async ({ page }, info) => {
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":1234}');
    localStorage.setItem("ritm-best-v1:copper-wire-v2:2", '{"score":5678}');
  });
  const library = page.locator('#title-pane [data-tab="history"]');
  const rows = page.locator("#played-list li:visible");
  const query = page.locator("#played-query");
  await library.click();
  await expect(rows).toHaveCount(2);
  await query.fill("gLaSs");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Glass Ferry");
  await query.fill("unknown");
  await expect(rows).toHaveCount(0);
  await expect(page.locator("#played-no-match")).toBeVisible();
  await page.locator("#menu-back").click();
  await expect(page.locator("#recent-track")).toBeHidden();

  await library.click();
  await expect(query).toHaveValue("");
  await query.fill("copper");
  await rows.locator(".history-play").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", "0", { timeout: 10000 });
  await page.locator("#back-button").click();
  await page.locator("#confirm-exit").click();
  await page.locator("#menu-back").click();
  await expect(page.locator("#recent-title")).toHaveText("Copper Wire");
  await expect(page.locator("#recent-detail")).toContainText("★★");
  await expect(page.locator("#recent-cover")).toHaveAttribute("src", "./assets/covers/copper-wire.webp");
  await expect.poll(() => page.locator("#recent-cover").evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator("#recent-play")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("recent-track-ru.jpg"), type: "jpeg", quality: 90 });
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.locator("#recent-play")).toBeInViewport({ ratio: 1 });
  await page.locator("#recent-play").click();
  await expect(page.locator("#ready-detail")).toContainText("★★");
  await page.locator("#back-button").click();

  await library.click();
  page.once("dialog", dialog => dialog.accept());
  await rows.filter({ hasText: "Copper Wire" }).locator(".history-remove").click();
  await expect(rows).toHaveCount(1);
  await expect(query).toBeHidden();
  await page.locator("#menu-back").click();
  await expect(page.locator("#recent-track")).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:copper-wire-v2:2")))).toEqual({ score: 5678 });
  expect(await page.pageErrors()).toEqual([]);
});

test("source and text filters intersect without changing the chosen level", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":100}');
    localStorage.setItem("ritm-best-v1:v2|https://example.org/ferry.mp3|120|0|1:2", '{"score":200}');
  });
  await page.locator('#title-pane [data-tab="history"]').click();
  const rows = page.locator("#played-list li:visible");
  await expect(rows).toHaveCount(2);
  const source = page.locator("#played-source");
  const search = page.locator("#played-query");
  await source.selectOption("built-in");
  await expect(rows).toHaveCount(1);
  await rows.locator("select").selectOption("4");
  await search.fill("glass");
  await source.selectOption("link");
  await expect(page.locator("#played-no-match")).toBeVisible();
  await search.fill("FERRY");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("ferry.mp3");
  await source.selectOption("");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Glass Ferry" }).locator("select")).toHaveValue("4");
  await page.locator("#menu-back").click();
  await page.locator('#title-pane [data-tab="history"]').click();
  await expect(source).toHaveValue("");
  await expect(search).toHaveValue("");
});
