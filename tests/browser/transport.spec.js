import { test, expect } from "@playwright/test";

async function openGame(page, stream = false, url = "./") {
  await page.goto(url);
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
  await expect(page.locator("#start-button")).toBeVisible();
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
  // The provider ends between frames, just as the player taps Exit.
  await page.evaluate(() => {
    testSample.state = "ended";
    document.getElementById("back-button").click();
  });
  await expect(page.locator("#results-screen")).toBeVisible();
  await expect(page.locator("#exit-dialog")).toBeHidden();
  expect(await page.evaluate(() => [testGame.phase, testGame.run.misses])).toEqual(["finished", 4]);
  await page.locator("#result-back").click();
  await expect(page.locator("#generate-button")).toBeFocused();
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
  await expect(page.locator("#result-frames-input")).toBeHidden();
  await page.locator("#result-diagnostics summary").click();
  await page.locator("#result-frames-input").click();
  await expect(page.locator("#input-timing-summary")).toContainText("n=7");
  expect(await page.pageErrors()).toEqual([]);
});

test("100 local pause and resume cycles preserve the attempt and own exactly one music source", async ({ page }) => {
  test.setTimeout(150_000);
  await openGame(page);
  await page.evaluate(() => {
    const game = window.testGame;
    // Keep a real decoded song and count-in. Two early notes give the attempt a
    // score and a miss, and a later head must stay playable after the stress loop.
    game.track = { ...game.track, bpm: 240, notes: [
      { lane: 0, time: .25 }, { lane: 1, time: .85 }, { lane: 2, time: 35 }
    ] };
    const buffer = game.track.buffer;
    const sourceIds = new Map();
    window.musicCalls = [];
    for (const method of ["connect", "start", "stop", "disconnect"]) {
      const original = AudioBufferSourceNode.prototype[method];
      AudioBufferSourceNode.prototype[method] = function (...args) {
        const result = original.apply(this, args);
        if (this.buffer === buffer) {
          if (!sourceIds.has(this)) sourceIds.set(this, sourceIds.size);
          window.musicCalls.push({ id: sourceIds.get(this), method, offset: method === "start" ? args[1] : null });
        }
        return result;
      };
    }
    window.runSnapshot = () => {
      const { score, combo, maxCombo, misses, perfect, good, accuracy, health } = game.run;
      return { score, combo, maxCombo, misses, perfect, good, accuracy, health, judged: game.notes.map(n => n.judged) };
    };
  });
  await begin(page);
  await page.waitForFunction(() => {
    if (testGame.inputChartTime() < .83) return false;
    document.querySelectorAll(".lane-control")[1].click();
    return true;
  });
  // Wait out passive drain around the early notes before comparing HP.
  await page.waitForFunction(() => testGame.run.healthTime > 2.5);
  const baseline = await page.evaluate(() => runSnapshot());
  expect(baseline).toMatchObject({ combo: 1, maxCombo: 1, misses: 1, judged: [true, true, false] });
  expect(baseline.score).toBeGreaterThan(0);
  expect(baseline.health).toBeLessThan(100);

  const offsets = [0];
  for (let cycle = 0; cycle < 100; cycle++) {
    const cause = ["button", "back", "visibility", "suspend"][cycle % 4];
    if (cycle % 10 === 0) {
      await page.waitForFunction(() => testGame.playedTime() > testGame.offset + .10);
    }
    const clock = await page.evaluate(async cause => {
      const anchor = testGame.sourceStart;
      const played = testGame.playedTime();
      if (cause === "button") document.getElementById("pause-button").click();
      if (cause === "back") window.pulsewakeBack();
      if (cause === "visibility") {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
      }
      if (cause === "suspend") await testGame.context.suspend();
      return { anchor, played };
    }, cause);
    await page.waitForFunction(() => testGame.phase === "paused");
    const paused = await page.evaluate(() => ({
      position: testGame.offset, state: runSnapshot(), sourceReleased: testGame.source === null,
      frame: testGame.animation, input: testGame.inputChartTime(), contextTime: testGame.context.currentTime
    }));
    expect(paused, `cycle ${cycle + 1} (${cause})`).toMatchObject({
      state: baseline, sourceReleased: true, frame: 0, input: null
    });
    expect(paused.position).toBeGreaterThanOrEqual(offsets.at(-1));
    expect(paused.position).toBeLessThanOrEqual(offsets.at(-1) + (paused.contextTime - clock.anchor) + .001);
    if (cause === "button") expect(paused.position).toBeGreaterThanOrEqual(clock.played - .005);
    if (cycle === 0) {
      await page.locator("#pause-exit").click();
      await page.getByRole("button", { name: "Stay" }).click();
      await expect(page.locator("#pause-exit")).toBeFocused();
      expect(await page.evaluate(() => [testGame.offset, runSnapshot(), testGame.source]))
        .toEqual([paused.position, baseline, null]);
    }
    offsets.push(paused.position);
    await begin(page);
    expect(await page.evaluate(() => runSnapshot())).toEqual(baseline);
  }
  // Leave the last source through the normal exit path as well.
  await page.locator("#back-button").click();
  await page.locator("#confirm-exit").click();
  await expect(page.locator("#home")).toBeVisible();
  const calls = await page.evaluate(() => musicCalls);
  const expected = offsets.flatMap((offset, id) => [
    { id, method: "connect", offset: null }, { id, method: "start", offset },
    { id, method: "stop", offset: null }, { id, method: "disconnect", offset: null }
  ]);
  expect(calls).toEqual(expected);
  expect(offsets.at(-1) - offsets[1]).toBeGreaterThan(.5);
  expect(await page.pageErrors()).toEqual([]);
});

test("a cancelled resume settling during another track's countdown cannot take over playback", async ({ page }) => {
  await openGame(page);
  await begin(page);
  await page.locator("#pause-button").click();
  const firstId = await page.evaluate(() => {
    const game = window.testGame;
    const ctx = game.context;
    const pending = Promise.withResolvers();
    window.releaseOldResume = pending.resolve;
    // Hold just the completion of one native resume. The next track uses the original method.
    ctx.resume = function () {
      delete ctx.resume;
      return Promise.all([ctx.resume(), pending.promise]);
    };
    const start = game.start.bind(game);
    game.start = function () {
      delete game.start;
      window.oldStart = start();
      return window.oldStart;
    };
    document.getElementById("start-button").click();
    return game.track.id;
  });
  await page.locator("#back-button").click();
  await page.locator("#confirm-exit").click();
  await page.locator("#map-list button").nth(1).click();
  await page.locator("#play-map").click();
  await expect(page.locator("#ready-screen")).toBeVisible();
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  const settling = await page.evaluate(async () => {
    const game = window.testGame;
    const pending = game.pendingStart;
    releaseOldResume();
    await oldStart;
    return { track: game.track.id, phase: game.phase, current: pending === game.pendingStart,
      aborted: pending.controller.signal.aborted, source: game.source, disabled: document.getElementById("start-button").disabled };
  });
  expect(settling.track).not.toBe(firstId);
  expect(settling).toMatchObject({ phase: "starting", current: true, aborted: false, source: null, disabled: true });
  await page.waitForFunction(() => testGame.phase === "playing");
  expect(await page.evaluate(() => ({
    track: testGame.track.id, ownBuffer: testGame.source.buffer === testGame.track.buffer,
    offset: testGame.offset, score: testGame.run.score
  }))).toEqual({ track: settling.track, ownBuffer: true, offset: 0, score: 0 });
  expect(await page.pageErrors()).toEqual([]);
});

test("exit during the first count-in asks before discarding the track", async ({ page }) => {
  await openGame(page);
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await page.locator("#back-button").click();
  const dialog = page.getByRole("dialog", { name: "Leave this track?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Stay" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#start-button")).toHaveText("Start");
  expect(await page.evaluate(() => [testGame.phase, testGame.offset, testGame.source, testGame.pendingStart]))
    .toEqual(["ready", 0, null, null]);
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toHaveText("4");
  await page.locator("#back-button").click();
  await dialog.getByRole("button", { name: "Leave track" }).click();
  await expect(page.locator("#play-map")).toBeFocused();
  await expect(page).not.toHaveURL(/#play$/);
  expect(await page.evaluate(() => [testGame.track, testGame.source])).toEqual([null, null]);
});

for (const native of [false, true]) {
  const control = native ? "Android Back bridge" : "browser history Back";
  test(control + " pauses, asks, and cancels without losing the playback position", async ({ page, baseURL }, info) => {
    let url = "./";
    if (native) {
      await page.setViewportSize({ width: 640, height: 320 });
      await page.addInitScript(() => localStorage.setItem("pulsewake-language", "ru"));
      // Exercise the WebView origin and its JS entry points with the same packaged assets.
      url = "https://appassets.androidplatform.net/index.html";
      await page.route("https://appassets.androidplatform.net/**", async route => {
        const { pathname, search } = new URL(route.request().url());
        const response = await route.fetch({ url: new URL(pathname + search, baseURL).href });
        await route.fulfill({ response });
      });
    }
    await openGame(page, false, url);
    const historyLength = await page.evaluate(() => history.length);
    await page.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start;
      window.songOffsets = [];
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.buffer === testGame.track?.buffer) songOffsets.push(args[1]);
        return start.apply(this, args);
      };
    });
    async function back() {
      if (native) expect(await page.evaluate(() => window.pulsewakeBack())).toBe(true);
      else await page.evaluate(() => history.back());
    }
    await begin(page);
    await page.waitForFunction(() => testGame.playedTime() > .35);
    await back();
    await expect(page.locator("#pause-exit")).toBeVisible();
    const offset = await page.evaluate(() => testGame.offset);
    expect(offset).toBeGreaterThan(0);
    await back();
    const dialog = page.getByRole("dialog", { name: native ? "Выйти из трека?" : "Leave this track?" });
    const stay = dialog.getByRole("button", { name: native ? "Остаться" : "Stay" });
    await expect(stay).toBeFocused();
    await expect(stay).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator("#confirm-exit")).toBeInViewport({ ratio: 1 });
    if (native) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event("pulsewake-pause"));
        window.dispatchEvent(new Event("pulsewake-resume"));
      });
      await page.screenshot({ path: info.outputPath("exit-prompt-ru.jpg"), type: "jpeg", quality: 90 });
    }
    await back();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#play$/);
    expect(await page.evaluate(() => [testGame.phase, testGame.offset, testGame.source, history.length]))
      .toEqual(["paused", offset, null, historyLength]);

    await page.locator("#start-button").click();
    await expect(page.locator("#countdown")).toHaveText("2");
    await page.locator("#back-button").click();
    await stay.click();
    expect(await page.evaluate(() => [testGame.phase, testGame.offset, testGame.source, songOffsets]))
      .toEqual(["paused", offset, null, [0]]);
    await begin(page);
    expect(await page.evaluate(() => songOffsets)).toEqual([0, offset]);
    await page.locator("#back-button").click();
    await dialog.locator("#confirm-exit").click();
    await expect(page.locator("#play-map")).toBeFocused();
    await expect(page).not.toHaveURL(/#play$/);
    expect(await page.evaluate(() => [testGame.track, testGame.source, localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")]))
      .toEqual([null, null, null]);
    expect(await page.pageErrors()).toEqual([]);
  });
}

test.describe("touch video rendering", () => {
  test.use({ hasTouch: true, viewport: { width: 812, height: 375 } });

  test("YouTube keeps the player and hit feedback without continuous ambient passes", async ({ page }) => {
    await openGame(page, true);
    await page.evaluate(() => {
      document.querySelector("#player-host").append(document.createElement("iframe"));
      testGame.countBeforePlay = async () => {};
    });
    await begin(page);
    const metrics = await page.evaluate(() => {
      const game = testGame;
      cancelAnimationFrame(game.animation);
      const field = game.field;
      const frame = document.querySelector("#player-host iframe");
      const filter = () => getComputedStyle(frame).filter;
      const result = { auto: filter(), notes: 0, clears: 0, ambient: 0, flashes: 0 };
      const count = (target, method, key) => {
        const original = target[method].bind(target);
        target[method] = (...args) => { result[key]++; return original(...args); };
      };
      count(field, "drawTargets", "notes");
      count(field.lightContext, "clearRect", "clears");
      count(field.effects, "draw", "ambient");
      count(field, "drawImpact", "flashes");
      let now = performance.now();
      performance.now = () => now;
      field.reset();
      for (let i = 0; i < 120; i++) {
        now += 1000 / 120;
        game.draw(i / 120);
      }
      const idle = { ...result };
      field.illuminate(2, 16);
      game.draw(1);
      const flashes = result.flashes;
      // Once moving notes and a pad's last glow have gone, nothing should
      // be left on the transparent foreground or cleared again on each frame.
      let erases = 0;
      const clear = field.ctx.clearRect.bind(field.ctx);
      field.ctx.clearRect = (...args) => { erases++; clear(...args); };
      const empty = () => field.draw([], 0, 1, game.settings, null, true);
      now += 300;
      empty();
      const afterGlow = erases;
      for (let i = 0; i < 120; i++) {
        now += 1000 / 120;
        empty();
      }
      const transparent = !field.ctx.getImageData(0, 0, field.canvas.width, field.canvas.height).data.some(Boolean);
      const idleErases = erases - afterGlow;
      field.setEffectsMode("full");
      const full = filter();
      field.setEffectsMode("low");
      game.run.combo = 1;
      game.updateCombo();
      game.feedback("Perfect", "#ffa9dc", "Early · 35 ms");
      const canvas = field.canvas.getBoundingClientRect();
      const offsets = ["combo", "judgement", "judgement-detail"].map(id => {
        const rect = document.getElementById(id).getBoundingClientRect();
        return Math.abs((rect.left + rect.right - canvas.left - canvas.right) / 2);
      });
      return { idle, flashes, afterGlow, idleErases, transparent, full, low: filter(),
        mounted: frame.isConnected, offset: Math.max(...offsets) };
    });
    expect(metrics.offset).toBeLessThan(1);
    expect(metrics.idle).toEqual({ auto: "none", notes: 120, clears: 0, ambient: 0, flashes: 0 });
    expect(metrics.flashes).toBeGreaterThan(0);
    expect(metrics).toMatchObject({ afterGlow: 1, idleErases: 0, transparent: true });
    expect(metrics.full).toContain("blur");
    expect(metrics.low).toBe("none");
    expect(metrics.mounted).toBe(true);
  });
});
