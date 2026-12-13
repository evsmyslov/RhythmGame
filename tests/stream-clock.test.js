import assert from "node:assert/strict";
import test from "node:test";
import { streamAction, StreamClock } from "../dist/core/stream-clock.js";
import { RhythmGame } from "../dist/game.js";

test("provider state, rate and discontinuity limits govern every accepted sample", () => {
  const action = (state, time, rate = 1) => streamAction({ state, time, rate }, 10, .5);
  assert.equal(action("buffering", 30), "wait");
  assert.equal(action("stalled", 10), "wait");
  assert.equal(action("ended", 30), "finish");
  for (const state of ["paused", "error", "unknown"]) assert.equal(action(state, 10), "pause");
  for (const time of [NaN, Infinity, undefined, 9.3, 11.8]) assert.equal(action("playing", time), "pause");
  assert.equal(action("playing", 11.8, 2), "play");
  assert.equal(action("playing", 9.8), "play");
});

test("input cannot judge a note or a slide on buffered or discontinuous provider time", () => {
  const game = Object.create(RhythmGame.prototype);
  const sample = { state: "buffering", time: 10.01 };
  Object.assign(game, { phase: "playing", timingOffset: .05, streamClock: new StreamClock(10, performance.now()),
    stream: { player: { read: () => sample } } });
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

test("a backwards seek in small steps is compared to the accepted high-water mark", () => {
  const clock = new StreamClock(10, 1000);
  const read = (time, now) => clock.read({ state: "playing", time }, now);
  assert.deepEqual(read(9.8, 1010), { action: "play", time: 10 });
  assert.deepEqual(read(9.6, 1020), { action: "play", time: 10 });
  assert.deepEqual(read(9.3, 1030), { action: "pause", time: 10 });
});

test("start waits for finite provider time before establishing an anchor", async () => {
  const { StreamLevel } = await import("../dist/stream-level.js");
  const level = Object.assign(Object.create(StreamLevel.prototype), { tempo: { checkValidity: () => true } });
  const samples = [NaN, undefined, -.1, 0];
  level.player = { start() {}, read: () => ({ state: "playing", duration: 4, time: samples.shift() }) };
  const clock = await level.play(0, false, new AbortController().signal);
  assert.equal(clock.time, 0);
  assert.equal(samples.length, 0);
});
