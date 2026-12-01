import assert from "node:assert/strict";
import test from "node:test";
import { spaceGestures } from "../dist/chart-spacing.js";
import { laneAt } from "../dist/game-field.js";
import { crossing, separated } from "./fixtures/slide-segments.js";
import { inspectChart } from "./fixtures/chart-contacts.js";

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

test("PW-022 distinguishes an interior crossing, independent simultaneous paths and boundary contacts", () => {
  const first = [{ time: 0, lane: 0 }, { time: 1, lane: 1 }, { time: 2, lane: 2 }];
  const flat = [{ time: 0, lane: 1 }, { time: 2, lane: 1 }];
  const ramp = path => ({ ...path[0], path });
  const witness = (kind, time) => ({ first: 0, second: 1, kind, time });
  assert.deepEqual(inspectChart(crossing).contacts, [witness("cross", 2)]);
  const control = inspectChart(separated);
  assert.equal(control.simultaneousPaths, 1);
  assert.deepEqual(control.contacts, []);
  assert.deepEqual(inspectChart([ramp(first), ramp(flat)]).contacts, [witness("cross", 1)]);
  const bounce = [...first.slice(0, 2), { time: 2, lane: 0 }];
  assert.deepEqual(inspectChart([ramp(bounce), ramp(flat)]).contacts, [witness("touch", 1)]);
  assert.deepEqual(inspectChart([ramp(first), ramp(first)]).contacts,
    [{ ...witness("coincident", 0), end: 2 }]);
  assert.deepEqual(inspectChart([ramp(first), flat[0], { time: 1, lane: 1 }]).contacts,
    [{ first: 0, second: 2, kind: "touch", time: 1 }]);
  const endpoint = inspectChart([ramp(first), { time: 2, lane: 2 }]);
  assert.deepEqual(endpoint.contacts, [witness("touch", 2)]);
  assert.equal(endpoint.minRecovery.seconds, 0);
  const later = inspectChart([ramp(first), { time: 2.25, lane: 2 }]);
  assert.deepEqual(later.contacts, []);
  assert.deepEqual(later.minRecovery, { seconds: .25, first: 0, second: 1 });
});
