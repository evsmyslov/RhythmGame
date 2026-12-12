import assert from "node:assert/strict";
import test from "node:test";
import { RunState } from "../dist/core/run-state.js";

test("ticks increase visible combo without increasing note score or accuracy", () => {
  const run = new RunState([], 3);
  assert.equal(run.accuracy, null);
  run.miss();
  run.hit(true, false);
  run.increaseCombo();
  run.increaseCombo();
  run.hit(false, true);
  assert.deepEqual([run.combo, run.maxCombo, run.scoringCombo], [4, 4, 2]);
  assert.equal(run.score, 1000 + 943 + 12);
  assert.equal(run.health, 95.5);
  assert.equal(run.accuracy, 1.65 / 3);
  run.miss();
  assert.deepEqual([run.combo, run.scoringCombo, run.maxCombo], [0, 0, 4]);
  run.hit(true, true);
  assert.equal(run.score, 1955 + 1450);
});

test("bonus and health saturate at the beta caps", () => {
  const run = new RunState([], 5);
  for (let i = 0; i < 31; i++) run.hit(true, false);
  const before = run.score;
  run.hit(true, false);
  assert.equal(run.score - before, 1360);
  assert.equal(run.health, 100);
  for (let i = 0; i < 9; i++) run.miss();
  assert.equal(run.health, 0);
});

test("passive drain covers holds and playable passages across missed frames", () => {
  const notes = [{ time: 2, path: [{ time: 2 }, { time: 5 }] }, { time: 10 }, { time: 11 }];
  for (const level of [1, 2, 3, 4, 5]) {
    const coarse = new RunState(notes, level);
    const frequent = new RunState(notes, level);
    // Windows [2,6.5] and [9.5,11]. Prelude, long rest and outro are free.
    for (let i = 0; i <= 120; i++) frequent.drainHealth(i / 10);
    coarse.drainHealth(12);
    assert.ok(Math.abs(coarse.health - (100 - 6 * (.4 + level * .2))) < 1e-9);
    assert.ok(Math.abs(coarse.health - frequent.health) < 1e-9);
    coarse.drainHealth(4);
    coarse.drainHealth(12);
    assert.ok(Math.abs(coarse.health - frequent.health) < 1e-9);
  }
});

test("empty taps share a half-second chain without changing head or score statistics", () => {
  const run = new RunState([{ time: 1 }, { time: 2 }], 1);
  assert.equal(run.emptyTap(.99), false);
  assert.equal(run.emptyTap(1), false);
  run.hit(true, false);
  assert.equal(run.emptyTap(1.5), true);
  assert.equal(run.health, 94);
  assert.equal(run.emptyTap(1.5), true);
  assert.equal(run.extraTaps, 2);
  run.hit(false, false);
  assert.equal(run.health, 91);
  assert.deepEqual([run.combo, run.scoringCombo, run.maxCombo, run.score, run.misses, run.accuracy],
    [2, 2, 2, 1662, 0, .825]);
  assert.equal(run.emptyTap(2.001), false);
});

test("extra taps stop at zero, expire across breaks and never advance passive drain", () => {
  const notes = [{ time: 1 }, { time: 3.2 }, { time: 4 }];
  const run = new RunState(notes, 3);
  assert.equal(run.emptyTap(1), false);
  assert.equal(run.emptyTap(1.501), false);
  assert.equal(run.emptyTap(2.45), false);
  assert.equal(run.emptyTap(2.6), false); // rest between passages
  assert.equal(run.emptyTap(2.75), false);
  run.clearEmptyTaps();
  assert.equal(run.emptyTap(2.8), false);
  assert.equal(run.emptyTap(2.81), true);
  run.drainHealth(3.2);
  assert.equal(run.health, 92); // 6 HP plus 2 active seconds at difficulty 3
  for (let i = 0; i < 40; i++) run.emptyTap(3.3);
  assert.equal(run.health, 0);
  assert.equal(run.extraTaps, 17);
  assert.equal(run.misses, 0);
  assert.equal(run.accuracy, null);
});
