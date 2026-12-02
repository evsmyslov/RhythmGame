import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { matchFrames } from "../tests/fixtures/onset-metrics.js";
import { annotatedRecordings, inspectSignal } from "../tests/fixtures/rhythm-inspection.js";

const generate = await chartHandler();
const tolerance = sampleRate * .050;
const rows = [];
const signals = [];

for await (const { id, samples, truth, accents, beats } of annotatedRecordings(process.argv[2])) {
  const { peaks, sections, gridFrames } = inspectSignal(samples);
  signals.push({ id, seconds: samples.length / sampleRate, peaks: peaks.length,
    ...matchFrames(truth, peaks, tolerance), accents: accents?.length ?? null,
    accentHits: accents && matchFrames(accents, peaks, tolerance).hit, beatGrid: beats && matchFrames(beats, gridFrames, tolerance), sections });
  for (const difficulty of [1, 2, 3, 4, 5]) {
    const chart = generate(samples, sampleRate, difficulty);
    // A chord has several lanes at the same instant. A slide contributes its head.
    const heads = [...new Set(chart.notes.map(note => Math.round(note.time * sampleRate)))].sort((a, b) => a - b);
    const matches = matchFrames(truth, heads, tolerance);
    rows.push({ id, difficulty, introBpm: chart.introGrid?.bpm ?? null, heads: heads.length,
      ...matches, accentHits: accents && matchFrames(accents, heads, tolerance).hit, accents: accents?.length ?? null });
  }
}

if (process.argv[3] === "--summary-csv") {
  console.log("id,seconds,peak_hits,peak_extra,peak_missed,grid_hits,grid_extra,grid_missed,head3_hits,head3_extra,head3_missed,strong_ref,strong_peak_hits,strong_head3_hits");
  for (const signal of signals) {
    const chart = rows.find(row => row.id === signal.id && row.difficulty === 3);
    console.log([signal.id, signal.seconds, signal.hit, signal.extra, signal.missed,
      signal.beatGrid?.hit, signal.beatGrid?.extra, signal.beatGrid?.missed, chart.hit, chart.extra,
      chart.missed, signal.accents, signal.accentHits, chart.accentHits].join(","));
  }
} else {
  console.log(JSON.stringify({ sampleRate, toleranceFrames: tolerance, signals, rows }, null, 2));
}
