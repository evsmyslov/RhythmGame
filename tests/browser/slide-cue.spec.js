import { test, expect } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test.use({ viewport: { width: 812, height: 375 }, hasTouch: true, locale: "ru-RU" });

// Measure the finished frame, including any light from approaching notes.
function luminance([r, g, b]) {
  const linear = byte => {
    const value = byte / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
}

for (const mode of ["full", "combo", "low"]) {
  test("Glass Ferry approaching the slide tail in " + mode, async ({ page }, info) => {
    if (mode === "low") await page.emulateMedia({ reducedMotion: "reduce" });
    await openAttempt(page, { mapTitle: "Glass Ferry" });
    const state = await page.evaluate(mode => {
      const game = window.attempt;
      const field = game.field;
      field.setEffectsMode(mode === "low" ? "low" : "full");
      const note = game.notes.find(note => note.path);
      for (const tap of game.notes.slice(0, game.notes.indexOf(note))) {
        driver.advance(tap.time * 1000);
        driver.tap(tap.lane);
      }
      driver.advance(note.time * 1000);
      driver.send(driver.pointer("pointerdown", note.lane, 17));
      const tail = note.path.at(-1);
      const time = tail.time - .080;
      if (mode === "combo") {
        driver.advance(time * 1000 - 90);
        // Compare the same note under the strongest existing visual burst.
        field.celebrate(tail.lane, 100, 4);
      }
      driver.advance(time * 1000);
      game.draw(time);
      const headLane = note.lane + (tail.lane - note.lane) * (time - note.time) / (tail.time - note.time);
      const tailY = field.noteY(tail.time);
      // Sample the real foreground canvas at the destination ring, outside the note head.
      const size = Math.min(14, Math.max(8, field.targetRadius * .26));
      const sample = dx => {
        const x = field.x(tail.lane) + dx * size;
        const y = field.strike - field.targetRadius * .58 - 1.07 * size;
        return Array.from(field.ctx.getImageData(Math.round(x * field.canvas.width / field.width),
          Math.round(y * field.canvas.height / field.height), 1, 1).data);
      };
      return { body: sample(-.98), arrow: sample(0), checkpoint: game.slide.checkpoint, ribbonArrows: field.ribbonArrows.length, low: field.lowEffects,
        length: Math.hypot(field.x(tail.lane, tailY) - field.x(headLane), tailY - field.strike) };
    }, mode);
    expect(state.low).toBe(mode === "low");
    expect(state.ribbonArrows).toBe(0);
    expect(state.body[3]).toBe(255);
    expect(state.arrow[3]).toBe(255);
    expect((luminance(state.arrow) + .05) / (luminance(state.body) + .05)).toBeGreaterThanOrEqual(4.5);
    expect(state.checkpoint).toBe(1);
    expect(state.length).toBeLessThan(37);
    await page.screenshot({ path: info.outputPath("glass-ferry-" + mode + ".jpg"), type: "jpeg", quality: 92 });
  });
}

test("cue follows accepted changes of lane, including a straight hold in between", async ({ page }) => {
  const path = [{ time: .5, lane: 0 }, { time: 1, lane: 2 }, { time: 1.4, lane: 2 }, { time: 1.9, lane: 1 }];
  await openAttempt(page, { notes: [{ ...path[0], path }] });
  const report = await page.evaluate(() => {
    const game = window.attempt;
    const cues = [];
    const paint = game.field.drawSlideDestination.bind(game.field);
    game.field.drawSlideDestination = (lane, direction) => { cues.push([lane, direction]); paint(lane, direction); };
    function snapshot(time) {
      driver.advance(time);
      cues.length = 0;
      game.draw(time / 1000);
      return cues.slice();
    }
    const before = snapshot(500);
    driver.send(driver.pointer("pointerdown", 0, 17));
    const right = snapshot(790);
    driver.advance(950);
    driver.send(driver.pointer("pointermove", 2, 17));
    const straight = snapshot(1100);
    const left = snapshot(1430);
    driver.advance(1870);
    driver.send(driver.pointer("pointermove", 1, 17));
    const acquired = snapshot(1885);
    driver.send(driver.pointer("pointerup", 1, 17));
    const ended = snapshot(2000);
    return { before, right, straight, left, acquired, ended, state: driver.state() };
  });
  expect(report).toMatchObject({ before: [], right: [[2, 1]], straight: [], left: [[1, -1]], acquired: [], ended: [],
    state: { perfect: 1, misses: 0 } });
});

test("a distant checkpoint enters the visible approach and the cue clears on pause", async ({ page }) => {
  const path = [{ time: .5, lane: 3 }, { time: 3.5, lane: 0 }];
  await openAttempt(page, { notes: [{ ...path[0], path }], duration: 4 });
  const report = await page.evaluate(() => {
    const game = window.attempt;
    let painted = null;
    const paint = game.field.drawSlideDestination.bind(game.field);
    game.field.drawSlideDestination = (lane, direction) => { painted = [lane, direction]; paint(lane, direction); };
    driver.advance(500);
    driver.send(driver.pointer("pointerdown", 3, 17));
    driver.advance(800);
    const distant = painted;
    driver.advance(2000);
    const approaching = painted;
    painted = null;
    game.pause(false);
    game.draw(2);
    return { distant, approaching, paused: painted, phase: game.phase };
  });
  expect(report).toEqual({ distant: null, approaching: [0, -1], paused: null, phase: "paused" });
});
