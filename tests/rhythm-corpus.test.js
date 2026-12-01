import assert from "node:assert/strict";
import test from "node:test";
import { sampleRate } from "./fixtures/click-track.js";
import { rhythmScores, renderRhythmScore } from "./fixtures/rhythm-corpus.js";
import { matchFrames } from "./fixtures/onset-metrics.js";

function render(id) {
  return renderRhythmScore(rhythmScores.find(score => score.id === id));
}

test("metrical beats, syncopated attacks and the first PCM sample are independently observable", () => {
  const { beats, onsets, samples } = render("syncopated-120");
  assert.deepEqual(beats.slice(0, 4), [6000, 14000, 22000, 30000]);
  assert.deepEqual(onsets.slice(0, 5).map(event => event.frame), [6000, 12000, 18000, 24000, 34000]);
  assert.equal(onsets.length, 20);
  assert.equal(onsets.filter(onset => onset.voice === "K").length, 4);
  for (const { frame } of onsets) {
    assert.equal(samples[frame - 1], 0);
    assert.ok(samples[frame] > .3);
  }
});

test("tempo boundaries, rests and metric ambiguity have explicit reference beats", () => {
  const { sections, beats } = render("tempo-96-160");
  assert.deepEqual(sections, [{ start: 6000, end: 166000, bpm: 96 }, { start: 166000, end: 262000, bpm: 160 }]);
  assert.deepEqual(beats.slice(15, 18), [156000, 166000, 172000]);
  const rests = render("rests-102");
  assert.ok(rests.samples.subarray(rests.beats[4], rests.beats[8]).every(value => value === 0));
  const half = render("half-time-160");
  const double = render("double-time-80");
  assert.equal(half.onsets.length * 2, half.beats.length);
  assert.equal(double.onsets.length, double.beats.length * 2);
  const silence = render("silence");
  assert.deepEqual(silence.onsets, []);
  assert.ok(silence.samples.every(value => value === 0));
});

test("50 ms matching includes the boundary, rejects the next sample and never reuses a detection", () => {
  const tolerance = sampleRate * .05;
  assert.deepEqual(matchFrames([1000, 3000, 5000], [200, 3800, 5801], tolerance),
    { hit: 2, extra: 1, missed: 1, precision: 2 / 3, recall: 2 / 3, f1: 2 / 3 });
  assert.equal(matchFrames([1000, 2100], [1700], tolerance).hit, 1);
  assert.equal(matchFrames([1000], [990, 1040], tolerance).extra, 1);
  assert.equal(matchFrames([], [], tolerance).f1, null);
  assert.equal(matchFrames([], [1000], tolerance).f1, 0);
});
