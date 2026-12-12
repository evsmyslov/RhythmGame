import { test, expect } from "@playwright/test";

test.use({ locale: "ru-RU", hasTouch: true, viewport: { width: 812, height: 375 } });

test("title help launches the same unranked practice offline and respects reduced motion", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator("#help-button").click();
  await expect(page.locator(".gesture-guide strong")).toHaveCount(4);
  expect(await page.locator(".gesture-guide").evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(page.locator("#help-practice")).toBeInViewport({ ratio: 1 });
  await page.locator("#help-practice").click();
  await expect(page.locator("#practice-hint")).toBeVisible({ timeout: 10000 });
  await page.locator("#pause-button").click();
  await page.locator("#practice-button").click();
  await expect(page.locator("#ready-title")).toHaveText("Glass Ferry");
  await expect(page.locator("#ready-record")).toBeHidden();
  await page.locator("#back-button").click();
  await expect(page.locator("#recent-track")).toBeHidden();
  await expect(page.locator("#help-button")).toBeFocused();
  expect(await page.pageErrors()).toEqual([]);
});

test("failed leaderboard requests keep the local best and retry only reads scores", async ({ page }) => {
  const methods = [];
  await page.route("https://pulsewake-scores.royalhero8192.chatgpt.site/**", route => {
    methods.push(route.request().method());
    if (methods.length === 1) return route.abort();
    return route.fulfill({ json: { scores: [{ name: "Ferry", score: 42550 }] } });
  });
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":42550}'));
  await page.locator('#title-pane [data-tab="scores"]').click();
  await expect(page.locator("#board-retry")).toBeVisible();
  await expect(page.locator("#board-best")).toHaveText(/42\D?550/);
  await page.locator("#board-retry").click();
  await expect(page.locator("#board-rows li")).toHaveCount(1);
  await expect(page.locator("#board-retry")).toBeHidden();
  await page.locator("#score-map").selectOption("night-market");
  await expect(page.locator("#submit-score")).toBeHidden();
  await expect(page.locator("#board-cover")).toHaveAttribute("src", "./assets/covers/night-market.webp");
  await expect(page.locator("#board-rows li")).toHaveCount(1);
  await page.locator("#board-play").click();
  await expect(page.locator("#map-title")).toHaveText("Night Market");
  expect(methods).toEqual(["GET", "GET", "GET"]);
  expect(await page.pageErrors()).toEqual([]);
});
