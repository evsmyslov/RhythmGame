import test from "node:test";
import assert from "node:assert/strict";
import { chartHandler } from "./fixtures/chart-harness.js";
import { inspectSignal } from "./fixtures/inspect-signal.js";
import { phraseScore, layeredScore, hiddenLine, swappedEnding, shiftedLine } from "./fixtures/phrase-score.js";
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
    assert.ok(samples.every(Number.isFinite));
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

test("PW-023 keep a shared lane when a third return is blocked, including shifted windows", () => {
  const times = [1, 1.3, 1.6, 1.9, 2.2, 3, 3.3, 3.6, 3.9, 4.2, 5, 5.3, 5.6, 5.9];
  const heads = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13];
  const plan = { times, pairs: [{ i: 0, j: 5, score: .98 }, { i: 1, j: 6, score: .96 }] };
  const run = lastLane => {
    const lanes = [0, 1, 2, 3, 0, 0, 2, 3, 0, 0, lastLane, 1, 3];
    const notes = heads.map((k, h) => ({ time: times[k], lane: lanes[h] }));
    const phrases = [{ source: 1, start: 5, end: 5.9, blocked: true, changed: 0 }];
    return preserveSparse({ notes, changed: 0, phrases }, 2, plan);
  };
  const kept = run(2);
  assert.equal(kept.changed, 0);
  assert.equal(kept.notes[6].lane, kept.notes[10].lane);
  const allowed = run(3);
  assert.equal(allowed.changed, 1);
  assert.equal(allowed.notes[6].lane, allowed.notes[1].lane);
});

test("PW-023 shared attacks and an overtone do not justify copying a rotated line", () => {
  const { samples, rate } = hiddenLine();
  const { attacks, peaks } = inspectSignal(samples);
  const { notes } = generate(samples, rate, 2);
  const order = rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper: "order" });
  const run = checkBacking => preserveSparse(order, 2, sparsePlan(samples, rate, attacks, { checkBacking }));
  const before = run(false), after = run(true);
  assert.equal(notes.length, 6);
  assert.equal(before.changed, 4);
  assert.equal(after.changed, 2);
  assert.deepEqual(after.notes.slice(0, 4), notes.slice(0, 4));
  assert.deepEqual(after.notes.slice(4), before.notes.slice(4));
  assert.deepEqual(after.notes.slice(4).map(n => n.lane), notes.slice(0, 2).map(n => n.lane));
  assert.deepEqual(run(true), after);
});

test("PW-023 jitter in the detected backing does not change which melody returns", () => {
  const { samples, rate } = hiddenLine();
  const { attacks } = inspectSignal(samples);
  for (const offset of [-.009, .009]) {
    // Perturb only the peak estimates of the middle phrase, never the PCM.
    const shifted = attacks.map(p => p.time > 1.6 && p.time < 2.9 ? { ...p, time: p.time + offset } : p);
    const before = sparsePlan(samples, rate, shifted, { checkBacking: false });
    const after = sparsePlan(samples, rate, shifted);
    assert.ok(before.pairs.some(p => p.j === 4));
    assert.deepEqual(after.pairs.map(p => p.j), [8]);
  }
});
