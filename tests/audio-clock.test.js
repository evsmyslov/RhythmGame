import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { RhythmGame } from "../dist/game.js";
import { estimateAudibleTime } from "../dist/core/audio-clock.js";
import { measureClockSample } from "./fixtures/pcm-clock-sample.js";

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

test("a 127.9 ms frame gap advances the projected input clock when audio keeps pace", () => {
  const context = { currentTime: 12.1, getOutputTimestamp: () => ({ contextTime: 12, performanceTime: 1500 }) };
  const field = estimateAudibleTime(context, 1500);
  context.currentTime += .1279;
  const input = estimateAudibleTime(context, 1627.9);
  assert.ok(Math.abs(input - field - .1279) < 1e-9);
});

test("marker 288 admits both a render-clock cap and a change between output timestamp reads", () => {
  const csv = readFileSync(new URL("../docs/evidence/pw010-clock-300s.csv", import.meta.url), "utf8");
  const [header, ...rows] = csv.trim().split("\n");
  const values = rows.find(line => line.startsWith("1,288,")).split(",").map(Number);
  const sample = Object.fromEntries(header.split(",").map((key, i) => [key, values[i]]));
  const stamp = { contextTime: sample.inputOutputContextSec, performanceTime: sample.inputOutputPerformanceMs };
  const now = sample.inputReadStartMs;
  const rate = 44100, calibrationSec = .037;
  const anchor = sample.renderFrame / rate - sample.markerSec;
  const observed = anchor + calibrationSec + sample.inputChartSec;
  const projected = stamp.contextTime + (now - stamp.performanceTime) / 1000;
  const quantumIndex = 99615;
  const cap = quantumIndex * sample.quantumFrames / rate;
  assert.ok(Math.abs(observed - cap) < 1e-9);
  assert.ok(Math.abs((projected - observed) * 1000 - 12.8072) < .0001);

  // The archived CSV recorded the observer's pair, after the handler returned.
  // Two distinct native histories can produce the same chart reading.
  const context = { currentTime: cap, getOutputTimestamp: () => stamp };
  assert.ok(Math.abs(estimateAudibleTime(context, now) - observed) < 1e-9);
  context.currentTime = projected + .030;
  assert.ok(Math.abs(estimateAudibleTime(context, now) - projected) < 1e-9);
  const prior = { ...stamp, contextTime: stamp.contextTime - (projected - observed) };
  context.getOutputTimestamp = () => prior;
  assert.ok(Math.abs(estimateAudibleTime(context, now) - observed) < 1e-9);
});

test("the captured stall separates render-clock clipping from a post-handler timestamp update", () => {
  const capture = JSON.parse(readFileSync(new URL("../docs/evidence/pw010-clock-stalls.json", import.meta.url), "utf8"));
  const row = capture.selectedRows.find(r => r.second === 6);
  const { clock } = row.input;
  const estimate = estimateAudibleTime({ currentTime: clock.usedCurrent, getOutputTimestamp: () => clock.usedStamp }, clock.start);
  assert.equal(estimate, clock.usedCurrent);
  assert.ok(Math.abs(estimate - clock.anchor + clock.offset - capture.metadata.offsetMs / 1000 - row.input.chart) < 1e-9);
  const measured = measureClockSample(row, row.input, capture.metadata);
  assert.ok(Math.abs(measured.capMs + 2.81256) < .0001);
  assert.ok(Math.abs(measured.pairedMs - measured.capMs) < .0001);
  assert.ok(Math.abs(measured.pairDeltaMs - 33.833) < .0001);
  assert.ok(Math.abs(measured.residualMs - 31.02044) < .0001);
});
