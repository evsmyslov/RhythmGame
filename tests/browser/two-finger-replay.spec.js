import { test, expect } from "@playwright/test";
import { catalog } from "../../dist/catalog.js";
import { measureFingerDemand } from "../fixtures/finger-demand.js";
import { openAttempt } from "../fixtures/pointer-attempt.js";

for (const map of catalog) {
  test(`PW-022 plays ${map.title} with at most two touch pointers`, async ({ page }) => {
    await openAttempt(page, { mapTitle: map.title });
    const report = await page.evaluate(() => {
      const { track } = window.attempt;
      const driver = window.driver;
      const events = [];
      for (const [note, head] of track.notes.entries()) {
        events.push({ type: "pointerdown", time: head.time, lane: head.lane, note });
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
      return { id: track.id, peak, ...driver.state() };
    });
    expect(report).toMatchObject({ id: map.id, phase: "finished", perfect: map.notes.length,
      misses: 0, good: 0, accuracy: 1 });
    expect(report.peak).toBeGreaterThanOrEqual(measureFingerDemand(map.notes, { id: map.id }).peak);
    expect(report.peak).toBeLessThanOrEqual(2);
    console.log("PW-022 touch replay", JSON.stringify(report));
    expect(await page.pageErrors()).toEqual([]);
  });
}

test.describe("dense touch charts", () => {
  test.use({ hasTouch: true, locale: "ru-RU", viewport: { width: 812, height: 375 } });

  for (const width of [568, 812, 1280]) {
    test("centred timing above Ion Storm and independent combo at " + width, async ({ page }) => {
      await page.setViewportSize({ width, height: Math.round(width * .48) });
      await openAttempt(page, { mapTitle: "Ion Storm" });
      await page.evaluate(() => document.fonts.ready);
      const margins = await page.evaluate(() => {
        const game = window.attempt;
        game.run.combo = 100;
        game.updateCombo();
        game.feedback("Идеально", "#ffa9dc", "Рано · 35 мс");
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = 0;
        }
        const bounds = id => document.getElementById(id).getBoundingClientRect();
        const stage = game.field.canvas.getBoundingClientRect();
        const combo = bounds("combo");
        const label = bounds("judgement");
        const detail = bounds("judgement-detail");
        const middle = (stage.right + stage.left) / 2;
        return {
          offset: Math.max(...[label, detail].map(r => Math.abs(middle - (r.left + r.right) / 2))),
          gap: Math.min(detail.top - label.bottom, stage.top + game.field.spawn - detail.bottom,
            combo.left - stage.left - game.field.x(3.5, combo.bottom - stage.top), stage.right - combo.right)
        };
      });
      expect(margins.offset).toBeLessThan(1);
      expect(margins.gap).toBeGreaterThanOrEqual(-.1);
    });
  }
});
