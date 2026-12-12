import { expect, test } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

test.use({ hasTouch: true, viewport: { width: 812, height: 375 } });

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

for (const language of ["ru", "en"]) {
  test("title controls and label font fit offline in " + language, async ({ page, context }, info) => {
    await page.goto("./");
    await page.evaluate(async lang => {
      localStorage.setItem("pulsewake-language", lang);
      await navigator.serviceWorker.ready;
    }, language);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await page.reload();
    for (const [width, height] of [[812, 375], [640, 320], [568, 320], [360, 640], [320, 568]]) {
      await page.setViewportSize({ width, height });
      const result = await page.evaluate(async () => {
        await document.fonts.ready;
        const buttons = [...document.querySelectorAll(".title-actions button")];
        const labels = buttons.slice(1).map(button => button.querySelector("span"));
        return {
          overflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
          tap: buttons.every(el => el.offsetHeight >= 44 && el.getBoundingClientRect().bottom <= innerHeight),
          font: labels.every(el => getComputedStyle(el).fontFamily.startsWith("Unbounded") &&
            document.fonts.check("600 12px Unbounded", el.textContent)),
          fit: labels.every(el => el.offsetWidth <= el.parentElement.offsetWidth && el.offsetHeight <= 22)
        };
      });
      expect(result, language + " " + width).toEqual({ overflow: [0, 0], tap: true, font: true, fit: true });
      if ([812, 360].includes(width)) await page.screenshot({ path: info.outputPath("title-" + language + "-" + width + ".png") });
    }
  });
}

test("Night Circuit shares one toggle with settings, respects reduced motion and stops off the title", async ({ page }) => {
  await page.goto("./");
  const animations = () => page.locator(".record-dancer").evaluate(el => el.getAnimations({ subtree: true }).length);
  await page.locator("#title-audio").click();
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
  await expect(page.locator("#lobby-music-button")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(animations).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animations).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("#settings-button").click();
  await page.locator("#effects-mode").selectOption("low");
  await expect.poll(animations).toBe(0);
  await page.locator("#effects-mode").selectOption("full");
  await expect.poll(animations).toBeGreaterThan(0);
  await page.locator("#lobby-music-button").click();
  await expect(page.locator("#title-audio")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#settings-dialog button.icon-button").click();
  await expect.poll(animations).toBe(0);
  await page.locator("#title-audio").click();
  await page.locator('#title-pane [data-tab="maps"]').click();
  await expect.poll(animations).toBe(0);
});

async function selectFile(page, block = false) {
  await page.addInitScript(block => {
    const play = HTMLMediaElement.prototype.play;
    window.filesPlayed = [];
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith("blob:")) {
        window.filesPlayed.push(this);
        if (block) {
          block = false;
          return Promise.reject(new DOMException("Needs tap", "NotAllowedError"));
        }
      }
      return play.call(this);
    };
  }, block);
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "night.wav", mimeType: "audio/wav", buffer: waveFile(22) });
}

test("a local song replaces the lobby, continues through a level change and releases before count-in", async ({ page }) => {
  await selectFile(page);
  await page.waitForFunction(() => window.filesPlayed[0]?.currentTime > .05);
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", true);
  await page.locator("#listen-file").click();
  await expect(page.locator("#listen-file")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#listen-file").click();
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-listen")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("3");
  await page.locator("#retry-level").click();
  await expect(page.locator("#defeat-level")).toBeHidden();
  await expect(page.locator("#ready-listen")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => [new Set(window.filesPlayed).size, window.filesPlayed[0].paused])).toEqual([1, false]);
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  expect(await page.evaluate(() => [window.filesPlayed[0].paused, window.filesPlayed[0].hasAttribute("src")])).toEqual([true, false]);
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", true);
  await page.locator("#pause-button").click();
  await expect(page.locator("#ready-listen")).toBeHidden();
});

test("blocked autoplay can retry, replacement and leaving the form release the clip", async ({ page }) => {
  await selectFile(page, true);
  await expect(page.locator("#listen-file")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#listen-file").click();
  await page.waitForFunction(() => window.filesPlayed[0]?.currentTime > .05);
  await page.locator("#track-file").setInputFiles({ name: "morning.wav", mimeType: "audio/wav", buffer: waveFile(15) });
  await page.waitForFunction(() => window.filesPlayed[2]?.currentTime > .05);
  expect(await page.evaluate(() => window.filesPlayed[0].hasAttribute("src"))).toBe(false);
  await page.locator("#menu-back").click();
  expect(await page.evaluate(() => window.filesPlayed.every(clip => clip.paused && !clip.hasAttribute("src")))).toBe(true);
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
});

test("the Android picker can deliver a file before or after resume, without replaying it on later resumes", async ({ page, baseURL }) => {
  await page.route("https://appassets.androidplatform.net/**", async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(url.pathname + url.search, baseURL).href });
    await route.fulfill({ response });
  });
  await page.goto("https://appassets.androidplatform.net/index.html");
  await page.locator('#title-pane [data-tab="custom"]').click();
  const notify = event => page.evaluate(name => window.dispatchEvent(new Event(name)), "pulsewake-" + event);
  const choose = name => page.locator("#track-file").setInputFiles({ name, mimeType: "audio/wav", buffer: waveFile(12) });
  const button = page.locator("#listen-file");
  for (const before of [true, false]) {
    await notify("pause");
    if (!before) await notify("resume");
    await choose(before ? "early.wav" : "late.wav");
    if (before) {
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await notify("resume");
    }
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", true);
    await notify("pause");
    await notify("resume");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
    await page.locator("#remove-file").click();
  }
  await notify("pause");
  await choose("cancel.wav");
  await page.locator("#remove-file").click();
  await notify("resume");
  await expect(page.locator("#lobby-music")).toHaveJSProperty("paused", false);
});
