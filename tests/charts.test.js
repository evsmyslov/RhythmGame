import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { catalog } from "../dist/catalog.js";
import { tempoChart } from "../dist/stream-level.js";
import { chartHandler } from "./fixtures/chart-harness.js";
import { signature } from "./fixtures/chart-signature.js";
import { clickTrack, sampleRate } from "./fixtures/click-track.js";

const baseline = JSON.parse(await readFile(new URL("./fixtures/beta-charts.json", import.meta.url)));
const generate = await chartHandler();
const reference = { provider: "Аудио", url: "https://example.org/track.mp3" };

function checkChart(notes, duration) {
  let last = -Infinity;
  const heads = new Set();
  for (const note of notes) {
    assert.ok(note.time >= last && note.time >= 0 && note.time < duration);
    last = note.time;
    const key = [note.time, note.lane].join(":");
    assert.ok(!heads.has(key), "duplicate head " + key);
    heads.add(key);
    if (note.path) {
      assert.deepEqual(note.path[0], { time: note.time, lane: note.lane });
      assert.ok(note.path.length >= 2);
    }
    for (const [i, point] of (note.path || [note]).entries()) {
      assert.ok(Number.isInteger(point.lane) && point.lane >= 0 && point.lane < 4);
      assert.ok(point.time < duration && (!i || point.time > note.path[i - 1].time));
    }
  }
}

test("authored maps retain every beta head, chord and slide checkpoint", () => {
  assert.equal(catalog.length, 5);
  for (const map of catalog) {
    checkChart(map.notes, map.duration);
    assert.deepEqual(signature(map.notes), baseline.authored[map.id]);
  }
});

for (const difficulty of [1, 2, 3, 4, 5]) {
  test("120 BPM recording and tempo-only player at difficulty " + difficulty, () => {
    const samples = clickTrack();
    const chart = generate(samples, sampleRate, difficulty);
    checkChart(chart.notes, 24);
    assert.ok(Math.abs(chart.introGrid.bpm - 120) < 1);
    for (const note of chart.notes) {
      assert.ok(Math.abs(note.time - Math.round(note.time * 2) / 2) < .025);
    }
    assert.deepEqual(signature(chart.notes), baseline.clicks[difficulty - 1]);
    assert.deepEqual(generate(samples, sampleRate, difficulty), chart);
    const stream = tempoChart(reference, difficulty, 24, 120, .125);
    checkChart(stream.notes, 24);
    assert.deepEqual(signature(stream.notes), baseline.stream[difficulty - 1]);
  });
}

test("silence yields no events", () => {
  const { notes, accents, climaxes } = generate(new Float32Array(sampleRate * 3), sampleRate, 3);
  assert.deepEqual([notes, accents, climaxes], [[], [], []]);
});
