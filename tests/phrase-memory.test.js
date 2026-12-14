import test from "node:test";
import assert from "node:assert/strict";
import { phraseScore, layeredScore } from "./fixtures/phrase-score.js";
import { chartHandler } from "./fixtures/chart-harness.js";
import { checkChart } from "./fixtures/chart-invariants.js";
import { inspectChart } from "./fixtures/chart-contacts.js";
import { measureFingerDemand } from "./fixtures/finger-demand.js";
import { inspectSignal } from "./fixtures/inspect-signal.js";
import { rememberPhrases } from "./experiments/phrase-memory.js";

const generate = await chartHandler();
for (const volume of [.08, .15]) test("PW-023 compare the upper line over repeating bass at " + volume, () => {
  for (const order of [[0, 1], [0, 0]]) {
    const { samples, rate } = layeredScore(volume, { order });
    const { notes } = generate(samples, rate, 2);
    assert.equal(notes.length, 8);
    const { peaks } = inspectSignal(samples);
    const mapped = rememberPhrases(notes, samples, rate, 2, { peaks });
    assert.equal(mapped.phrases.length, order[1] ? 0 : 1);
    assert.equal(mapped.changed, order[1] ? 0 : 4);
  }
});

test("PW-023 use a nearby isolated attack without undoing the grid adjustment", () => {
  const { samples, rate, attacks } = phraseScore({ order: [0, 0] });
  const notes = attacks.flat().map((time, i) => ({
    time: time - (i >= 4 ? .03 : 0), lane: [0, 2, 1, 3, 3, 1, 2, 0][i]
  }));
  const { peaks } = inspectSignal(samples);
  const mapped = rememberPhrases(notes, samples, rate, 2, { peaks });
  assert.equal(mapped.changed, 4);
  assert.deepEqual(mapped.notes.map(n => n.time), notes.map(n => n.time));
  const ambiguous = peaks.flatMap(frame => [frame - .025 * rate, frame]);
  assert.deepEqual(rememberPhrases(notes, samples, rate, 2, { peaks: ambiguous }),
    rememberPhrases(notes, samples, rate, 2));
});
const heldOut = { beat: .57, notes: [247, 392, 185, 294], gain: .76, positions: [0, .875, 2, 3] };
const lanes = (notes, times) => times.map(t => notes.find(n => Math.abs(n.time - t) < .05)?.lane);

for (const [name, score] of [["development", {}], ["unseen syncopation and gain", heldOut]]) {
  test("PW-023 remembers the returning figure, not its rhythm twin — " + name, () => {
    const { samples, attacks, rate } = phraseScore(score);
    const { notes } = generate(samples, rate, 2);
    const original = structuredClone(notes);
    const { peaks } = inspectSignal(samples);
    const result = rememberPhrases(notes, samples, rate, 2, { peaks });
    const [first, other, repeat] = attacks.map(times => lanes(notes, times));
    assert.ok(![...first, ...other, ...repeat].includes(undefined));
    assert.notDeepEqual(repeat, first);
    assert.deepEqual(lanes(result.notes, attacks[2]), first);
    assert.deepEqual(lanes(result.notes, attacks[1]), other);
    assert.deepEqual(notes, original);
    assert.deepEqual(result, rememberPhrases(notes, samples, rate, 2, { peaks }));
  });
}

test("PW-023 identical rhythm alone produces a false repeat", () => {
  const { samples, rate } = phraseScore({ order: [0, 1] });
  const { notes } = generate(samples, rate, 2);
  assert.ok(rememberPhrases(notes, samples, rate, 2, { rhythmOnly: true }).changed > 0);
  assert.equal(rememberPhrases(notes, samples, rate, 2).changed, 0);
  assert.equal(rememberPhrases(notes, new Float32Array(samples.length), rate, 2).changed, 0);
});

test("PW-022/023 timing, chords, paths and contact budget survive all five levels", () => {
  for (const score of [{}, heldOut, { beat: .24, order: [0, 1, 0, 0, 1, 0] }]) {
    const { samples, rate } = phraseScore(score);
    for (let level = 1; level <= 5; level++) {
      const base = generate(samples, rate, level).notes;
      const { notes } = rememberPhrases(base, samples, rate, level, { peaks: inspectSignal(samples).peaks });
      checkChart(notes, samples.length / rate);
      assert.deepEqual(notes.map(n => n.time), base.map(n => n.time));
      for (const [i, n] of base.entries()) {
        if (n.path || n.time === base[i-1]?.time || n.time === base[i+1]?.time) assert.deepEqual(notes[i], n);
      }
      assert.deepEqual(inspectChart(notes).contacts, []);
      assert.ok(measureFingerDemand(notes, { level }).peakIncludingTails <= 2);
    }
  }
});

test("PW-022 preserve real paths and reject a transfer that steals the recovery interval", () => {
  const { attacks, samples, rate } = phraseScore({ order: [0, 0] });
  for (const lane of [1, 2]) {
    const notes = attacks.flat().map((time, i) => ({ time, lane: [0, 1, 3, 2, 2, 3, 0, 1][i] }));
    notes[4].path = [{ ...notes[4] }, { time: 3.38, lane }];
    const before = structuredClone(notes);
    const mapped = rememberPhrases(notes, samples, rate, 2);
    assert.equal(mapped.changed, lane === 1 ? 0 : 3);
    assert.deepEqual(mapped.notes[4], before[4]);
    assert.deepEqual(notes, before);
    if (lane === 1) assert.deepEqual(mapped.notes, before);
    assert.deepEqual(inspectChart(mapped.notes).contacts, []);
  }
});
