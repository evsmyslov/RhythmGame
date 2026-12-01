import { expect, test } from "@playwright/test";
import { openAttempt } from "../fixtures/pointer-attempt.js";

const slide = { time: .5, lane: 0, path: [{ time: .5, lane: 0 }, { time: 1.5, lane: 1 }] };

for (const scenario of ["normal release", "cancel last contact", "second contact on tail", "second contact outside path"]) {
  test(`PW-012 slide tail: ${scenario}`, async ({ page }) => {
    await openAttempt(page, { notes: [slide] });
    const result = await page.evaluate(scenario => {
      const d = window.driver;
      const send = (type, lane, id) => d.send(d.pointer(type, lane, id));
      function snapshot() {
        return { ...d.state(), ids: [...attempt.pointers.keys()], judged: attempt.notes[0].judged,
          active: Boolean(attempt.slide), holding: attempt.slide?.holding ?? false };
      }
      d.advance(500);
      send("pointerdown", 0, 17);
      d.advance(1400);
      send("pointermove", 1, 17);
      const otherLane = { "second contact on tail": 1, "second contact outside path": 3 }[scenario];
      if (otherLane !== undefined) send("pointerdown", otherLane, 23);
      // The end checkpoint is acquired. A normal up may finish up to 55 ms early.
      d.advance(1460);
      const before = snapshot();
      send(scenario === "normal release" ? "pointerup" : "pointercancel", 1, 17);
      const released = snapshot();
      send("pointercancel", 1, 17);
      send("pointerup", 1, 17);
      const duplicate = snapshot();
      d.advance(1610);
      const afterTail = snapshot();
      d.advance(1700);
      const decided = snapshot();
      if (otherLane !== undefined) send("pointerup", otherLane, 23);
      send("pointercancel", 1, 17);
      const cleared = snapshot();
      d.advance(3100);
      return { before, released, duplicate, afterTail, decided, cleared, final: snapshot() };
    }, scenario);
    const { before, released, duplicate, afterTail, decided, cleared, final } = result;
    const heldTail = scenario === "second contact on tail";
    const two = heldTail || scenario === "second contact outside path";
    const fails = scenario === "cancel last contact" || scenario === "second contact outside path";
    expect(before).toMatchObject({ ids: two ? [17, 23] : [17], active: true, holding: true,
      judged: false, score: 0, combo: 5, misses: 0 });
    expect(released.ids).toEqual(two ? [23] : []);
    expect(duplicate).toEqual(released);
    if (scenario === "normal release") {
      expect(released).toMatchObject({ active: false, judged: true, score: 1450, combo: 6, perfect: 1, health: 100 });
    } else {
      expect(released).toMatchObject({ active: true, holding: heldTail, judged: false, score: before.score,
        combo: before.combo, health: before.health, accuracy: before.accuracy, misses: before.misses });
    }
    if (fails) {
      expect(afterTail).toMatchObject({ active: true, judged: false, misses: 0, combo: 5 });
      expect(decided.health).toBeCloseTo(afterTail.health - 12.5, 8);
    } else {
      expect(afterTail).toMatchObject({ active: false, judged: true, perfect: 1, ids: two ? [23] : [] });
    }
    expect(cleared).toEqual({ ...decided, ids: [] });
    expect(final).toMatchObject({ phase: "finished", ids: [], active: false, judged: true,
      score: fails ? 0 : 1450, perfect: fails ? 0 : 1, good: 0, misses: fails ? 1 : 0,
      accuracy: fails ? 0 : 1, maxCombo: fails ? 5 : 6 });
    expect(await page.pageErrors()).toEqual([]);
  });
}

for (const earlyMs of [54, 55, 56]) {
  test(`PW-012 release ${earlyMs} ms before the acquired tail`, async ({ page }) => {
    await openAttempt(page, { notes: [slide] });
    const { immediate, final } = await page.evaluate(earlyMs => {
      const d = window.driver;
      d.advance(500);
      d.send(d.pointer("pointerdown", 0));
      d.advance(1400);
      d.send(d.pointer("pointermove", 1, 1));
      d.advance(1500 - earlyMs);
      d.send(d.pointer("pointerup", 1, 1));
      const immediate = { active: !!attempt.slide, ...d.state() };
      d.advance(3100);
      return { immediate, final: d.state() };
    }, earlyMs);
    const hit = earlyMs <= 55;
    expect(immediate).toMatchObject({ active: !hit, misses: 0, perfect: hit ? 1 : 0 });
    expect(final).toMatchObject({ phase: "finished", good: 0, perfect: hit ? 1 : 0,
      misses: hit ? 0 : 1, score: hit ? 1450 : 0, accuracy: hit ? 1 : 0 });
  });
}

for (const pickupMs of [279, 280, 281]) {
  test(`PW-012 retouch ${pickupMs} ms after resuming a slide`, async ({ page }) => {
    await openAttempt(page, { notes: [slide] });
    const { paused, pickup, final } = await page.evaluate(async pickupMs => {
      const d = window.driver;
      d.advance(500);
      d.send(d.pointer("pointerdown", 0));
      d.advance(1000);
      document.getElementById("pause-button").click();
      const paused = { phase: attempt.phase, ids: attempt.pointers.size, deadline: attempt.slide.resumeUntil };
      // Resume at the saved media position. PW-011 covers elapsed real time in pause and count-in.
      await attempt.start();
      cancelAnimationFrame(attempt.animation);
      d.advance(1000 + pickupMs);
      d.send(d.pointer("pointerdown", 1, 23));
      const pickup = { active: !!attempt.slide, holding: attempt.slide?.holding ?? false, ...d.state() };
      d.advance(1550);
      d.send(d.pointer("pointerup", 1, 23));
      d.advance(3100);
      return { paused, pickup, final: d.state() };
    }, pickupMs);
    const hit = pickupMs <= 280;
    expect(paused).toEqual({ phase: "paused", ids: 0, deadline: 1.28 });
    expect(pickup).toMatchObject({ active: hit, holding: hit, misses: hit ? 0 : 1 });
    expect(final).toMatchObject({ phase: "finished", good: 0, perfect: hit ? 1 : 0,
      misses: hit ? 0 : 1, score: hit ? 1450 : 0, accuracy: hit ? 1 : 0 });
    expect(await page.pageErrors()).toEqual([]);
  });
}
