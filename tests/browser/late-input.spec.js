import { test, expect } from "@playwright/test";

const twoTaps = [{ time: .5, lane: 0 }, { time: 1.5, lane: 1 }];

// Use the game's DOM listeners, frame callback, scoring, finish and CSV writer.
// The test controls delivery order, DOM/media clocks and chart, without sleeping.
async function openAttempt(page, { fps = 60, notes = twoTaps, duration = 3, offsetMs = 0, stream = false } = {}) {
  await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
  await page.goto("./");
  await page.evaluate(async ({ notes, duration, offsetMs }) => {
    const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(url);
    const open = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function (track) {
      window.attempt = this;
      this.countBeforePlay = async () => {};
      this.timingOffset = offsetMs / 1000;
      return open.call(this, { ...track, id: null, songId: "pw-010-test", notes, duration, difficulty: 1 });
    };
  }, { notes, duration, offsetMs });
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.waitForFunction(() => window.attempt?.phase === "ready");
  await page.evaluate(async ({ fps, stream }) => {
    const game = window.attempt;
    const origin = 10000;
    let wallMs = 0;
    let nextFrame = 1;
    performance.now = () => origin + wallMs;
    const media = { state: "playing", time: 0 };
    game.playedTime = () => wallMs / 1000;
    await game.start();
    cancelAnimationFrame(game.animation);
    if (stream) {
      const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/stream-clock.js")).name;
      const { StreamClock } = await import(url);
      game.streamClock = new StreamClock(0, performance.now());
      game.stream = { player: { read: () => media, pause() {} } };
    }

    const controls = document.getElementById("lane-controls");
    function pointer(type, lane, id = lane + 1) {
      const field = game.field;
      const axis = field.inputOrigin + field.hitLeft + (lane + .5) * field.hitLaneWidth;
      const event = new PointerEvent(type, { pointerType: "touch", pointerId: id,
        button: 0, buttons: type === "pointerdown" ? 1 : 0, bubbles: true,
        clientX: field.rotated ? 0 : axis, clientY: field.rotated ? axis : 0 });
      // Chromium's native timestamp origin is real time; both test clocks use the virtual origin.
      Object.defineProperty(event, "timeStamp", { value: performance.now() });
      return event;
    }
    function send(event) { controls.dispatchEvent(event); }
    window.driver = {
      media, pointer, send,
      tap(lane) { send(pointer("pointerdown", lane)); send(pointer("pointerup", lane)); },
      advance(toMs, frames = true) {
        if (toMs < wallMs) throw Error("Virtual clock moved backwards");
        while (nextFrame * 1000 / fps <= toMs) {
          wallMs = nextFrame++ * 1000 / fps;
          if (frames) {
            game.tick(performance.now());
            cancelAnimationFrame(game.animation);
          }
        }
        wallMs = toMs;
      },
      state() {
        const { health, combo, scoringCombo, maxCombo, score, accuracy, misses, good, perfect } = game.run;
        return { phase: game.phase, health, combo, scoringCombo, maxCombo, score, accuracy, misses, good, perfect };
      },
      rows() {
        const lines = game.inputTiming?.report().csv.split("\n") || [];
        const header = lines.shift()?.split(",");
        return lines.map(line => Object.fromEntries(line.split(",").map((s, i) => [header[i], s])));
      }
    };
  }, { fps, stream });
}

for (const fps of [30, 60, 120]) {
  for (const schedule of ["on time", "frame first", "dropped frames"]) {
    test(`PW-010 tap at +230 ms, ${schedule}, ${fps} virtual FPS`, async ({ page }) => {
      await openAttempt(page, { fps });
      const observed = await page.evaluate(schedule => {
        const d = window.driver;
        d.advance(500);
        d.tap(0);
        d.advance(1730);
        const pending = d.pointer("pointerdown", 1);
        if (schedule !== "on time") d.advance(1790, schedule === "frame first");
        const before = d.state();
        d.send(pending);
        const after = d.state();
        const row = d.rows().at(-1);
        d.advance(3050);
        return { before, after, row, result: d.state(), best: localStorage.getItem("ritm-best-v1:pw-010-test:1") };
      }, schedule);
      const hit = schedule === "on time";
      expect(observed.before.misses).toBe(schedule === "frame first" ? 1 : 0);
      expect(observed.row).toMatchObject({ kind: "pointerdown", lane: "1", eventMs: "11730",
        handlerMs: hit ? "11730" : "11790", dispatchMs: hit ? "0" : "60",
        chartSec: hit ? "1.73" : "1.79", recentMissSec: schedule === "frame first" ? "1.5" : "" });
      expect(observed.after).toMatchObject({ phase: "playing", score: hit ? 1662 : 1000,
        misses: hit ? 0 : 1, perfect: 1, good: hit ? 1 : 0, combo: hit ? 2 : 0,
        scoringCombo: hit ? 2 : 0, maxCombo: hit ? 2 : 1, accuracy: hit ? .825 : .5 });
      expect(observed.after.health).toBeCloseTo(hit ? 100 : 86.9, 4);
      expect(observed.result).toEqual({ ...observed.after, phase: "finished" });
      expect(JSON.parse(observed.best)).toEqual({ score: observed.result.score });
      expect(await page.pageErrors()).toEqual([]);
    });
  }
}

test("PW-010 exact Good boundary includes the offset; one millisecond beyond consumes the other chord head", async ({ page }) => {
  const notes = [twoTaps[0], twoTaps[1], { time: 1.5, lane: 2 }];
  await openAttempt(page, { notes, offsetMs: 50 });
  const { state, rows, held } = await page.evaluate(() => {
    const d = window.driver;
    d.advance(550);
    d.tap(0);
    d.advance(1780);
    const first = d.pointer("pointerdown", 1, 21);
    const second = d.pointer("pointerdown", 2, 22);
    d.advance(1800);
    d.send(first);
    d.advance(1801);
    d.send(second);
    return { state: d.state(), rows: d.rows().slice(1), held: Array.from(attempt.pointers.keys()) };
  });
  expect(held).toEqual([21, 22]);
  expect(rows.map(r => [r.lane, r.eventMs, r.dispatchMs])).toEqual([["1", "11780", "20"], ["2", "11780", "21"]]);
  expect(Number(rows[0].chartSec)).toBeCloseTo(1.75);
  expect(Number(rows[1].chartSec)).toBeCloseTo(1.751);
  expect(state).toMatchObject({ perfect: 1, good: 1, misses: 1, score: 1662, maxCombo: 2, combo: 0, accuracy: 1.65 / 3 });
});

test("PW-010 stream gates delivery on the transport sample taken by the handler", async ({ page }) => {
  await openAttempt(page, { stream: true });
  const r = await page.evaluate(() => {
    const d = window.driver;
    d.media.time = .5;
    d.advance(500);
    d.tap(0);
    d.media.time = 1.5;
    d.advance(1500);
    const before = d.state();
    const first = d.pointer("pointerdown", 1, 21);
    d.media.state = "buffering";
    d.advance(1800);
    d.send(first);
    const waiting = d.state();
    const second = d.pointer("pointerdown", 1, 22);
    d.advance(2100);
    d.media.state = "playing";
    d.send(second);
    return { before, waiting, after: d.state(), rows: d.rows().slice(1) };
  });
  expect(r.waiting).toEqual(r.before);
  expect(r.rows[0]).toMatchObject({ dispatchMs: "300", chartSec: "", frameMs: "" });
  expect(r.rows[1]).toMatchObject({ dispatchMs: "300", chartSec: "1.5" });
  expect(r.after).toMatchObject({ score: 2012, perfect: 2, misses: 0, accuracy: 1, combo: 2 });
});

for (const delayed of [false, true]) {
  test(`PW-010 last-chance tap ${delayed ? "delivered after defeat" : "delivered inside window"}`, async ({ page }) => {
    const notes = Array.from({ length: 9 }, (_, i) => ({ time: (i + 1) / 2, lane: i % 4 }));
    await openAttempt(page, { notes, duration: 5 });
    const r = await page.evaluate(delayed => {
      const d = window.driver;
      d.advance(500);
      d.tap(0);
      d.advance(4730);
      const last = d.pointer("pointerdown", 0);
      const before = d.state();
      if (delayed) d.advance(4790);
      const phaseAtDelivery = d.state().phase;
      d.send(last);
      d.advance(5050);
      return { before, phaseAtDelivery, end: d.state(), rows: d.rows().length,
        best: localStorage.getItem("ritm-best-v1:pw-010-test:1") };
    }, delayed);
    expect(r.before).toMatchObject({ phase: "playing", misses: 7 });
    expect(r.before.health).toBeGreaterThan(0);
    expect(r.before.health).toBeLessThan(12.5);
    expect(r.phaseAtDelivery).toBe(delayed ? "failed" : "playing");
    expect(r.end).toMatchObject({ phase: delayed ? "failed" : "finished", score: delayed ? 1000 : 1650,
      misses: delayed ? 8 : 7, combo: delayed ? 0 : 1, accuracy: (delayed ? 1 : 1.65) / 9 });
    expect(r.rows).toBe(delayed ? 1 : 2);
    expect(JSON.parse(r.best)).toEqual(delayed ? null : { score: 1650 });
    if (delayed) expect(r.end.health).toBe(0);
  });
}
test("PW-010 both simultaneous contacts at the same position in time score once across distinct lanes", async ({ page }) => {
  await openAttempt(page, { notes: [twoTaps[1], { time: 1.5, lane: 2 }], offsetMs: -50 });
  const observed = await page.evaluate(() => {
    const d = window.driver;
    d.advance(1450);
    const first = d.pointer("pointerdown", 1, 21);
    const second = d.pointer("pointerdown", 2, 22);
    d.send(second);
    d.send(first);
    return { state: d.state(), rows: d.rows() };
  });
  expect(observed.state).toMatchObject({ perfect: 2, good: 0, misses: 0, combo: 2, score: 2012, accuracy: 1 });
  expect(observed.rows.map(r => [r.lane, r.eventMs, r.chartSec])).toEqual([["2", "11450", "1.5"], ["1", "11450", "1.5"]]);
});

test("PW-010 stale contact can score a different head in the same lane", async ({ page }) => {
  await openAttempt(page, { notes: [...twoTaps, { time: 2, lane: 1 }] });
  const r = await page.evaluate(() => {
    const d = window.driver;
    d.advance(500);
    d.tap(0);
    d.advance(1700);
    const pending = d.pointer("pointerdown", 1);
    d.advance(1800);
    const before = d.state();
    const heads = attempt.notes.map(n => n.judged);
    d.send(pending);
    return { before, heads, after: d.state(), afterHeads: attempt.notes.map(n => n.judged), row: d.rows().at(-1) };
  });
  expect(r.before).toMatchObject({ misses: 1, good: 0, combo: 0 });
  expect(r.heads).toEqual([true, true, false]);
  expect(r.afterHeads).toEqual([true, true, true]);
  expect(r.after).toMatchObject({ misses: 1, good: 1, score: 1650, combo: 1 });
  expect(r.row).toMatchObject({ dispatchMs: "100", recentMissSec: "1.5", chartSec: "1.8" });
});
