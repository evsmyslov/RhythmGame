import { test, expect } from "@playwright/test";
import { matchesCompletion, replayAttempt } from "../../leaderboard/offline/replay.js";
import { beginLog, checkLog } from "../fixtures/attempt-log.js";
import { openAttempt } from "../fixtures/pointer-attempt.js";

test("PW-052 pause, pickup and cancellation inside the release window survive replay", async ({ page }) => {
  await openAttempt(page, { mapTitle: "Glass Ferry", offsetMs: 37 });
  await beginLog(page);
  await page.evaluate(async () => {
    const { driver: d, attempt: game } = window;
    const send = (type, lane) => d.send(d.pointer(type, lane, 717));
    const advance = (time, frames) => d.advance((time + game.timingOffset) * 1000, frames);
    const firstSlide = game.track.notes.find(n => n.path);
    for (const note of game.track.notes) {
      advance(note.time);
      if (!note.path) {
        d.tap(note.lane);
        continue;
      }
      send("pointerdown", note.lane);
      if (note === firstSlide) {
        advance(note.time + .2);
        game.pause(false);
        await game.start();
        cancelAnimationFrame(game.animation);
        advance(note.time + .3);
        send("pointerdown", note.lane);
        advance(note.time + .44, false); // No rendered frames for 140 ms.
      }
      const tail = note.path.at(-1);
      advance(tail.time - .04);
      send("pointermove", tail.lane);
      send(note === firstSlide ? "pointercancel" : "pointerup", tail.lane);
    }
    advance(game.track.duration + .1);
  });
  const { json, claimed } = await checkLog(page);
  expect(claimed).toMatchObject({ phase: "finished", score: 41406, misses: 1 });
  const log = JSON.parse(json);
  expect(log.offsetMs).toBe(37);
  expect(log.events.filter(([type]) => type === "pause" || type === "resume").map(e => e[0])).toEqual(["pause", "resume"]);
  const cancel = log.events.find(([kind]) => kind === "cancel");
  expect(cancel[2]).toBe(0); // Attempt-local slot, not the original pointer ID.
  cancel[0] = "up";
  expect(replayAttempt(JSON.stringify(log))).toMatchObject({ score: 44260, misses: 0 });
  expect(matchesCompletion(JSON.stringify(log), claimed)).toBe(false);
  for (const key of Object.keys(claimed)) {
    const changed = { ...claimed, [key]: key === "phase" ? "failed" : claimed[key] + 1 };
    expect(matchesCompletion(json, changed), key).toBe(false);
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-052 replays the empty-tap penalty and never confirms a failed attempt", async ({ page }) => {
  await openAttempt(page, { mapTitle: "Glass Ferry", offsetMs: -50 });
  await beginLog(page);
  await page.evaluate(() => {
    const d = window.driver;
    d.advance(3100);
    d.tap(0);
    for (let i = 1; i <= 24 && window.attempt.phase === "playing"; i++) {
      d.advance(3100 + i * 65);
      d.tap(3);
    }
  });
  const { claimed } = await checkLog(page);
  expect(claimed).toMatchObject({ phase: "failed", perfect: 1, misses: 0, health: 0, score: 1000, extraTaps: 17 });
  expect(await page.pageErrors()).toEqual([]);
});
