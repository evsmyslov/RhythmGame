// Tune only on MusicNet train. Freeze the cutoff before evaluating the test split or Groove.
import { inputs, scoreFrames } from "./peak-metrics.js";
import { sampleRate } from "../fixtures/click-track.js";

const [musicnet, groove] = process.argv.slice(2);
if (!musicnet || !groove) throw new Error("Usage: node tests/experiments/peak-threshold.js MUSICNET_PCM GROOVE_PCM");
const cutoffs = [0, .02, .04, .06, .08, .10, .15, .20, .30];
function score(track, cutoff) {
  return scoreFrames(track, track.peaks.filter(peak => peak.strength >= cutoff).map(peak => peak.frame));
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
