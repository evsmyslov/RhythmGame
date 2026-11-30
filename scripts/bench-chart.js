import { performance } from "node:perf_hooks";
import { cpus, arch } from "node:os";
import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { clickTrack, sampleRate } from "../tests/fixtures/click-track.js";

const generate = await chartHandler();
const samples = clickTrack(120);
const run = () => generate(samples, sampleRate, 3);
for (let i = 0; i < 5; i++) run();
const times = [];
let chart;
for (let i = 0; i < 30; i++) {
  const start = performance.now();
  chart = run();
  times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
const percentile = p => Number(times[Math.ceil(times.length * p) - 1].toFixed(2));
console.log(JSON.stringify({ node: process.version, cpu: cpus()[0].model, arch: arch(), seconds: 120,
  sampleRate, difficulty: 3, samples: times.length, notes: chart.notes.length,
  estimatedBpm: chart.introGrid?.bpm, p50ms: percentile(.5), p95ms: percentile(.95) }, null, 2));
