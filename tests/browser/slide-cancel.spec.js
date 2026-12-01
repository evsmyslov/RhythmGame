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
