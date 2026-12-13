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

test("PW-052 a full nickname cache still lets an existing player publish their saved best", async ({ page }) => {
  const posts = [];
  await page.route(/^https:/, route => {
    const request = route.request();
    if (request.method() === "POST") {
      posts.push({ entry: request.postDataJSON(), reused: request.headers().authorization === "Bearer " + "a".repeat(64) });
    }
    return route.fulfill({ json: { scores: posts.map(post => post.entry) } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":42550}');
    localStorage.setItem("pulsewake-ranking-key", "a".repeat(64));
    localStorage.setItem("pulsewake-player-name", "Before");
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "pulsewake-player-name") throw new DOMException("Test quota", "QuotaExceededError");
      return save.call(this, key, value);
    };
  });
  await page.goto("./");
  await page.locator('#title-pane [data-tab="scores"]').click();
  await expect(page.locator("#player-name")).toHaveValue("Before");
  await page.locator("#player-name").fill("Ferry");
  await page.locator("#send-score").click();
  await expect(page.locator("#board-rows li span")).toHaveText(["Ferry"]);
  expect(posts).toEqual([{ entry: { name: "Ferry", score: 42550 }, reused: true }]);
  await expect(page.locator("#board-detail")).toHaveText(/Рекорд опубликован · 42\D?550/);
  expect(await page.evaluate(() => localStorage.getItem("pulsewake-player-name"))).toBe("Before");
  await expect(page.locator("#board-retry")).toBeHidden();
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-052 a new player must be able to save their key before sending a score", async ({ page }) => {
  const methods = [];
  await page.route(/^https:/, route => {
    methods.push(route.request().method());
    return route.fulfill({ json: { scores: [{ name: "Other", score: 44000 }] } });
  });
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":42550}');
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "pulsewake-ranking-key" && window.writeFailure) {
        throw new DOMException("Test storage", window.writeFailure);
      }
      return save.call(this, key, value);
    };
  });
  await page.locator('#title-pane [data-tab="scores"]').click();
  await expect(page.locator("#board-rows li span")).toHaveText(["Other"]);
  await page.locator("#player-name").fill("Ferry");
  for (const [failure, message] of [["QuotaExceededError", "Хранилище заполнено"], ["SecurityError", "Хранилище недоступно"]]) {
    await page.evaluate(error => { window.writeFailure = error; }, failure);
    await page.locator("#send-score").click();
    await expect(page.locator("#board-detail")).toContainText(message);
    for (const [width, height] of [[812, 375], [640, 320], [600, 320]]) {
      await page.setViewportSize({ width, height });
      for (const id of ["menu-back", "player-name", "send-score", "board-detail"]) {
        await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
      }
    }
    await expect(page.locator("#board-best")).toHaveText(/42\D?550/);
    await expect(page.locator("#board-rows li span")).toHaveText(["Other"]);
    await expect(page.locator("#board-retry")).toBeHidden();
    await expect(page.locator("#send-score")).toBeEnabled();
    expect(methods).toEqual(["GET"]);
  }
  await page.evaluate(() => { window.writeFailure = null; });
  await page.locator("#send-score").click();
  await expect(page.locator("#board-detail")).toHaveText(/Рекорд опубликован · 42\D?550/);
  expect(methods).toEqual(["GET", "POST"]);
  expect(await page.evaluate(() => /^[0-9a-f]{64}$/.test(localStorage.getItem("pulsewake-ranking-key")))).toBe(true);
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-052 a stale publish form cannot create a player or submit a missing best", async ({ page }) => {
  const methods = [];
  await page.route(/^https:/, route => {
    methods.push(route.request().method());
    return route.fulfill({ json: { scores: [] } });
  });
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":42550}'));
  await page.locator('#title-pane [data-tab="scores"]').click();
  await expect(page.locator("#board-best")).toHaveText(/42\D?550/);
  await page.locator("#player-name").fill("!?");
  await page.locator("#send-score").click();
  await expect(page.locator("#board-detail")).toContainText("Введи ник");
  expect(methods).toEqual(["GET"]);
  await page.locator("#player-name").fill("Ferry");
  await page.evaluate(() => localStorage.removeItem("ritm-best-v1:glass-ferry-v2:1"));
  await page.locator("#send-score").click();
  await expect(page.locator("#board-play")).toBeVisible();
  await expect(page.locator("#submit-score")).toBeHidden();
  await expect(page.locator("#board-retry")).toBeHidden();
  await expect.poll(() => methods).toEqual(["GET", "GET"]);
  expect(await page.evaluate(() => localStorage.getItem("pulsewake-ranking-key"))).toBeNull();
});
