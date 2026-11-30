import assert from "node:assert/strict";
import test from "node:test";
import { streamAction } from "../dist/core/stream-clock.js";
import { RhythmGame } from "../dist/game.js";

test("provider state, rate and discontinuity limits govern every accepted sample", () => {
  const action = (state, time, rate = 1) => streamAction({ state, time, rate }, 10, .5);
  assert.equal(action("buffering", 30), "wait");
  assert.equal(action("ended", 30), "finish");
  for (const state of ["paused", "error", "unknown"]) assert.equal(action(state, 10), "pause");
  for (const time of [NaN, Infinity, undefined, 9.3, 11.8]) assert.equal(action("playing", time), "pause");
  assert.equal(action("playing", 11.8, 2), "play");
  assert.equal(action("playing", 9.8), "play");
});

test("input cannot judge a note or a slide on buffered or discontinuous provider time", () => {
  const game = Object.create(RhythmGame.prototype);
  const sample = { state: "buffering", time: 10.01 };
  Object.assign(game, { phase: "playing", timingOffset: .05, lastStreamTime: 10,
    lastStreamFrame: performance.now(), stream: { player: { read: () => sample } } });
  // No judgement, sound or rendering adapters are installed. A dispatch into any would fail.
  game.press(0, true);
  assert.equal(game.inputChartTime(), null);
  assert.equal(game.playedTime(), 10);
  sample.state = "playing";
  sample.time = 90;
  game.press(0, true);
  assert.equal(game.playedTime(), 10);
  sample.time = 10.125;
  assert.equal(game.inputChartTime(), 10.125 - .05);
  game.phase = "paused";
  assert.equal(game.inputChartTime(), null);
});
