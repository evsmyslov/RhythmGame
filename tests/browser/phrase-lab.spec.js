import { expect, test } from "@playwright/test";
import { startLab } from "../../scripts/phrase-lab/server.js";
import { encodeWave, waveFile } from "../fixtures/click-track.js";
import { phraseScore } from "../fixtures/phrase-score.js";

let server, url;
test.beforeAll(async () => {
  server = await startLab();
  url = "http://127.0.0.1:" + server.address().port;
});
test.afterAll(() => server?.close());

test("PW-023 blind pair plays a local excerpt without writing a best or adding a song", async ({ page }) => {
  const outside = [];
  page.on("request", request => {
    if (request.method() !== "GET" || new URL(request.url()).origin !== url) outside.push(request.url());
  });
  await page.goto(url);
  await page.evaluate(() => localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":1234}'));
  const { samples } = phraseScore();
  const clip = new Float32Array(16000 + samples.length);
  clip.set(samples, 16000);
  await page.locator("#recording").setInputFiles({ name: "private.wav", mimeType: "audio/wav", buffer: encodeWave(clip) });
  await page.locator("#from").fill("1");
  await page.locator("#length").fill("8");
  await page.locator("#prepare button[type=submit]").click();
  await expect(page.locator("#takeB")).toBeVisible();
  await expect(page.locator("#message")).toContainText("1.00 с – 9.00 с");

  // Use real playback, input and results. Control only the media clock, as in replay.spec.
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    RhythmGame.prototype.playedTime = function () {
      window.current = this;
      return window.clock;
    };
  });
  const patterns = [];
  for (const letter of ["B", "A"]) {
    await expect(page.locator("#inspection")).toBeHidden();
    await expect(page.locator("#verdict button")).toBeDisabled();
    await page.locator("#take" + letter).click();
    await page.evaluate(() => { window.clock = 0; });
    await page.locator("#start-button").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
    await page.waitForFunction(() => window.current?.phase === "playing");
    patterns.push(await page.evaluate(() => {
      const { track } = current;
      for (const note of track.notes) {
        window.clock = note.time;
        const code = ["KeyD", "KeyF", "KeyJ", "KeyK"][note.lane];
        for (const type of ["keydown", "keyup"]) document.dispatchEvent(new KeyboardEvent(type, { code }));
      }
      window.clock = track.duration;
      return track.notes;
    }));
    await expect(page.locator("#result-back")).toBeVisible();
    await expect(page.locator("#result-score")).not.toHaveText("0");
    await expect(page.locator("#result-record")).toBeHidden();
    await expect(page.locator("#result-board")).toBeHidden();
    await page.locator("#result-back").click();
  }
  expect(patterns[0].map(n => n.time)).toEqual(patterns[1].map(n => n.time));
  expect(patterns[0]).not.toEqual(patterns[1]);
  expect(await page.evaluate(() => ({...localStorage}))).toEqual({ "ritm-best-v1:glass-ferry-v2:1": '{"score":1234}' });
  await page.locator('[name=pick][value=A]').check();
  await page.locator("#label").fill("проверка 2");
  await page.locator("#comment").fill("узнаю повтор <b>тут</b>");
  await page.locator("#verdict button").click();
  await expect(page.locator("#key")).toContainText("Память фраз");
  await expect(page.locator("#matches")).toContainText("переносов");
  await page.locator("#inspection summary").click();
  await page.locator("#section").selectOption("1");
  await expect(page.locator("#notes")).toContainText("повтор фразы");
  await page.reload();
  await page.locator("#journal summary").click();
  await expect(page.locator("#entries")).toContainText("узнаю повтор <b>тут</b>");
  await expect(page.locator("#entries")).toContainText("проверка 2");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("private.wav");
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then(list => list.length))).toBe(0);
  expect(outside).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-024 changing inputs invalidates a pair and a uniform click track stays playable without a fake vote", async ({page, request}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(url);
  await page.locator("#demo").click();
  await expect(page.locator("#takeB")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.locator("#level").selectOption("3");
  await expect(page.locator("#pair")).toBeHidden();
  await page.locator("#recording").setInputFiles({ name: "pulse.wav", mimeType:"audio/wav", buffer:waveFile(9) });
  await page.locator("#prepare button[type=submit]").click();
  await expect(page.locator("#message")).toContainText("Различий нет");
  await expect(page.locator("#takeB")).toBeHidden();
  await expect(page.locator("#verdict")).toBeHidden();
  await page.locator("#takeA").click();
  await expect(page.locator("#start-button")).toBeVisible();
  await page.locator("#back-button").click();
  await expect(page.locator("#lab")).toBeVisible();
  for (const path of ["/sw.js", "/app.js", "/APP.JS", "/.git/config", "/scripts/phrase-lab/server.js"]) {
    expect((await request.get(url + path)).status()).toBe(404);
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-024 early defeats before either pattern changes do not unlock voting", async ({ page }) => {
  await page.goto(url);
  await page.locator("#demo").click();
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    // Inject a defeat in the shared introduction, without changing the lab's result handler.
    RhythmGame.prototype.start = function () { this.endRun(true, .75); };
  });
  for (const letter of ["A", "B"]) {
    await page.locator("#take" + letter).click();
    await page.locator("#start-button").click();
    await page.locator("#defeat-home").click();
  }
  await expect(page.locator("#verdict button")).toBeDisabled();
  await expect(page.locator("#inspection")).toBeHidden();
});
