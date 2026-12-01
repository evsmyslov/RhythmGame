import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { tempoChart } from "../dist/stream-level.js";
import { inspectChart } from "./fixtures/chart-contacts.js";
import { fingerDemandReport, measureFingerDemand } from "./fixtures/finger-demand.js";

function inspectGrid(id, bpm, phase, beats, demand) {
  const reference = { provider: "YouTube", url: "https://www.youtube.com/watch?v=" + id };
  let paths = 0, heads = 0, minRecoverySec = Infinity;
  for (let difficulty = 1; difficulty <= 5; difficulty++) {
    const { notes } = tempoChart(reference, difficulty, 60, bpm, phase, beats);
    const result = inspectChart(notes);
    measureFingerDemand(notes, { id, bpm, phase, difficulty }, demand);
    const label = `${id} ${bpm} BPM ${difficulty}★`;
    assert.ok(result.heads > 0 && result.paths > 0, label);
    assert.deepEqual(result.contacts, [], label);
    assert.equal(result.simultaneousPaths, 0, label);
    paths += result.paths;
    heads += result.heads;
    if (result.minRecovery) minRecoverySec = Math.min(minRecoverySec, result.minRecovery.seconds);
  }
  return { paths, heads, minRecoverySec };
}

test("PW-022 checks every bundled stream tempo/phase on all five difficulties", async () => {
  const index = JSON.parse(await readFile(new URL("../dist/assets/video-timing.json", import.meta.url)));
  let heads = 0, paths = 0, minRecoverySec = Infinity;
  const demand = fingerDemandReport();
  const entries = Object.entries(index);
  assert.ok(entries.length > 0);
  for (const [id, [bpm, offsetMs]] of entries) {
    const result = inspectGrid(id, bpm, offsetMs / 1000, null, demand);
    heads += result.heads;
    paths += result.paths;
    minRecoverySec = Math.min(minRecoverySec, result.minRecoverySec);
  }
  console.log("PW-022 finger demand indexed", JSON.stringify(demand));
  assert.equal(demand.firstOverload, null);
  assert.equal(demand.firstBoundaryOverload, null);
  console.log("PW-022 indexed stream", { charts: entries.length * 5, heads, paths, minRecoverySec });
});

test("PW-022 stream with varying beat intervals and tempo extrapolation", () => {
  const beats = [0];
  for (let i = 1; i <= 80; i++) beats.push(beats.at(-1) + (i % 3 === 0 ? .57 : .43));
  const demand = fingerDemandReport();
  inspectGrid("variable-beats", 125, 0, beats, demand);
  assert.equal(demand.peak, 2);
  assert.equal(demand.firstBoundaryOverload, null);
});
