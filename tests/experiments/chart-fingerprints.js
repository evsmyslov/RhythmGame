// Run once per worker revision, in separate Node processes. One JSON object per chart.
import { createHash } from "node:crypto";
import { chartHandler } from "../fixtures/chart-harness.js";
import { checkChart } from "../fixtures/chart-invariants.js";
import { inspectChart } from "../fixtures/chart-contacts.js";
import { sampleRate } from "../fixtures/click-track.js";
import { measureFingerDemand } from "../fixtures/finger-demand.js";
import { matchFrames } from "../fixtures/onset-metrics.js";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { seededPassage } from "../fixtures/seeded-passage.js";
import { sparseControls } from "./sparse-controls.js";

const generate = await chartHandler();
const sha = object => createHash("sha256").update(JSON.stringify(object)).digest("hex");

function report(id, samples, difficulty, truth) {
  const chart = generate(samples, sampleRate, difficulty);
  const notes = process.env.PW_PULSE === "1" && chart.pulseChart ? chart.pulseChart.notes : chart.notes;
  checkChart(notes, samples.length / sampleRate);
  const geometry = inspectChart(notes);
  const demand = measureFingerDemand(notes, { id, difficulty });
  const positions = [...new Set(notes.map(note => Math.round(note.time * sampleRate)))].sort((a, b) => a - b);
  const matches = truth && matchFrames(truth, positions, sampleRate * .050);
  console.log(JSON.stringify({ id, difficulty, chartHash: sha(chart), notesHash: sha(notes),
    positions: positions.length, hits: matches?.hit, extra: matches?.extra, missed: matches?.missed,
    contacts: geometry.contacts.length, overlappingPaths: geometry.simultaneousPaths,
    fingerLimitExceeded: Boolean(demand.firstOverload || demand.firstBoundaryOverload) }));
}
for (const directory of [undefined, ...process.argv.slice(2)]) {
  for await (const { id, samples, truth } of annotatedRecordings(directory)) {
    for (let difficulty = 1; difficulty <= 5; difficulty++) report(id, samples, difficulty, truth);
  }
}
for (const { id, samples, truth } of sparseControls()) {
  for (let difficulty = 1; difficulty <= 5; difficulty++) report(id, samples, difficulty, truth);
}
for (let seed = 0; seed < 1000; seed++) report(seed, seededPassage(seed).samples, 1 + seed % 5);
