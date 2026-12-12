import { test, expect } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

for (const fps of [30, 60, 120]) {
  test("blind four-lane tapping fails Ion Storm at " + fps + " FPS without writing a best", async ({ page }, info) => {
    await page.setViewportSize({ width: 812, height: 375 });
    await openAttempt(page, { fps, mapTitle: "Ion Storm" });
    const report = await page.evaluate(() => {
      const d = window.driver;
      for (let ms = 0; ms < 10000 && attempt.phase === "playing"; ms += 120) {
        d.advance(ms);
        for (let lane = 0; lane < 4; lane++) d.send(d.pointer("pointerdown", lane));
        d.advance(ms + 45);
        for (let lane = 0; lane < 4; lane++) d.send(d.pointer("pointerup", lane));
      }
      const end = d.state();
      d.tap(0);
      d.advance(11000);
      return { end, after: d.state(), extra: attempt.run.extraTaps, best: localStorage.getItem("ritm-best-v1:ion-storm-v2:5") };
    });
    expect(report.end).toMatchObject({ phase: "failed", health: 0 });
    expect(report.after).toEqual(report.end);
    expect(report.extra).toBeGreaterThan(0);
    expect(report.best).toBeNull();
    await expect(page.locator("#result-hits")).toContainText("Extra taps " + report.extra);
    await expect(page.locator("#result-record")).toBeHidden();
    if (fps === 60) await page.screenshot({ path: info.outputPath("extra-taps.png") });
  });
}

test("one empty tap is free, a real chord does not reset a burst and repeat keydowns are ignored", async ({ page }) => {
  await openAttempt(page, { notes: [{ time: .5, lane: 1 }, { time: .5, lane: 2 }, { time: 2, lane: 0 }] });
  const r = await page.evaluate(() => {
    driver.advance(500);
    driver.tap(0);
    const single = driver.state();
    driver.send(driver.pointer("pointerdown", 1));
    driver.send(driver.pointer("pointerdown", 2));
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", repeat: true }));
    const chord = driver.state();
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK" }));
    document.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyK" }));
    return { single, chord, burst: driver.state(), extra: attempt.run.extraTaps };
  });
  expect(r.single).toMatchObject({ health: 100, score: 0, misses: 0 });
  expect(r.chord).toMatchObject({ health: 100, score: 2012, perfect: 2, combo: 2, accuracy: 1 });
  expect(r.burst).toEqual({ ...r.chord, health: 94 });
  expect(r.extra).toBe(1);
  await expect(page.locator("#judgement")).toHaveText("Miss");
  await expect(page.locator("#judgement-detail")).toBeEmpty();
});

test("a late input after an automatic miss is protected once, even on skipped frames", async ({ page }) => {
  await openAttempt(page, { notes: [{ time: .5, lane: 0 }, { time: 2, lane: 1 }] });
  const r = await page.evaluate(() => {
    driver.advance(600);
    driver.tap(2);
    driver.advance(780, false);
    driver.tap(0);
    const late = driver.state();
    driver.tap(0);
    return { late, extra: driver.state() };
  });
  expect(r.late.misses).toBe(1);
  expect(r.late.health).toBeGreaterThan(87);
  expect(r.extra).toEqual({ ...r.late, health: r.late.health - 6 });
});

test("a slide allows handoff and its tail, while spamming outside the path costs health", async ({ page }) => {
  const path = [{ time: .5, lane: 0 }, { time: 1.5, lane: 1 }];
  await openAttempt(page, { notes: [{ ...path[0], path }, { time: 2.5, lane: 3 }] });
  const r = await page.evaluate(() => {
    const send = (type, lane, id) => driver.send(driver.pointer(type, lane, id));
    driver.advance(500);
    send("pointerdown", 0, 17);
    driver.advance(1250);
    driver.tap(3);
    send("pointerdown", 1, 21);
    send("pointerup", 0, 17);
    const handoff = attempt.run.extraTaps;
    driver.tap(3);
    driver.advance(1500, false);
    send("pointerdown", 1, 22);
    return { handoff, total: attempt.run.extraTaps, state: driver.state() };
  });
  expect(r.handoff).toBe(0);
  expect(r.total).toBe(1);
  expect(r.state).toMatchObject({ perfect: 1, score: 1450, misses: 0 });
});

test("buffering interrupts a burst and ignores input without draining HP", async ({ page }) => {
  await openAttempt(page, { stream: true, notes: [{ time: .5, lane: 0 }, { time: 2, lane: 1 }] });
  const r = await page.evaluate(() => {
    const d = window.driver;
    d.media.time = .5;
    d.advance(500);
    d.tap(0);
    d.tap(1);
    d.media.state = "buffering";
    d.advance(600);
    for (let i = 0; i < 20; i++) d.tap(2);
    d.media.state = "playing";
    d.tap(3);
    const before = d.state();
    d.tap(1);
    return { before, after: d.state() };
  });
  expect(r.before).toMatchObject({ perfect: 1, health: 100 });
  expect(r.after).toEqual({ ...r.before, health: 94 });
});

test("pause ends a burst, retry resets its counter, and training stays penalty-free", async ({ page }) => {
  await openAttempt(page, { notes: [{ time: .5, lane: 1 }, { time: 2, lane: 0 }] });
  const report = await page.evaluate(async () => {
    driver.advance(500);
    driver.tap(1);
    driver.tap(2);
    driver.tap(2);
    const before = driver.state();
    attempt.pause(false);
    driver.tap(2);
    await attempt.start();
    cancelAnimationFrame(attempt.animation);
    driver.tap(2);
    const resumed = driver.state();
    const total = attempt.run.extraTaps;
    attempt.pause(false);
    await attempt.start(true);
    cancelAnimationFrame(attempt.animation);
    driver.tap(2);
    return { before, resumed, total, retry: driver.state(), reset: attempt.run.extraTaps };
  });
  expect(report.before.health).toBe(94);
  expect(report.resumed).toEqual(report.before);
  expect(report.total).toBe(1);
  expect(report.retry).toMatchObject({ health: 100, score: 0, phase: "playing" });
  expect(report.reset).toBe(0);
  await openAttempt(page, { practice: true });
  expect(await page.evaluate(() => {
    driver.advance(3200);
    for (let i = 0; i < 30; i++) driver.tap(3);
    return [attempt.phase, attempt.run.extraTaps];
  })).toEqual(["playing", 0]);
});

test.describe("Russian feedback", () => {
  test.use({ hasTouch: true, locale: "ru-RU", viewport: { width: 568, height: 320 } });

  test("hits keep their grades and misses show one prominent label without HP loss values", async ({ page }, info) => {
    const path = [{ time: 5, lane: 0 }, { time: 6, lane: 1 }];
    await openAttempt(page, { duration: 7, notes: [
      { time: .5, lane: 1 }, { time: 1.5, lane: 2 }, { time: 1.8, lane: 0 },
      { time: 3.5, lane: 3 }, { ...path[0], path }
    ] });
    async function check(ms, lane, label, detail, file) {
      const cue = await page.evaluate(({ ms, lane }) => {
        driver.advance(ms);
        if (lane !== null) driver.tap(lane);
        for (const animation of [attempt.feedbackAnimation, attempt.comboAnimation]) {
          if (!animation) continue;
          animation.pause();
          animation.currentTime = 110;
        }
        return ["judgement", "judgement-detail"].map(id => document.getElementById(id).textContent);
      }, { ms, lane });
      expect(cue).toEqual([label, detail]);
      const size = await page.locator("#judgement").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      if (label === "Промах") expect(size).toBeGreaterThanOrEqual(22);
      await page.screenshot({ path: info.outputPath(file + ".png") });
    }
    await check(468, 1, "Идеально", "−32 мс", "perfect");
    await check(1620, 2, "Хорошо", "+120 мс", "good");
    // Automatic miss while the Good animation is still active.
    await check(2100, null, "Промах", "", "miss");
    await check(3460, 2, "Не та дорожка", "", "wrong-lane");
    await check(3500, 1, "Промах", "", "penalty");
    await page.evaluate(() => {
      driver.tap(3);
      driver.advance(5000);
      driver.tap(0);
    });
    await check(5300, null, "Промах", "Держи до конца", "release");
    expect(await page.evaluate(() => [attempt.run.misses, attempt.run.extraTaps])).toEqual([2, 1]);
  });
});
