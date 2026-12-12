import { test, expect } from "@playwright/test";

const maps = '#title-pane [data-tab="maps"]';
const preview = "#map-preview";

async function observeMedia(page, menuEnabled) {
  await page.addInitScript(enabled => {
    localStorage.setItem("ritm-lobby-music", enabled ? "on" : "off");
    localStorage.setItem("pulsewake-settings", JSON.stringify({ music: 37, lobby: 19 }));
    const play = HTMLMediaElement.prototype.play;
    const pause = HTMLMediaElement.prototype.pause;
    window.clips = [];
    HTMLMediaElement.prototype.play = function () {
      if (this.src.includes("/assets/tracks/")) {
        window.clips.push(this);
        this.addEventListener("playing", () => { this.startedAt = this.currentTime; }, { once: true });
      }
      return play.call(this);
    };
    HTMLMediaElement.prototype.pause = function () {
      if (window.clips.includes(this) && !this.paused) this.stoppedAt = this.currentTime;
      return pause.call(this);
    };
  }, menuEnabled);
}

test("all five previews play cached MP3s offline at track volume", async ({ page, context }, info) => {
  await observeMedia(page, false);
  await page.addInitScript(() => localStorage.setItem("pulsewake-language", "ru"));
  await page.setViewportSize({ width: 812, height: 375 });
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.locator(maps).click();
  const sleeve = page.locator("#maps-pane .sleeve");
  const cards = page.locator("#map-list button");
  await expect(cards).toHaveCount(5);
  await expect(cards.last()).toBeInViewport({ ratio: 1 });
  const tracks = await page.evaluate(async () => {
    const { catalog } = await import("./catalog.js?v=22");
    return catalog.map(map => ({ url: new URL(map.url, location.href).href, start: map.notes[0].time }));
  });
  for (const [i, track] of tracks.entries()) {
    if (i) await page.locator("#next-map").click();
    const bytesMatch = await page.evaluate(async url => {
      const full = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const part = await fetch(url, { headers: { Range: "bytes=2000-2031" } });
      const bytes = new Uint8Array(await part.arrayBuffer());
      return part.status === 206 && part.headers.get("Content-Range") === "bytes 2000-2031/" + full.length
        && bytes.length === 32 && bytes.every((value, j) => value === full[2000 + j]);
    }, track.url);
    expect(bytesMatch).toBe(true);
    await expect(page.locator(preview)).toHaveAttribute("aria-pressed", "false");
    await page.locator(preview).click();
    await page.waitForFunction(start => {
      const clip = window.clips.at(-1);
      return clip?.startedAt >= start - .1 && clip.currentTime > start + .1;
    }, track.start);
    expect(await page.evaluate(() => {
      const clip = window.clips.at(-1);
      return [clip.currentSrc, clip.volume, document.querySelector("#lobby-music").paused];
    })).toEqual([track.url, .37, true]);
    await expect(sleeve).toHaveAttribute("data-playing", "");
    await expect(page.locator("#map-cover")).toHaveAttribute("src", await cards.nth(i).locator("img").getAttribute("src"));
    if (i === 2) {
      await expect(page.locator(preview)).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#play-map")).toBeInViewport({ ratio: 1 });
      await expect.poll(() => page.locator(preview).evaluate(button => Number(button.style.getPropertyValue("--preview-played")))).toBeGreaterThan(.10);
      await page.screenshot({ path: info.outputPath("map-preview-ru.jpg"), type: "jpeg", quality: 91 });
    }
  }
  // Let the final clip reach its natural limit in media time.
  await expect(page.locator(preview)).toHaveAttribute("aria-pressed", "false", { timeout: 17000 });
  await expect(sleeve).not.toHaveAttribute("data-playing", "");
  const stop = await page.evaluate(() => window.clips.at(-1).stoppedAt);
  expect(stop - tracks.at(-1).start).toBeGreaterThanOrEqual(11.95);
  expect(stop - tracks.at(-1).start).toBeLessThan(13);
  expect(await page.evaluate(() => window.clips.every(clip => clip.paused && !clip.hasAttribute("src")))).toBe(true);
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.locator(preview)).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#play-map")).toBeInViewport({ ratio: 1 });
  expect(await page.pageErrors()).toEqual([]);
});

test.describe("menu and gameplay audio hand-off", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page }) => {
    await observeMedia(page, true);
    await page.goto("./");
    await page.locator(maps).click();
    await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
  });

  test("stop, leave, background and start a map release the preview", async ({ page }) => {
    const toggle = page.locator(preview);
    const lobby = page.locator("#lobby-music");
    await toggle.click();
    await expect(lobby).toHaveJSProperty("paused", true);
    await toggle.click();
    await expect(lobby).toHaveJSProperty("paused", false);
    await toggle.click();
    await page.locator("#menu-back").click();
    await expect(lobby).toHaveJSProperty("paused", false);
    await page.locator(maps).click();
    await toggle.click();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(lobby).toHaveJSProperty("paused", true);
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); });
    await expect(lobby).toHaveJSProperty("paused", false);
    await toggle.click();
    await page.locator("#settings-button").click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.locator("#timing-button").click();
    await expect(lobby).toHaveJSProperty("paused", true);
    await page.locator("#timing-dialog button.icon-button").click();
    await page.locator("#settings-dialog button.icon-button").click();
    await toggle.click();
    await page.locator("#play-map").click();
    await expect(page.locator("#ready-screen")).toBeVisible();
    await expect(lobby).toHaveJSProperty("paused", true);
    expect(await page.evaluate(() => window.clips.every(clip => clip.paused && !clip.hasAttribute("src")))).toBe(true);
    await page.locator("#start-button").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(lobby).toHaveJSProperty("paused", true);
    expect(await page.pageErrors()).toEqual([]);
  });

  test("a failed preview can retry and a cancelled map load cannot silence its replacement", async ({ page }) => {
    const toggle = page.locator(preview);
    const lobby = page.locator("#lobby-music");
    await page.route("**/glass-ferry.mp3", route => route.fulfill({ status: 404, body: "" }), { times: 1 });
    await toggle.click();
    await expect(page.locator("#preview-error")).toBeVisible();
    await expect(lobby).toHaveJSProperty("paused", false);
    await toggle.click();
    await page.waitForFunction(() => Number.isFinite(window.clips.at(-1)?.startedAt));
    await expect(page.locator("#preview-error")).toBeHidden();
    let release;
    const delay = new Promise(resolve => { release = resolve; });
    await page.route("**/glass-ferry.mp3", async route => { await delay; await route.abort(); });
    const loading = page.waitForRequest(req => req.url().endsWith("glass-ferry.mp3") && req.resourceType() === "fetch");
    await page.locator("#play-map").click();
    await loading;
    await expect(toggle).toBeDisabled();
    await expect(lobby).toHaveJSProperty("paused", true);
    await page.locator("#next-map").click();
    await expect(toggle).toBeEnabled();
    await toggle.click();
    release();
    await page.waitForFunction(() => window.clips.at(-1)?.currentSrc.endsWith("copper-wire.mp3") && window.clips.at(-1).currentTime > 2.5);
    await expect(lobby).toHaveJSProperty("paused", true);
    await expect(page.locator("#map-error")).toBeHidden();
    await expect(page.locator("#game")).toBeHidden();
    expect(await page.pageErrors()).toEqual([]);
  });
});

test("the WebView pause signal releases preview audio and a delayed error cannot cancel a later clip", async ({ page, baseURL }) => {
  await observeMedia(page, true);
  // Serve the packaged app origin from the same local test files used by the web suite.
  await page.route("https://appassets.androidplatform.net/**", async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(url.pathname + url.search, baseURL).href });
    await route.fulfill({ response });
  });
  await page.goto("https://appassets.androidplatform.net/index.html");
  await page.locator(maps).click();
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.src.includes("/assets/tracks/")) return original.call(this);
      HTMLMediaElement.prototype.play = original;
      return new Promise((_resolve, reject) => { window.rejectOldPreview = reject; });
    };
  });
  const toggle = page.locator(preview);
  await toggle.click();
  await page.locator("#next-map").click();
  await toggle.click();
  await page.waitForFunction(() => Number.isFinite(window.clips.at(-1)?.startedAt));
  await page.evaluate(() => window.rejectOldPreview(new Error("old request")));
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#preview-error")).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new Event("pulsewake-pause")));
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", true);
  expect(await page.evaluate(() => window.clips.at(-1).hasAttribute("src"))).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("pulsewake-resume")));
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await page.pageErrors()).toEqual([]);
});
