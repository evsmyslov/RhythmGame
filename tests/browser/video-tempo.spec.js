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
        this.ready = performance.now();
        options.events.onReady();
      }
      getCurrentTime() { return 0; }
      getPlayerState() { return this.playing ? 1 : 2; }
      getDuration() { return this.playing ? 190 : performance.now() - this.ready > 170 ? 189 : 0; }
      getVideoData() { return { title: name }; }
      playVideo() { this.playing = true; }
      pauseVideo() { this.playing = false; }
      seekTo() {}
      setVolume() {}
      destroy() {}
    } };
  }, title);
  await page.evaluate(async () => {
    const { RhythmGame } = await import(performance.getEntriesByType("resource").find(e => e.name.includes("/game.js?")).name);
    const original = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function(track) {
      this.countBeforePlay = async () => {};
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
