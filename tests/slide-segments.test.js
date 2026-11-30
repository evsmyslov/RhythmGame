import assert from "node:assert/strict";
import test from "node:test";
import { spaceGestures } from "../dist/chart-spacing.js";
import { laneAt } from "../dist/game-field.js";
import { crossing, separated } from "./fixtures/slide-segments.js";

function gapAt([left, right], time) {
  return laneAt(right.path, time) - laneAt(left.path, time);
}

test("PW-022 segment crossing has a known interior witness; overlapping time alone is insufficient", () => {
  // At both ends of the common interval the lanes are distinct. A sign change
  // forces an interior intersection because each fixture path is a single line.
  assert.equal(gapAt(crossing, 1.5), 1.25);
  assert.equal(gapAt(crossing, 2.5), -1.25);
  assert.deepEqual(crossing.map(note => laneAt(note.path, 2)), [1.5, 1.5]);
  assert.ok(gapAt(separated, 1.5) > 0);
  assert.ok(gapAt(separated, 2.5) > 0);
});

test("PW-022 characterizes the current point-based placer on the two-segment counterexample", () => {
  for (const difficulty of [1, 2, 3, 4, 5]) {
    const placed = spaceGestures(crossing, difficulty);
    assert.deepEqual(placed, crossing);
    assert.equal(gapAt(placed, 2), 0);
    assert.deepEqual(spaceGestures(separated, difficulty), separated);
  }
});
