import assert from "node:assert/strict";
import test from "node:test";
import { chartHandler } from "./fixtures/chart-harness.js";
import { sampleRate } from "./fixtures/click-track.js";
import { matchFrames } from "./fixtures/onset-metrics.js";
import { renderRhythmScore, rhythmScores } from "./fixtures/rhythm-corpus.js";
import { checkChart } from "./fixtures/chart-invariants.js";
import { sparseControls } from "./experiments/sparse-controls.js";

const generate = await chartHandler();
for (const id of ["straight-76", "rests-102"]) {
  test("PW-021 sparse foreground recovers real attacks and leaves the v2 chart intact: " + id, () => {
    const { samples, onsets } = renderRhythmScore(rhythmScores.find(score => score.id === id));
    const truth = onsets.map(onset => onset.frame);
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      const { notes, pulseChart } = generate(samples, sampleRate, difficulty);
      assert.equal(new Set(notes.map(note => note.time)).size, 1);
      assert.ok(pulseChart);
      checkChart(pulseChart.notes, samples.length / sampleRate);
      const detected = [...new Set(pulseChart.notes.map(n => Math.round(n.time * sampleRate)))];
      const { hit, extra, missed } = matchFrames(truth, detected, sampleRate * .05);
      assert.deepEqual([hit, extra, missed], [truth.length, 0, 0]);
    }
  });
}

test("PW-021 no new chart for silence, a single transient, faint click bleed or populated maps", () => {
  for (const { samples, id } of [...sparseControls(), ...rhythmScores
    .filter(score => !["straight-76", "rests-102"].includes(score.id))
    .map(score => ({ id: score.id, ...renderRhythmScore(score) }))]) {
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      assert.equal(generate(samples, sampleRate, difficulty).pulseChart, undefined, id);
    }
  }
});
