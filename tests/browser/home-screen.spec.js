import { test, expect } from "@playwright/test";

const phone = {
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1",
  locale: "ru-RU", hasTouch: true, isMobile: true, viewport: { width: 740, height: 310 }
};

// Chromium supplies zero insets on desktop. Substitute just the CSS environment
// values, then check real controls and hit targets rather than a screenshot.
async function checkBounds(page, selector, { left, right, top, bottom }) {
  const dialog = page.locator(selector);
  await expect(dialog).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const { width, height } = page.viewportSize();
  const rect = await dialog.boundingBox();
  expect(rect.x).toBeGreaterThanOrEqual(left);
  expect(rect.y).toBeGreaterThanOrEqual(top);
  expect(rect.x + rect.width).toBeLessThanOrEqual(width - right);
  expect(rect.y + rect.height).toBeLessThanOrEqual(height - bottom);
  expect(await dialog.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
}

test.describe("iPhone home screen", () => {
  test.use(phone);

  test("Safari steps, settings and help fit around a cutout, rotate and switch language", async ({ page }) => {
    await page.route("**/*.css*", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/env\(safe-area-inset-(\w+)[^)]*\)/g, "var(--test-$1,0px)");
      await route.fulfill({ response, body });
    });
    await page.goto("./");
    for (const [width, height, left, right, top, bottom] of [
      [740, 310, 59, 59, 0, 21], [375, 812, 0, 0, 44, 34], [852, 393, 59, 0, 0, 21]
    ]) {
      const safe = { left, right, top, bottom };
      await page.setViewportSize({ width, height });
      await page.evaluate(sides => {
        for (const [key, value] of Object.entries(sides)) document.documentElement.style.setProperty("--test-" + key, value + "px");
      }, safe);
      await page.locator("#settings-button").click();
      await checkBounds(page, "#settings-dialog", safe);
      for (const text of ["Поделиться", "Share"]) {
        await page.locator("#install-button").click();
        await checkBounds(page, "#install-dialog", safe);
        await expect(page.locator("#safari-steps li")).toHaveCount(3);
        await expect(page.locator("#safari-steps")).toContainText(text);
        await expect(page.locator("#install-android")).toBeHidden();
        await page.locator("#install-dialog .primary-button").click();
        await expect(page.locator("#settings-dialog")).toBeVisible();
        await page.locator("#language-button").click();
      }
      await page.locator("#settings-dialog .icon-button").click();
      await page.locator("#help-button").click();
      await checkBounds(page, "#help-dialog", safe);
      await page.locator("#help-dialog .icon-button").click();
    }
    expect(await page.pageErrors()).toEqual([]);
  });

  test("standalone checks the active cache even offline and detects eviction", async ({ page, context }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    await page.goto("./");
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await page.reload();
    await page.locator("#settings-button").click();
    await expect(page.locator("#install-button")).toBeHidden();
    const status = page.locator("#offline-status");
    await expect(status).toHaveText("Встроенные треки офлайн");
    await page.locator("#language-button").click();
    await expect(status).toHaveText("Built-in tracks offline");
    await page.locator("#settings-dialog .icon-button").click();
    await page.locator('#title-pane [data-tab="maps"]').click();
    await page.locator("#play-map").click();
    await expect(page.locator("#ready-title")).toHaveText("Glass Ferry");
    await page.locator("#back-button").click();
    expect(await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find(name => name.startsWith("ritm-")));
      return cache.delete("./assets/tracks/glass-ferry.mp3");
    })).toBe(true);
    await page.locator("#settings-button").click();
    await expect(status).toHaveText("Offline not ready");
    expect(await page.pageErrors()).toEqual([]);
  });
});

test("Chrome keeps the browser prompt and falls back to its own menu when dismissed", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { value: "Android" }));
  await page.goto("./");
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = async () => { document.body.dataset.prompted = "yes"; };
    event.userChoice = Promise.resolve({ outcome: "dismissed" });
    window.dispatchEvent(event);
  });
  await page.locator("#settings-button").click();
  await page.locator("#install-button").click();
  await expect(page.locator("body")).toHaveAttribute("data-prompted", "yes");
  await expect(page.locator("#install-dialog")).toBeHidden();
  await page.locator("#install-button").click();
  await expect(page.locator("#install-android")).toBeVisible();
  await expect(page.locator("#install-iphone")).toBeHidden();
  await expect(page.locator("#safari-steps")).toBeHidden();
  await page.locator("#install-dialog .primary-button").click();
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(page.locator("#install-button")).toBeHidden();
  await expect(page.locator("#offline-status")).toBeHidden();
});
