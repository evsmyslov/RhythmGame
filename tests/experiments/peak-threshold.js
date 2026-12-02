// Tune only on MusicNet train. Freeze the cutoff before evaluating the test split or Groove.
import { analyzeRecording } from "../../dist/pcm-analysis.js";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { sampleRate } from "../fixtures/click-track.js";
import { matchFrames } from "../fixtures/onset-metrics.js";

const [musicnet, groove] = process.argv.slice(2);
if (!musicnet || !groove) throw new Error("Usage: node tests/experiments/peak-threshold.js MUSICNET_PCM GROOVE_PCM");
const cutoffs = [0, .02, .04, .06, .08, .10, .15, .20, .30];
async function* inputs(directory) {
  for await (const { id, samples, truth, accents, split } of annotatedRecordings(directory)) {
    const analysis = analyzeRecording(samples, sampleRate);
    const peaks = analysis?.peaks.map(peak => ({
      frame: Math.round(peak.time * sampleRate), strength: peak.strength / analysis.maxStrength
    })) ?? [];
    yield { id, truth, accents, split, peaks };
  }
}
function score(track, cutoff) {
  const detected = track.peaks.filter(peak => peak.strength >= cutoff).map(peak => peak.frame);
  const { hit, extra, missed, f1 } = matchFrames(track.truth, detected, sampleRate * .050);
  return { hit, extra, missed, f1,
    strongHits: track.accents && matchFrames(track.accents, detected, sampleRate * .050).hit,
    strongCount: track.accents?.length ?? null };
}

const training = [];
const held = [];
for await (const track of inputs(musicnet)) {
  if (track.split === "train") training.push(track);
  else if (track.split === "test") held.push(track);
  else throw new Error("Missing official split for " + track.id);
}
if (!training.length || !held.length) throw new Error("Expected both MusicNet subsets");
const tuning = cutoffs.map(cutoff => ({
  cutoff, macroF1: training.reduce((sum, track) => sum + score(track, cutoff).f1, 0) / training.length
}));
const chosen = tuning.reduce((best, current) => current.macroF1 > best.macroF1 ? current : best).cutoff;
const rows = [];
function record(track, cohort) {
  rows.push({ id: track.id, cohort, before: score(track, 0), after: score(track, chosen) });
}
for (const track of training) record(track, "musicnet-train");
for (const track of held) record(track, "musicnet-test");
for await (const track of inputs(groove)) record(track, "groove");
for await (const track of inputs()) record(track, "synthetic");
console.log(JSON.stringify({ sampleRate, toleranceFrames: sampleRate * .050, tuning, chosen, rows }, null, 2));
