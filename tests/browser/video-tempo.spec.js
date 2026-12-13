import { expect, test } from "@playwright/test";

test.use({ hasTouch: true, locale: "ru-RU", viewport: { width: 812, height: 375 } });

async function openVideo(page, title, id = "Gabcdefgh12") {
  await page.goto("./");
  // Only replace the external IFrame API. Use the app's real URL parser, player,
  // async metadata polling, timing lookup, manual controls and chart builder.
  await page.evaluate(name => {
    window.YT = { Player: class {
      constructor(target, options) {
        const frame = document.createElement("iframe");
        target.replaceWith(frame);
        window.video = this;
        this.seeks = [];
        this.position = 0;
        this.events = options.events;
        this.ready = performance.now();
        options.events.onReady();
      }
      getCurrentTime() { return this.position; }
      getPlayerState() { return this.buffering ? 3 : this.playing ? 1 : 2; }
      getDuration() { return this.playing ? 190 : performance.now() - this.ready > 170 ? 189 : 0; }
      getVideoData() { return { title: name }; }
      playVideo() { this.playing = true; }
      pauseVideo() { this.playing = false; }
      seekTo(time) { this.position = time; this.seeks.push(time); }
      setVolume() {}
      destroy() {}
    } };
  }, title);
  await page.evaluate(async () => {
    const { RhythmGame } = await import(performance.getEntriesByType("resource").find(e => e.name.includes("/game.js?")).name);
    const original = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function(track) {
      this.countBeforePlay = async (_, bpm, beats) => { window.countIn = beats; };
      window.game = this;
      return original.call(this, track);
    };
  });
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-url").fill("https://youtu.be/" + id);
  await page.locator("#generate-button").click();
  await expect(page.locator("#player-host iframe")).toBeVisible();
}

test("indexed video, manual tempo, restore, short screens and changing provider duration", async ({ page }) => {
  await openVideo(page, "Test - Track (Official Video)", "--tFFz44zvc");
  const input = page.locator("#stream-tempo");
  await expect(input).toHaveValue("111");
  await expect(page.locator("#ready-title")).toHaveText("Test - Track");
  await expect(page.locator("#ready-source")).toHaveText("YouTube · Плеер · 3:09");
  await input.fill("132");
  await expect(page.locator("#tempo-hint")).toHaveText("Вручную");
  await page.locator("#auto-tempo").click();
  await expect(input).toHaveValue("111");
  expect(await page.evaluate(() => game.stream.phase)).toBeCloseTo(.2581);
  for (const [width, height] of [[568,320],[812,375],[375,812],[1280,590]]) {
    await page.setViewportSize({ width, height });
    const ok = await page.evaluate(async () => {
      await document.fonts.ready;
      const el = id => document.getElementById(id);
      return ["player-panel", "tempo-controls", "stage-overlay"].every(id => {
        const box = el(id);
        return box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth;
      }) && ["start-button", "tap-tempo", "auto-tempo", "stream-tempo"].every(id => {
        const r = el(id).getBoundingClientRect();
        return el(id).contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
      });
    });
    expect(ok, width + "x" + height).toBe(true);
  }
  await page.locator("#start-button").click();
  await page.waitForFunction(() => game.phase === "playing");
  expect(await page.evaluate(() => game.track.duration)).toBe(190);
  expect(await page.evaluate(() => game.track.songId)).toContain("|111|0.26|190");
});

test("missing URL grid uses only an exact unique matching recording as a tempo estimate", async ({ page }) => {
  await page.route("https://musicbrainz.org/ws/2/url?*", route => route.fulfill({ status: 404 }));
  await page.route("https://musicbrainz.org/ws/2/recording?*", route => route.fulfill({ json: { count: 1, recordings: [
    { id: "example", length: 189200, title: "Song", "artist-credit": [{ name: "Artist" }] }
  ] } }));
  await page.route("https://acousticbrainz.org/**", route => route.fulfill({ json: {
    metadata: { audio_properties: { length: 189 } }, rhythm: { bpm: 123.8 }
  } }));
  await openVideo(page, "Artist – Song (Official Music Video)");
  await expect(page.locator("#stream-tempo")).toHaveValue("123.8");
  await expect(page.locator("#tempo-hint")).toContainText("Примерно");
  expect(await page.evaluate(() => [game.stream.phase, !!game.stream.beats])).toEqual([0,false]);
});

test("a pending timing response cannot replace the player's manual correction", async ({ page }) => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let requested = false;
  await page.route("https://musicbrainz.org/**", async route => {
    requested = true;
    await hold;
    await route.fulfill({ json: { relations: [] } });
  });
  await openVideo(page, "Song");
  await expect.poll(() => requested).toBe(true);
  await page.locator("#stream-tempo").fill("144.5");
  release();
  await expect(page.locator("#start-button")).toBeEnabled();
  await expect(page.locator("#stream-tempo")).toHaveValue("144.5");
  await expect(page.locator("#tempo-hint")).toHaveText("Вручную");
});

// Only drive the provider position and the DOM clock after playback starts.
// The adapter still polls, interpolates and handles iframe state transitions.
async function driveVideo(page) {
  await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
  await openVideo(page, "Night Crossing", "--tFFz44zvc");
  await page.locator("#start-button").click();
  await page.waitForFunction(() => game.phase === "playing");
  await page.evaluate(() => {
    cancelAnimationFrame(game.animation);
    let now = performance.now();
    performance.now = () => now;
    window.step = (ms, frames = 1) => {
      for (let i = 0; i < frames; i++) {
        now += ms / frames;
        game.tick(now);
        cancelAnimationFrame(game.animation);
      }
    };
    window.stats = () => [game.run.health, game.run.score, game.run.combo, game.run.misses];
    // Actually hit the first note so a restart cannot pass for a resume.
    for (let i = 1; i <= 3; i++) {
      video.position = game.notes[0].time * i / 3;
      step(100);
    }
    const code = ["KeyD", "KeyF", "KeyJ", "KeyK"][game.notes[0].lane];
    for (const type of ["keydown", "keyup"]) document.dispatchEvent(new KeyboardEvent(type, { code }));
  });
}

test("frozen YouTube PLAYING blocks input, pauses and resumes the same attempt", async ({ page }) => {
  // Chromium cannot resize a fullscreen game window after Start.
  await page.setViewportSize({ width: 568, height: 320 });
  await driveVideo(page);
  const before = await page.evaluate(() => stats());
  expect(before[1]).toBeGreaterThan(0);
  expect(before[2]).toBe(1);
  expect(await page.evaluate(() => video.seeks)).toEqual([]);
  await page.evaluate(() => step(900, 90));
  await expect(page.locator("#stream-wait")).toHaveText("Ждём видео…");
  await expect(page.locator("#stream-wait")).toBeVisible();
  expect(await page.evaluate(() => game.inputChartTime())).toBeNull();
  for (const key of ["d", "f", "j", "k"]) await page.keyboard.press(key);
  await page.evaluate(() => step(3400, 340));
  await expect(page.locator("#ready-title")).toHaveText("Видео остановилось");
  await expect(page.locator("#stream-wait")).toBeHidden();
  const position = await page.evaluate(() => game.offset);
  expect(await page.evaluate(() => [game.phase, video.playing, stats()])).toEqual(["paused", false, before]);
  expect(await page.evaluate(() => game.frameReportText())).toContain("Позиция видео не менялась · n=1");
  const waited = await page.evaluate(() => game.stallMs);
  expect(waited).toBeGreaterThanOrEqual(3000);
  expect(waited).toBeLessThan(3020);
  for (const id of ["start-button", "restart-button", "pause-exit", "pause-settings"]) {
    await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
  }
  // A displaced iframe must seek back to the saved playhead on resume.
  await page.evaluate(() => { video.position = 0; });
  await page.locator("#start-button").click();
  await page.waitForFunction(() => game.phase === "playing");
  expect(await page.evaluate(() => [countIn, video.seeks, stats()])).toEqual([2, [position], before]);
  await page.evaluate(() => { video.position += .15; step(150); });
  expect(await page.evaluate(() => game.streamClock.time)).toBeGreaterThan(position);
  await page.locator("#pause-button").click();
  await expect(page.locator("#ready-title")).toHaveText("Пауза");
  expect(await page.pageErrors()).toEqual([]);
});

test("YouTube distinguishes a slow frame, a short stall and explicit buffering", async ({ page }) => {
  await driveVideo(page);
  const status = await page.evaluate(() => {
    step(600);
    const slow = game.inputChartTime();
    video.position += .1;
    step(90);
    step(900, 90);
    const stall = game.inputChartTime();
    video.position += .12;
    step(100);
    return [slow !== null, stall, game.inputChartTime() !== null, game.phase, game.stallCount, game.bufferCount];
  });
  expect(status).toEqual([true, null, true, "playing", 1, 0]);
  await page.evaluate(() => {
    video.buffering = true;
    video.events.onStateChange();
    step(400, 40);
  });
  await expect(page.locator("#stream-wait")).toHaveText("Буферизация…");
  await page.evaluate(() => step(3000, 300));
  await expect(page.locator("#ready-title")).toHaveText("Долгая загрузка");
  expect(await page.evaluate(() => [game.phase, game.stallCount, game.bufferCount])).toEqual(["paused", 1, 1]);
  expect(await page.pageErrors()).toEqual([]);
});
