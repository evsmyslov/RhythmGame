import test from "node:test";
import assert from "node:assert/strict";
import { FrameIntervals } from "../dist/core/frame-intervals.js";

test("frame thresholds use unrounded intervals and quantiles use nearest ranks", () => {
  const samples = new FrameIntervals();
  for (const ms of [0, -10, NaN, Infinity]) samples.add(ms);
  assert.equal(samples.report(), null);
  // 95 short intervals, four long ones, and a single 600 ms stall, out of order.
  for (const ms of [600, 33.01, 12.5001, 33, 33, 33]) samples.add(ms);
  for (let i = 0; i < 94; i++) samples.add(12.5);
  const r = samples.report();
  assert.equal(r.count, 100);
  assert.equal(r.p95, 12.5);
  assert.equal(r.p99, 33);
  assert.equal(r.max, 600);
  assert.equal(r.above12_5ms, 6);
  assert.equal(r.above33ms, 2);
  assert.ok(Math.abs(r.mean - (600 + 33.01 + 12.5001 + 3 * 33 + 94 * 12.5) / 100) < 1e-9);
  const once = new FrameIntervals();
  once.add(1200.16);
  assert.deepEqual(once.report(), { count: 1, mean: 1200.16, p95: 1200.2, p99: 1200.2,
    max: 1200.16, above12_5ms: 1, above33ms: 1 });
});
