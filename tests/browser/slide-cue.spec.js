import { test, expect } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test.use({ viewport: { width: 812, height: 375 }, hasTouch: true, locale: "ru-RU" });

for (const [from, to, mode] of [[2, 3, "full"], [1, 0, "low"]]) {
  test("the " + mode + " slide uses a continuous ribbon before and during the turn", async ({ page }, info) => {
    const path = [{ time: 1, lane: from }, { time: 2.2, lane: to }];
    await openAttempt(page, { notes: [{ ...path[0], path }] });
    const frames = await page.evaluate(({ from, to, mode }) => {
      const game = window.attempt;
      const field = game.field;
      field.setEffectsMode(mode);
      function inspect(time, active) {
        game.draw(time);
        const { width, height } = field.canvas;
        const pixels = field.ctx.getImageData(0, 0, width, height).data;
        function pixel(x, y) {
          const i = 4 * (Math.round(y * height / field.height) * width + Math.round(x * width / field.width));
          return Array.from(pixels.slice(i, i + 4));
        }
        // Sample the centre of the coloured band, clear of the contact glow and both end caps.
        const head = active ? time : 1;
        const band = [];
        for (let step = 50; step <= 80; step++) {
          const t = head + (2.2 - head) * step / 100;
          const y = field.noteY(t);
          band.push(pixel(field.x(from + (to - from) * (t - 1) / 1.2, y), y));
        }
        // The foreground just above the receiving ring should remain unobstructed.
        const labelY = field.strike - field.targetRadius * .58 - Math.max(8, Math.min(14, field.targetRadius * .26));
        return { band, destinationAlpha: pixel(field.x(to), labelY)[3] };
      }
      driver.advance(750);
      const approaching = inspect(.75, false);
      driver.advance(1000);
      driver.send(driver.pointer("pointerdown", from, 17));
      driver.advance(1100);
      const held = inspect(1.1, true);
      return { approaching, held };
    }, { from, to, mode });
    for (const { band, destinationAlpha } of Object.values(frames)) {
      expect.soft(destinationAlpha).toBeLessThan(64);
      // The interior has one fill. A chevron introduces a second colour.
      for (const channel of [0, 1, 2, 3]) {
        const values = band.map(pixel => pixel[channel]);
        expect.soft(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(3);
      }
      expect(band[0][3]).toBeGreaterThan(100);
    }
    expect(frames.held.band[0][3]).toBeGreaterThan(frames.approaching.band[0][3]);
    await page.screenshot({ path: info.outputPath("ribbon-" + mode + ".jpg"), type: "jpeg", quality: 90 });
    await page.evaluate(to => {
      driver.advance(2140);
      driver.send(driver.pointer("pointermove", to, 17));
      driver.advance(2200);
      driver.send(driver.pointer("pointerup", to, 17));
    }, to);
    expect(await page.evaluate(() => driver.state())).toMatchObject({ perfect: 1, misses: 0 });
  });
}
