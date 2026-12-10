import assert from "node:assert/strict";
import test from "node:test";
import { easyPatternVariants } from "./experiments/easy-patterns.js";

function path(time, lane, endLane) {
  return { time, lane, path: [{ time, lane }, { time: time + .5, lane: endLane }] };
}

test("the spacing study includes the exact tail boundary and changes only the rejected paths", () => {
  const notes = [path(0, 1, 1), path(7.699, 2, 3), path(7.7, 3, 2), { time: 8.4, lane: 0 }];
  const original = structuredClone(notes);
  const { spaced } = easyPatternVariants(notes);
  assert.deepEqual(spaced, [notes[0], { time: 7.699, lane: 2 }, notes[2], notes[3]]);
  assert.deepEqual(notes, original);
});

test("RMS pairs compare gestures of the same kind, keep earlier ties and the odd gesture", () => {
  const returning = path(1, 0, 1);
  returning.path.push({ time: 1.8, lane: 0 });
  const notes = [returning, path(2, 2, 2), path(3, 1, 2), path(4, 1, 1), path(5, 2, 3)];
  const { paired } = easyPatternVariants(notes, [.1, .4, .2, .4, .05]);
  assert.deepEqual(paired, [{ time: 1, lane: 0 }, notes[1], notes[2], { time: 4, lane: 1 }, notes[4]]);
  assert.deepEqual(easyPatternVariants([], []), { spaced: [], paired: [] });
  assert.throws(() => easyPatternVariants(notes, []), /one nonnegative RMS/);
});
