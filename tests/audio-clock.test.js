import assert from "node:assert/strict";
import test from "node:test";
import { RhythmGame } from "../dist/game.js";
import { estimateAudibleTime } from "../dist/core/audio-clock.js";

test("output timestamps project milliseconds into audible seconds, capped at the render clock", () => {
  const context = { currentTime: 20, outputLatency: .08, getOutputTimestamp: () => ({ contextTime: 19.9, performanceTime: 5000 }) };
  assert.equal(estimateAudibleTime(context, 5050), 19.95);
  assert.equal(estimateAudibleTime(context, 5200), 20);
});

test("unsupported, uninitialized or stale output timestamps use bounded latency", () => {
  for (const stamp of [undefined, {}, { contextTime: 0, performanceTime: 0 },
    { contextTime: 1, performanceTime: 9999 }, { contextTime: NaN, performanceTime: 9980 }]) {
    const ctx = { currentTime: 10, baseLatency: .03, outputLatency: .08, getOutputTimestamp: () => stamp };
    assert.equal(estimateAudibleTime(ctx, 10000), 9.92);
  }
  assert.equal(estimateAudibleTime({ currentTime: 10, baseLatency: .05 }, 0), 9.95);
  assert.equal(estimateAudibleTime({ currentTime: 10, outputLatency: .4 }, 0), 9.76);
  assert.equal(estimateAudibleTime({ currentTime: 10 }, 0), 10);
});

test("a resumed local source uses its saved track offset, independently of elapsed wall time", () => {
  const game = Object.assign(Object.create(RhythmGame.prototype), {
    offset: 37.25, sourceStart: 200, context: { currentTime: 201, outputLatency: .05 }
  });
  assert.ok(Math.abs(game.playedTime() - 38.20) < 1e-10);
  game.offset = game.playedTime();
  game.sourceStart = 800;
  game.context.currentTime = 802;
  assert.ok(Math.abs(game.playedTime() - 40.15) < 1e-10);
});
