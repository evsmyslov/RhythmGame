import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRecording, timingSections } from "../dist/pcm-analysis.js";
import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { rhythmScores, renderRhythmScore } from "../tests/fixtures/rhythm-corpus.js";
import { matchFrames } from "../tests/fixtures/onset-metrics.js";

const generate = await chartHandler();
const tolerance = sampleRate * .050;
const rows = [];
const signals = [];

function measure(id, samples, truth, accents, beats) {
  const analysis = analyzeRecording(samples, sampleRate);
  const peaks = analysis?.peaks.map(event => Math.round(event.time * sampleRate)) ?? [];
  const sections = analysis ? Array.from(timingSections(analysis), section => ({
    start: section.start, end: section.end, intensity: section.intensity, skip: section.skip,
    bpm: section.grid ? 60 / section.grid.period : null, phase: section.grid?.phase ?? null,
    gridScore: section.grid?.score ?? null
  })) : [];
  const gridFrames = [];
  for (const { start, end, bpm, phase } of sections) {
    if (!bpm) continue;
    const period = 60 / bpm;
    for (let k = Math.ceil((start - phase) / period); phase + k * period < end; k++) {
      gridFrames.push(Math.round((phase + k * period) * sampleRate));
    }
  }
  signals.push({ id, seconds: samples.length / sampleRate, peaks: peaks.length,
    ...matchFrames(truth, peaks, tolerance), accents: accents.length,
    accentHits: matchFrames(accents, peaks, tolerance).hit, beatGrid: matchFrames(beats, gridFrames, tolerance), sections });
  for (const difficulty of [1, 2, 3, 4, 5]) {
    const chart = generate(samples, sampleRate, difficulty);
    // A chord has several lanes at the same instant. A slide contributes its head.
    const heads = [...new Set(chart.notes.map(note => Math.round(note.time * sampleRate)))].sort((a, b) => a - b);
    const matches = matchFrames(truth, heads, tolerance);
    rows.push({ id, difficulty, introBpm: chart.introGrid?.bpm ?? null, heads: heads.length,
      ...matches, accentHits: matchFrames(accents, heads, tolerance).hit, accents: accents.length });
  }
}

const directory = process.argv[2];
if (directory) {
  const index = JSON.parse(await readFile(join(directory, "index.json"), "utf8"));
  if (index.sampleRate !== sampleRate) throw new Error("Unexpected corpus sample rate");
  for (const track of index.tracks) {
    const bytes = await readFile(join(directory, track.pcm));
    if (bytes.length !== track.frames * 4) throw new Error("PCM length mismatch for " + track.id);
    const samples = new Float32Array(track.frames);
    for (let i = 0; i < samples.length; i++) samples[i] = bytes.readFloatLE(i * 4);
    const truth = track.attacks.map(([frame]) => frame);
    const accents = track.attacks.filter(([, velocity]) => velocity >= 100).map(([frame]) => frame);
    const beats = [];
    for (let k = 0; ; k++) {
      const frame = Math.round(k * track.quarterUs * sampleRate / 1e6);
      if (frame >= track.frames) break;
      beats.push(frame);
    }
    measure(track.id, samples, truth, accents, beats);
  }
} else {
  for (const score of rhythmScores) {
    const { samples, onsets, beats } = renderRhythmScore(score);
    const truth = onsets.map(onset => onset.frame);
    const accents = onsets.filter(onset => onset.voice === "K").map(onset => onset.frame);
    measure(score.id, samples, truth, accents, onsets.length ? beats : []);
  }
}
if (process.argv[3] === "--summary-csv") {
  console.log("id,seconds,peak_hits,peak_extra,peak_missed,grid_hits,grid_extra,grid_missed,head3_hits,head3_extra,head3_missed,strong_ref,strong_peak_hits,strong_head3_hits");
  for (const signal of signals) {
    const chart = rows.find(row => row.id === signal.id && row.difficulty === 3);
    console.log([signal.id, signal.seconds, signal.hit, signal.extra, signal.missed,
      signal.beatGrid.hit, signal.beatGrid.extra, signal.beatGrid.missed, chart.hit, chart.extra,
      chart.missed, signal.accents, signal.accentHits, chart.accentHits].join(","));
  }
} else {
  console.log(JSON.stringify({ sampleRate, toleranceFrames: tolerance, signals, rows }, null, 2));
}
