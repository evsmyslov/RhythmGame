import assert from "node:assert/strict";
import test from "node:test";
import { fingerDemandReport, measureFingerDemand } from "./fixtures/finger-demand.js";

const head = (time, lane) => ({ time, lane });
const slide = { time: 0, lane: 0, path: [head(0, 0), head(.5, 1), head(1, 0)] };
const chart = { id: "fixture", difficulty: 4 };

test("PW-022 counts a chord and an ongoing slide even away from checkpoints", () => {
  const notes = [slide, head(.7, 2), head(.7, 3)];
  const r = measureFingerDemand(notes, chart);
  assert.equal(r.peak, 3);
  assert.deepEqual(r.firstOverload, { ...chart, time: .7, heads: [2, 3], heldFrom: [0],
    tiedFrom: [], demand: 3, inclusive: 3 });
  assert.equal(r.shortestForced, null);
  const tripleTap = measureFingerDemand([head(1, 0), head(1, 1), head(1, 2)], chart);
  assert.equal(tripleTap.peak, 3);
});

test("PW-022 distinguishes a release on a chord boundary from a continuing contact", () => {
  const r = measureFingerDemand([slide, head(1, 1), head(1, 3)], chart);
  assert.equal(r.peak, 2);
  assert.equal(r.peakIncludingTails, 3);
  assert.equal(r.firstOverload, null);
  assert.deepEqual(r.firstBoundaryOverload.tiedFrom, [0]);
  assert.equal(r.forcedMoves, 1);
  assert.deepEqual(r.shortestForced, { ...chart, headSec: 0, tailSec: 1, nextSec: 1,
    fromLane: 0, toLanes: [1, 3], distance: 1, gap: 0 });
  assert.equal(r.shortestByDistance[1], null);
  assert.equal(r.shortestByDistance[2].gap, 0);
});

test("PW-022 uses only the first post-tail group and allows the free finger to reach a distant tap", () => {
  const report = fingerDemandReport();
  measureFingerDemand([slide, head(.75, 2), head(1.125, 3), head(1.25, 1)], chart, report);
  assert.equal(report.shortestByDistance[2].gap, .125);
  assert.equal(report.shortestByDistance[0], null);
  assert.equal(report.forcedMoves, 0);
  measureFingerDemand([slide, head(1.0625, 3), head(1.0625, 0)], chart, report);
  assert.equal(report.shortestByDistance[2].gap, .0625);
  assert.equal(report.shortestForced, null);
  measureFingerDemand([slide, head(1.25, 2), head(1.25, 3)], chart, report);
  assert.equal(report.shortestForced.distance, 2);
  assert.equal(report.shortestForced.gap, .25);
  assert.equal(report.charts, 3);
});
