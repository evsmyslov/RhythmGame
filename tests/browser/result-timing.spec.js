import { expect, test } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test("summarize accepted heads after calibration, pause and slide completion", async ({ page }) => {
  const slide = [{ time: 1.5, lane: 1 }, { time: 2.1, lane: 2 }];
  const broken = [{ time: 2.5, lane: 0 }, { time: 2.9, lane: 1 }];
  const notes = [
    { time: .5, lane: 0 }, { time: 1, lane: 3 }, { ...slide[0], path: slide },
    { ...broken[0], path: broken }, { time: 3.4, lane: 0 }, { time: 3.4, lane: 3 }, { time: 3.9, lane: 2 }
  ];
  await openAttempt(page, { notes, offsetMs: 32, duration: 4.5 });
  await page.evaluate(() => {
    driver.advance(500 + 32 - .6);
    driver.tap(0);
    driver.advance(1000 + 32 - .4);
    driver.tap(3);
  });
  await page.locator("#pause-button").click();
  await page.locator("#start-button").click();
  await page.evaluate(() => {
    const send = (type, lane) => driver.send(driver.pointer(type, lane, 17));
    driver.advance(1500 + 32 + 120);
    send("pointerdown", 1);
    driver.advance(2100 + 32 - 90);
    send("pointermove", 2);
    driver.advance(2100 + 32 - 40);
    send("pointerup", 2);
    driver.advance(2500 + 32 - 90);
    send("pointerdown", 0);
    driver.advance(2500 + 32 + 30);
    send("pointercancel", 0);
    driver.advance(3400 + 32 + .4);
    driver.tap(0);
    driver.advance(3400 + 32 + .6);
    driver.tap(3);
    driver.tap(3); // A repeated press has no remaining head on this lane.
    driver.advance(4700);
  });
  const counts = page.locator("#result-hit-timing");
  await expect(page.locator("#result-hits")).toHaveText("Hits — 5 of 7");
  await expect(counts.locator("dd")).toHaveText(["1", "2", "2"]);
  expect(await page.evaluate(() => driver.state())).toMatchObject({ phase: "finished", misses: 2, perfect: 4, good: 1 });
  // Skip the replay to its end with zero inputs.
  await page.evaluate(() => { window.attempt.playedTime = () => 4.7; });
  await page.locator("#replay-button").click();
  await expect(page.locator("#result-hits")).toHaveText("Hits — 0 of 7");
  await expect(counts).toBeHidden();
});

test("defeat counts only hits earned before health reaches zero", async ({ page }) => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ time: (i + 1) / 2, lane: i % 4 }));
  await openAttempt(page, { notes, duration: 7 });
  await page.evaluate(() => {
    driver.advance(480);
    driver.tap(0);
    driver.advance(7200);
  });
  await expect(page.locator("#result-title")).toHaveText("Track failed");
  await expect(page.locator("#result-hit-timing dd")).toHaveText(["1", "0", "0"]);
  await expect(page.locator("#result-record")).toBeHidden();
});
