import assert from "node:assert/strict";

export function checkChart(notes, duration) {
  let last = -Infinity;
  const heads = new Set();
  for (const note of notes) {
    assert.ok(note.time >= last && note.time >= 0 && note.time < duration);
    last = note.time;
    const key = [note.time, note.lane].join(":");
    assert.ok(!heads.has(key), "duplicate head " + key);
    heads.add(key);
    if (note.path) {
      assert.deepEqual(note.path[0], { time: note.time, lane: note.lane });
      assert.ok(note.path.length >= 2);
    }
    for (const [i, point] of (note.path || [note]).entries()) {
      assert.ok(Number.isInteger(point.lane) && point.lane >= 0 && point.lane < 4);
      assert.ok(point.time < duration && (!i || point.time > note.path[i - 1].time));
    }
  }
}
