import test from "node:test";
import assert from "node:assert/strict";
import { labeledBpm } from "../dist/beat-start.js";

test("video labels require one unambiguous tempo within 40–240 BPM", () => {
  for (const [title, tempo] of [["BPM: 184,3", 184.3], ["Mix (128BPM)",128], ["БПМ 90",90], ["88.5 bpm",88.5]]) {
    assert.equal(labeledBpm(title), tempo);
  }
  for (const title of ["Live 1999", "250 bpm", "10 BPM", "120–140 BPM", "BPM 170 / 85 bpm", "2400 bpm"]) {
    assert.equal(labeledBpm(title), null);
  }
});
