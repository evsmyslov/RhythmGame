import test from "node:test";
import assert from "node:assert/strict";
import { chartHandler } from "./fixtures/chart-harness.js";
import { inspectSignal } from "./fixtures/inspect-signal.js";
import { phraseScore, layeredScore, swappedEnding, shiftedLine } from "./fixtures/phrase-score.js";
import { rememberPhrases } from "./experiments/phrase-memory.js";
import { sparsePlan, preserveSparse } from "./experiments/sparse-phrases.js";

const generate = await chartHandler();

test("PW-023 a return survives thinning without copying the rotated middle phrase", () => {
  const { samples, rate } = phraseScore({ beat: .25 });
  const { attacks, peaks } = inspectSignal(samples);
  const plan = sparsePlan(samples, rate, attacks);
  assert.deepEqual(sparsePlan(samples, rate, attacks), plan);
  for (let level = 1; level <= 5; level++) {
    const { notes } = generate(samples, rate, level);
    const previous = rememberPhrases(notes, samples, rate, level, { peaks, wideUpper: "order" });
    const result = preserveSparse(previous, level, plan);
    assert.deepEqual(preserveSparse(previous, level, plan), result);
    if (level > 2) {
      assert.deepEqual(result, previous);
      continue;
    }
    assert.equal(notes.length, 6);
    assert.equal(previous.changed, 0);
    assert.equal(result.phrases.length, 1);
    assert.equal(result.phrases[0].shared, 2);
    assert.equal(result.changed, level);
    assert.deepEqual(result.notes.slice(0, 4), notes.slice(0, 4));
    assert.deepEqual(result.notes.slice(4), notes.slice(4).map((n, i) => ({ ...n, lane: notes[i].lane })));
  }
});

test("PW-023 use common attack indices even when different notes are missing", () => {
  const times = [1, 1.3, 1.6, 1.9, 3, 3.3, 3.6, 3.9];
  const plan = { times, pairs: [{ i: 0, j: 4, score: .99 }] };
  // First lost slot 1, return lost slot 2. Only 0 and 3 may be copied.
  const notes = [0, 2, 3, 4, 5, 7].map((k, h) => ({ time: times[k], lane: [0, 2, 3, 1, 2, 0][h] }));
  const run = notes => preserveSparse({ notes, changed: 0, phrases: [] }, 2, plan);
  assert.deepEqual(run(notes).notes.map(n => n.lane), [0, 2, 3, 0, 2, 3]);
  const chord = [...notes, { time: 3.9, lane: 3 }];
  assert.equal(run(chord).notes, chord);
  const slide = notes.slice();
  slide[4] = { ...slide[4], path: [notes[4], { time: 4, lane: 3 }] };
  assert.equal(run(slide).notes, slide);
  const conflict = notes.map((n, h) => h === 4 ? { ...n, lane: 0 } : n);
  assert.equal(run(conflict).notes, conflict);
});

test("PW-023 preserve the upper-line checks and reject a uniform pulse", () => {
  for (const { samples, rate } of [swappedEnding(), shiftedLine(16000, true), phraseScore({ notes: [220] })]) {
    const { attacks, peaks } = inspectSignal(samples);
    const { notes } = generate(samples, rate, 2);
    const previous = rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper: "order" });
    assert.deepEqual(preserveSparse(previous, 2, sparsePlan(samples, rate, attacks)), previous);
  }
});

test("PW-023 a quiet line entering 100 ms after the bass vetoes the wrong return on 1★", () => {
  const { samples, rate } = layeredScore(.05, {
    beat: .24, delay: .1, backing: [98, 123, 147, 165], order: [0, 1, 0]
  });
  const { peaks, attacks } = inspectSignal(samples);
  const { notes } = generate(samples, rate, 1);
  const old = rememberPhrases(notes, samples, rate, 1, { peaks, wideUpper: "order" });
  const early = preserveSparse(old, 1, sparsePlan(samples, rate, attacks, { checkBody: false }));
  const result = preserveSparse(old, 1, sparsePlan(samples, rate, attacks));
  assert.equal(early.phrases.length, 2);
  assert.deepEqual(result.phrases, early.phrases.slice(1));
  assert.ok(Math.abs(result.phrases[0].start - 2.95) < .01);
  assert.deepEqual(result.notes.slice(0, 4), notes.slice(0, 4));
});
