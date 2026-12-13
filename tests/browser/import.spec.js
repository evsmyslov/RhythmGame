import { test, expect } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

test.use({ hasTouch: true, viewport: { width: 812, height: 375 }, serviceWorkers: "block" });

const headers = { "access-control-allow-origin": "*" };
const lookup = "https://itunes.apple.com/lookup**";
const apple = "https://music.apple.com/us/song/123";
const clip = "https://audio.example/clip.wav";
const song = { trackId: 123, kind: "song", trackName: "Night Crossing", artistName: "Echo Harbour", previewUrl: clip };

async function enter(page, link) {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-url").fill(link);
}

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test("preview fits short screens, Back cancels and MP3 needs its own consent", async ({ page }) => {
  let requests = 0;
  await page.route(lookup, route => route.fulfill({ headers, json: { results: [song] } }));
  await page.route(clip, route => {
    requests++;
    return route.fulfill({ headers, contentType: "audio/wav", body: waveFile(4) });
  });
  await enter(page, apple);
  await page.locator("#generate-button").click();
  const confirm = page.locator("#play-provider");
  await expect(confirm).toHaveText("Play preview");
  await expect(page.locator("#choice-track")).toHaveText("Echo Harbour — Night Crossing");
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[812, 375], [568, 320], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#choice-file")).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => window.pulsewakeBack())).toBe(true);
  await expect(page.locator("#source-choice")).toBeHidden();
  await expect(page.locator("#generate-button")).toBeFocused();
  await page.locator("#download-mp3").click();
  await expect(confirm).toHaveText("Save preview MP3");
  expect(requests).toBe(0);
  const download = page.waitForEvent("download");
  await confirm.click();
  expect((await download).suggestedFilename()).toBe("Echo Harbour — Night Crossing (preview).mp3");
  await expect(page.locator("#import-result")).toBeInViewport({ ratio: 1 });
  expect(requests).toBe(1);
});

test("network failure can retry without connecting the player or overriding a restriction", async ({ page }) => {
  const replies = [
    { status: "embed-only", reason: "network" },
    { status: "embed-only", title: "Radio" },
    { status: "blocked", reason: "restricted" }
  ];
  await page.route("https://pulsewake-scores.royalhero8192.chatgpt.site/v1/media**",
    route => route.fulfill({ headers, json: replies.shift() }));
  await enter(page, "https://open.spotify.com/track/ABCDEFGHIJKLMNOPQRSTUV");
  await page.locator("#generate-button").click();
  const confirm = page.locator("#play-provider");
  await expect(confirm).toHaveText("Try again");
  await expect(page.locator("#choice-player")).toBeVisible();
  await confirm.click();
  await expect(confirm).toHaveText("Open player");
  await expect(page.locator("#choice-player")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.locator("#generate-button").click();
  await expect(page.locator("#choice-title")).toHaveText("Track unavailable");
  await expect(confirm).toBeHidden();
  await expect(page.locator("#choice-player")).toBeHidden();
  await expect(page.locator("#player-host iframe")).toHaveCount(0);
});

test("a YouTube link cannot export MP3 and the file picker supplies a full track instead", async ({ page }) => {
  await enter(page, "https://youtu.be/Gabcdefgh12");
  await page.locator("#download-mp3").click();
  await expect(page.locator("#choice-title")).toHaveText("MP3 unavailable");
  await expect(page.locator("#play-provider")).toBeHidden();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#choice-file").click();
  await (await chooser).setFiles({ name: "Own.wav", mimeType: "audio/wav", buffer: waveFile(8) });
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-title")).toHaveText("Own.wav");
  await expect(page.locator("#ready-source")).toHaveText("Audio file · 0:08");
});

test("Archive keeps the selected recording and shows its decoded duration", async ({ page }) => {
  await page.route("https://archive.org/metadata/test", route => route.fulfill({ headers, json: {
    metadata: { title: "Sea" }, files: [
      { name: "A.wav" }, { name: "B.wav", title: "Harbour" }, { name: "private.wav", private: true }
    ]
  } }));
  await page.route("https://archive.org/download/test/B.wav", route =>
    route.fulfill({ headers, contentType: "audio/wav", body: waveFile(8) }));
  await enter(page, "https://archive.org/details/test");
  await page.locator("#generate-button").click();
  const choices = page.locator("#choice-recordings button");
  await expect(choices).toHaveCount(2);
  await choices.nth(1).click();
  await expect(page.locator("#ready-title")).toHaveText("Harbour");
  await expect(page.locator("#ready-source")).toHaveText("Internet Archive · 0:08");
});

test("cancel during lookup does not reopen the dialog over the next import", async ({ page }) => {
  const release = Promise.withResolvers();
  await page.route(lookup, async route => {
    await release.promise;
    await route.fulfill({ headers, json: { results: [song] } });
  });
  await enter(page, apple);
  const request = page.waitForRequest(lookup);
  await page.locator("#generate-button").click();
  await request;
  await expect(page.locator("#cancel-generation")).toBeInViewport({ ratio: 1 });
  await page.locator("#cancel-generation").click();
  await page.route(clip, route => route.fulfill({ headers, contentType: "audio/wav", body: waveFile(8) }));
  await page.locator("#track-url").fill(clip);
  await page.locator("#generate-button").click();
  release.resolve();
  await expect(page.locator("#ready-source")).toHaveText("Audio · 0:08");
  await expect(page.locator("#source-choice")).toBeHidden();
});

test("a preview without CORS requires confirmation for playback and keeps its label", async ({ page }) => {
  await page.route(lookup, route => route.fulfill({ headers, json: { results: [song] } }));
  // Permit a different origin for fetch. The audio element still has playback access.
  await page.route(clip, route => route.fulfill({
    headers: { "access-control-allow-origin": "https://other.example" }, contentType: "audio/wav", body: waveFile(8)
  }));
  await enter(page, apple);
  await page.locator("#generate-button").click();
  const confirm = page.locator("#play-provider");
  await confirm.click();
  await expect(page.locator("#choice-title")).toHaveText("Preview player");
  await expect(page.locator("#player-host audio")).toHaveCount(0);
  await confirm.click();
  await expect(page.locator("#player-host audio")).toBeVisible();
  await expect(page.locator("#ready-source")).toHaveText("Apple Music · Preview · 0:08");
});
