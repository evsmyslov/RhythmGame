import { test, expect } from "@playwright/test";
import { beginLog, checkLog } from "../fixtures/attempt-log.js";
import { matchesCompletion } from "../../leaderboard/offline/replay.js";
import { catalog } from "../../dist/catalog.js";
import { measureFingerDemand } from "../fixtures/finger-demand.js";
import { openAttempt } from "../fixtures/pointer-attempt.js";

// Captured from the full touch sequence, including every successful hold tick.
// Glass Ferry's keyboard baseline separately leaves one miss and one Good.
const perfectRuns = {
  "glass-ferry": { score: 44260, maxCombo: 86 },
  "copper-wire": { score: 114510, maxCombo: 121 },
  "night-market": { score: 192020, maxCombo: 182 },
  "red-shift": { score: 305790, maxCombo: 266 },
  "ion-storm": { score: 460800, maxCombo: 383 }
};

// Runs inside the page. Release a selected slide like a short tap to compare
// attempts with identical pointerdown times, lanes and frame schedules.
function playTouches(earlyRelease = -1) {
  const { track } = window.attempt;
  const driver = window.driver;
  const events = [];
  for (const [note, head] of track.notes.entries()) {
    events.push({ type: "pointerdown", time: head.time, lane: head.lane, note });
    if (note === earlyRelease) {
      events.push({ type: "pointerup", time: head.time + .020, lane: head.lane, note });
      continue;
    }
    let previous = head;
    for (const point of head.path?.slice(1) ?? []) {
      const steps = Math.ceil((point.time - previous.time) / .025);
      for (let i = 1; i < steps; i++) {
        const fraction = i / steps;
        events.push({ type: "pointermove", note, time: previous.time + (point.time - previous.time) * fraction,
          lane: previous.lane + (point.lane - previous.lane) * fraction });
      }
      events.push({ type: "pointermove", time: point.time, lane: point.lane, note });
      previous = point;
    }
    // Keep both members of a tap chord down for a nonzero interval.
    events.push({ type: "pointerup", time: previous.time + (head.path ? 0 : .020), lane: previous.lane, note });
  }
  const order = { pointermove: 0, pointerup: 1, pointerdown: 2 };
  events.sort((a, b) => a.time - b.time || order[a.type] - order[b.type]);
  const fingers = [{ id: 1, lane: 0, note: null }, { id: 2, lane: 3, note: null }];
  let peak = 0;
  for (const { time, type, lane, note } of events) {
    driver.advance(time * 1000);
    const finger = type === "pointerdown"
      ? fingers.filter(f => f.note === null).sort((a, b) => Math.abs(a.lane - lane) - Math.abs(b.lane - lane))[0]
      : fingers.find(f => f.note === note);
    if (!finger) throw Error(`No available pointer for ${type}, note ${note}, at ${time}s`);
    driver.send(driver.pointer(type, lane, finger.id));
    finger.lane = lane;
    finger.note = type === "pointerup" ? null : note;
    peak = Math.max(peak, window.attempt.pointers.size);
  }
  driver.advance((track.duration + .1) * 1000);
  return { id: track.id, peak, extraTaps: window.attempt.run.extraTaps, ...driver.state() };
}

for (const map of catalog) {
  test(`PW-022 plays ${map.title} with at most two touch pointers`, async ({ page }) => {
    await openAttempt(page, { mapTitle: map.title });
    await beginLog(page);
    const report = await page.evaluate(playTouches);
    await checkLog(page, true);
    expect(report).toMatchObject({ id: map.id, phase: "finished", extraTaps: 0, perfect: map.notes.length,
      misses: 0, good: 0, accuracy: 1 });
    expect(report).toMatchObject(perfectRuns[map.id]);
    expect(report.peak).toBeGreaterThanOrEqual(measureFingerDemand(map.notes, { id: map.id }).peak);
    expect(report.peak).toBeLessThanOrEqual(2);
    console.log("PW-022 touch replay", JSON.stringify(report));
    expect(await page.pageErrors()).toEqual([]);
  });
}

test("PW-052 preserves Ion Storm under uneven frame intervals", async ({ page }) => {
  await openAttempt(page, { mapTitle: "Ion Storm" });
  await beginLog(page);
  await page.evaluate(() => {
    const { driver, attempt } = window;
    const advance = driver.advance;
    let seed = 52, next = 10;
    // Vary the virtual media sample itself, not just the wall time of delivery.
    driver.advance = toMs => {
      while (next <= toMs) {
        advance(next, false);
        attempt.tick(performance.now());
        cancelAnimationFrame(attempt.animation);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        next += 8 + 17 * seed / 2 ** 32;
      }
      advance(toMs, false);
    };
  });
  const report = await page.evaluate(playTouches);
  expect(report).toMatchObject({ phase: "finished", ...perfectRuns["ion-storm"] });
  await checkLog(page, true);
});

for (const fps of [30, 60, 120]) {
  test(`PW-052 identical press diagnostics can hide a broken slide at ${fps} FPS`, async ({ page }) => {
    const map = catalog.find(map => map.id === "glass-ferry");
    const firstSlide = map.notes.findIndex(note => note.path);
    expect(firstSlide).toBeGreaterThanOrEqual(0);
    const play = async earlyRelease => {
      await openAttempt(page, { mapTitle: map.title, fps });
      await beginLog(page);
      const report = await page.evaluate(playTouches, earlyRelease);
      const { json, claimed } = await checkLog(page);
      const csv = await page.evaluate(() => window.attempt.inputTiming.report().csv);
      expect(csv.split("\n")).toHaveLength(map.notes.length + 1);
      expect(report).toMatchObject({ phase: "finished", extraTaps: 0 });
      return { report, csv, json, claimed };
    };
    const held = await play(-1);
    const dropped = await play(firstSlide);
    expect(held.report).toMatchObject({ ...perfectRuns[map.id], misses: 0 });
    expect(dropped.report).toMatchObject({ score: 41406, maxCombo: 76, misses: 1 });
    expect(dropped.csv).toEqual(held.csv);
    expect(matchesCompletion(dropped.json, held.claimed)).toBe(false);
    expect(matchesCompletion(held.json, dropped.claimed)).toBe(false);
    expect(await page.pageErrors()).toEqual([]);
  });
}

test.describe("dense touch charts", () => {
  test.use({ hasTouch: true, locale: "ru-RU", viewport: { width: 812, height: 375 } });

  for (const [width, height, inset = 0] of [[568, 273], [568, 320], [812, 375], [852, 393, 59], [1280, 720]]) {
    test(`Ion Storm HUD stays centred and clear of the lane entry at ${width} × ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAttempt(page, { mapTitle: "Ion Storm" });
      const frames = await page.evaluate(async inset => {
        await document.fonts.ready;
        const game = window.attempt;
        document.querySelector(".game-layout").style.setProperty("--safe-left", inset + "px");
        const first = game.notes[0];
        driver.advance(first.time * 1000 - 35);
        driver.tap(first.lane);
        const stage = game.field.canvas.getBoundingClientRect();
        const middle = (stage.right + stage.left) / 2;
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const toolbar = [".scorebar", ".health-hud", ".progress", ".game-actions"].map(bounds);
        const samples = [];
        for (const count of [1, 100, 1000]) {
          game.run.combo = count;
          game.updateCombo();
          for (const fraction of [0, .1, .2, .42, .64, 1]) {
            for (const animation of [game.comboAnimation, game.feedbackAnimation]) {
              if (!animation) continue;
              animation.pause();
              animation.currentTime = fraction * animation.effect.getTiming().duration;
            }
            const row = bounds("#judgement-message");
            const combo = bounds("#combo");
            const detail = bounds("#judgement-detail");
            const label = bounds("#judgement");
            samples.push({
              offset: Math.max(...[row, combo].map(r => Math.abs(middle - (r.left + r.right) / 2))),
              gap: Math.min(detail.left - label.right, combo.top - row.bottom,
                stage.top + game.field.spawn - combo.bottom),
              centre: (combo.top + combo.bottom) / 2 - stage.top,
              clear: [row, combo].every(r => toolbar.every(t => r.right <= t.left || r.left >= t.right || r.top >= t.bottom))
            });
          }
        }
        return samples;
      }, inset);
      expect(await page.locator("#combo").evaluate(el =>
        ["::before", "::after"].map(side => getComputedStyle(el, side).content)
      )).toEqual(["none", "none"]);
      await expect(page.locator("#judgement")).toHaveText("Идеально");
      await expect(page.locator("#judgement-detail")).toHaveText("−35 мс");
      expect(Math.max(...frames.map(f => f.offset))).toBeLessThan(1);
      expect(Math.min(...frames.map(f => f.gap))).toBeGreaterThan(0);
      expect(frames.every(f => f.clear)).toBe(true);
      const centres = frames.map(f => f.centre);
      expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(1);
      expect(Math.min(...centres)).toBeGreaterThan(Math.min(height * .18, 110));
    });
  }

  test("long feedback clears the score and controls around a landscape cutout", async ({ page }) => {
    await openAttempt(page, { mapTitle: "Ion Storm" });
    const gaps = await page.evaluate(async () => {
      await document.fonts.ready;
      const game = window.attempt;
      document.querySelector(".game-layout").style.setProperty("--safe-left", "44px");
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const obstacles = [".health-hud", ".scorebar", ".progress", ".game-actions"].map(bounds);
      return [["Промах", "", 5], ["Удерживай клавишу", "", 5],
        ["Промах", "Держи до конца", 0]].map(([label, detail, combo]) => {
        game.run.combo = combo;
        game.updateCombo();
        if (label === "Промах") game.showMiss(detail);
        else game.feedback(label, "#ff859c", detail);
        const r = bounds("#judgement-message");
        return Math.min(game.field.spawn - r.bottom, ...obstacles.map(t =>
          Math.max(t.left - r.right, r.left - t.right, r.top - t.bottom)));
      });
    });
    expect(Math.min(...gaps)).toBeGreaterThan(0);
  });
});
