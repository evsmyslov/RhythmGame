import test from "node:test";
import assert from "node:assert/strict";
import { phraseScore, layeredScore, shiftedLine, swappedEnding } from "./fixtures/phrase-score.js";
import { chartHandler } from "./fixtures/chart-harness.js";
import { checkChart } from "./fixtures/chart-invariants.js";
import { inspectChart } from "./fixtures/chart-contacts.js";
import { measureFingerDemand } from "./fixtures/finger-demand.js";
import { inspectSignal } from "./fixtures/inspect-signal.js";
import { rememberPhrases } from "./experiments/phrase-memory.js";

const generate = await chartHandler();

for (const [name, create, previous] of [
  ["rotated ending under a shared tone", swappedEnding, 7],
  ["early entrance with alternating pitch changes", () => shiftedLine(16000, true), 0]
]) {
  test("PW-023 preserve the order of four notes — " + name, () => {
    const { samples, rate } = create();
    const { notes } = generate(samples, rate, 2);
    const { peaks } = inspectSignal(samples);
    const run = wideUpper => rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper });
    assert.equal(notes.length, 12);
    assert.equal(run("sustain").changed, previous);
    const result = run("order");
    assert.deepEqual(result.notes.slice(0, 8), notes.slice(0, 8));
    assert.deepEqual(result.notes.slice(8).map(n => n.lane), notes.slice(0, 4).map(n => n.lane));
    assert.equal(result.changed, 3);
    assert.deepEqual(run("order"), result);
  });
}

test("PW-023 recover a shifted return without copying its rotated neighbour", () => {
  const { samples, rate } = shiftedLine();
  const { notes } = generate(samples, rate, 2);
  const { peaks } = inspectSignal(samples);
  assert.equal(notes.length, 12);
  const run = wideUpper => rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper });
  assert.equal(run().changed, 7);
  assert.equal(run("tail").changed, 0);
  const result = run("sustain");
  assert.deepEqual(result.notes.slice(0, 8), notes.slice(0, 8));
  assert.deepEqual(result.notes.slice(8).map(n => n.lane), notes.slice(0, 4).map(n => n.lane));
  assert.deepEqual(result.notes.map(n => n.time), notes.map(n => n.time));
  assert.equal(result.changed, 3);
  assert.deepEqual(run("sustain"), result);
});

test("PW-023 a delayed upper line needs two disagreements before it can veto a repeat", () => {
  const line = [659, 440, 587, 554];
  const options = { backing: [98, 123, 147, 165], beat: .51, order: [0, 0] };
  for (const [returning, veto] of [[line, false], [[880, 440, 587, 554], false], [[880, 784, 587, 554], true]]) {
    const { samples, rate, attacks } = layeredScore(.26, { ...options, line, delay: .064 });
    const second = layeredScore(.26, { ...options, line: returning, delay: .139 });
    const split = Math.round(rate * (attacks[1][0] - .1));
    samples.set(second.samples.subarray(split), split);
    const { notes } = generate(samples, rate, 2);
    assert.equal(notes.length, 8);
    const { peaks } = inspectSignal(samples);
    const current = rememberPhrases(notes, samples, rate, 2, { peaks });
    assert.ok(current.changed > 0);
    const upper = rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper: "tail" });
    assert.deepEqual(upper.notes, veto ? notes : current.notes);
    assert.deepEqual(rememberPhrases(notes, samples, rate, 2, { peaks, wideUpper: "tail" }), upper);
  }
});

test("PW-023 two competing later peaks cannot veto a real return", () => {
  const options = { backing: [82, 123, 165, 123], line: [784, 1047, 988, 1175], beat: .43, order: [0, 0] };
  const { samples, rate } = layeredScore(.26, { ...options, delay: .083 });
  const second = layeredScore(.26, { ...options, delay: .091 });
  samples.set(second.samples.subarray(2 * rate), 2 * rate);
  const { notes } = generate(samples, rate, 2);
  const { peaks } = inspectSignal(samples);
  const near = peaks.filter(p => p / rate > 2.74 && p / rate < 2.82);
  assert.equal(near.length, 2);
  assert.equal(rememberPhrases(notes, samples, rate, 2, { peaks }).changed, 4);
});

test("PW-023 a late melody over the same bass can veto a transfer without adding heads", () => {
  for (const delay of [0, .064]) {
    for (const change of [0, 1]) {
      const { samples, rate, attacks } = layeredScore(.30, { delay, order: [0, change] });
      const { notes } = generate(samples, rate, 2);
      const { peaks } = inspectSignal(samples);
      assert.equal(peaks.length, delay ? 16 : 8);
      assert.equal(notes.length, 8);
      for (const [i, time] of attacks.flat().entries()) assert.ok(Math.abs(notes[i].time - time) <= .05);
      const mapped = rememberPhrases(notes, samples, rate, 2, { peaks });
      if (delay && change) {
        assert.equal(rememberPhrases(notes, samples, rate, 2, { peaks, follow: false }).changed, 4);
        // A peak missing from either side is insufficient evidence for a veto.
        for (const side of [0, 1]) {
          const partial = peaks.filter((_, i) => i % 2 === 0 || Math.floor(i / 8) === side);
          assert.equal(rememberPhrases(notes, samples, rate, 2, { peaks: partial }).changed, 4);
        }
      }
      assert.equal(mapped.changed, change ? 0 : 4, JSON.stringify({ delay, change }));
      assert.deepEqual(mapped.notes.map(n => n.time), notes.map(n => n.time));
      if (change) assert.deepEqual(mapped.notes, notes);
    }
  }
});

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
  const scores = [swappedEnding(), shiftedLine(), phraseScore(), phraseScore(heldOut), phraseScore({ beat: .24, order: [0, 1, 0, 0, 1, 0] }),
    layeredScore(.30, { delay: .064, order: [0, 1, 0] })];
  for (const { samples, rate } of scores) {
    for (let level = 1; level <= 5; level++) {
      const base = generate(samples, rate, level).notes;
      const { peaks } = inspectSignal(samples);
      for (const wideUpper of [undefined, "tail", "sustain", "order"]) {
        const { notes } = rememberPhrases(base, samples, rate, level, { peaks, wideUpper });
        checkChart(notes, samples.length / rate);
        assert.deepEqual(notes.map(n => n.time), base.map(n => n.time));
        for (const [i, n] of base.entries()) {
          if (n.path || n.time === base[i-1]?.time || n.time === base[i+1]?.time) assert.deepEqual(notes[i], n);
        }
        assert.deepEqual(inspectChart(notes).contacts, []);
        assert.ok(measureFingerDemand(notes, { level }).peakIncludingTails <= 2);
      }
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
