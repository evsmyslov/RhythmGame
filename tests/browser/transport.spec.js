import { test, expect } from "@playwright/test";

async function openGame(page, stream = false) {
  await page.goto("./");
  await page.evaluate(async useStream => {
    const moduleFor = name => import(performance.getEntriesByType("resource")
      .find(e => new URL(e.name).pathname.endsWith("/" + name + ".js")).name);
    const { RhythmGame } = await moduleFor("game");
    const open = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function (track) {
      window.testGame = this;
      return open.call(this, track);
    };
    if (!useStream) return;
    const { StreamLevel } = await moduleFor("stream-level");
    // Replace the external player only. The game, count-in, StreamLevel.play and event handlers are real.
    StreamLevel.prototype.connect = async function () {
      const sample = window.testSample = { state: "paused", time: 0, duration: 4 };
      const commands = window.playCommands = [];
      this.player = {
        title: () => "Test transport",
        read: () => ({ ...sample }),
        start(seconds, resume) {
          commands.push([seconds, resume]);
          Object.assign(sample, { time: seconds, state: "playing" });
        },
        pause: () => { sample.state = "paused"; }
      };
    };
  }, stream);
  if (stream) {
    await page.locator('#title-pane [data-tab="custom"]').click();
    await page.locator("#track-url").fill("https://www.youtube.com/watch?v=Gabcdefgh12");
    await page.locator("#generate-button").click();
    await page.locator("#stream-tempo").fill("240");
  } else {
    await page.locator('#title-pane [data-tab="maps"]').click();
    await page.locator("#play-map").click();
  }
  await expect(page.locator("#start-button")).toBeEnabled();
}

async function begin(page, button = "#start-button") {
  await page.locator(button).click();
  await page.waitForFunction(() => window.testGame.phase === "playing");
}

test("interrupted local restart returns to a fresh four-beat start", async ({ page }) => {
  await openGame(page);
  await begin(page);
  const oldSource = await page.evaluate(() => {
    const game = window.testGame;
    game.hit(game.notes[0], true, game.notes[0].lane, 0);
    game.pause();
    return { score: game.run.score, stopped: game.source === null };
  });
  expect(oldSource).toEqual({ score: 1000, stopped: true });
  await page.locator("#restart-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => ({
    phase: testGame.phase, offset: testGame.offset, score: testGame.run.score, source: testGame.source
  }))).toEqual({ phase: "ready", offset: 0, score: 0, source: null });
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await page.locator("#pause-button").click();
  await expect(page.locator("#countdown")).toBeHidden();
  expect(await page.evaluate(() => testGame.source)).toBeNull();
});

test("provider jitter, buffering and seek share one accepted position with input", async ({ page }) => {
  await openGame(page, true);
  await begin(page);
  const observed = await page.evaluate(() => {
    const game = window.testGame;
    testSample.time = .95;
    const input = game.inputChartTime();
    testSample.time = .70;
    const field = game.playedTime();
    testSample.time = .60;
    testSample.state = "buffering";
    const blocked = game.inputChartTime();
    return { input, field, blocked, bufferedAt: game.playedTime() };
  });
  expect(observed).toEqual({ input: .95, field: .95, blocked: null, bufferedAt: .95 });
  await page.evaluate(() => Object.assign(testSample, { state: "playing", time: 5.5 }));
  await page.waitForFunction(() => testGame.phase === "paused");
  expect(await page.evaluate(() => [testGame.offset, testGame.run.health, testGame.run.score])).toEqual([.95, 100, 0]);

  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("2");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => [testGame.phase, testGame.offset, playCommands.length])).toEqual(["paused", .95, 1]);
  await begin(page);
  expect(await page.evaluate(() => playCommands)).toEqual([[0, false], [.95, true]]);
  await page.evaluate(() => { testSample.state = "ended"; });
  await expect(page.locator("#results-screen")).toBeVisible();
  expect(await page.evaluate(() => [testGame.phase, testGame.run.misses])).toEqual(["finished", 4]);
  expect(await page.pageErrors()).toEqual([]);
});

test("stream slide survives buffering, background interruption and two-beat resume", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
  await openGame(page, true);
  await begin(page);
  async function at(time) {
    await page.evaluate(value => { testSample.time = value; }, time);
    await page.waitForFunction(value => testGame.streamClock.time === value, time);
  }
  await at(1);
  await at(1.5);
  await page.keyboard.press("d");
  await at(2);
  await page.keyboard.press("j");
  await at(2.5);
  await page.keyboard.down("f");
  await at(2.60);
  expect(await page.evaluate(() => [testGame.run.score, testGame.slide.note.time])).toEqual([2012, 2.5]);
  const before = await page.evaluate(() => {
    testSample.state = "buffering";
    return [testGame.run.health, testGame.run.score];
  });
  await page.keyboard.press("k");
  expect(await page.evaluate(() => [testGame.run.health, testGame.run.score])).toEqual(before);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  await page.keyboard.up("f");
  expect(await page.evaluate(() => [testGame.phase, testGame.offset, testGame.keys.size, testGame.slide.note.time]))
    .toEqual(["paused", 2.6, 0, 2.5]);
  await page.locator("#ready-frames-input").click();
  const trace = await page.locator("#input-timing-data").inputValue();
  const [header, ...rows] = trace.split("\n");
  expect(header).toContain("handlerMs,dispatchMs,sampledMs,frameMs,frameMediaSec,chartSec");
  expect(rows).toHaveLength(4);
  expect(rows[3].split(",")[8]).toBe(""); // Buffering press has no accepted chart time.
  await expect(page.locator("#input-timing-summary")).toContainText("n=4");
  await page.locator("#input-timing-dialog button").click();

  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("2");
  await page.waitForFunction(() => testGame.phase === "playing");
  await page.keyboard.down("f");
  await at(2.96);
  await page.keyboard.down("j");
  await page.keyboard.up("f");
  await at(3);
  await page.keyboard.up("j");
  await at(3.5);
  await page.keyboard.press("k");
  await page.evaluate(() => { testSample.state = "ended"; });
  await expect(page.locator("#results-screen")).toBeVisible();
  expect(await page.evaluate(() => [testGame.phase, testGame.run.score, testGame.run.misses])).toEqual(["finished", 4522, 0]);
  await page.locator("#result-frames-input").click();
  await expect(page.locator("#input-timing-summary")).toContainText("n=7");
  expect(await page.pageErrors()).toEqual([]);
});
