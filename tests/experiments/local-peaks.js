// Research only. Select on the original MusicNet train set with a strong-hit guard
// on three Groove drummers. Score the six new works only after freezing the choice.
import { sampleRate } from "../fixtures/click-track.js";
import { extractPeaks, inputs, scoreFrames } from "./peak-metrics.js";

const [musicnet, groove, extraMusicnet] = process.argv.slice(2);
if (!musicnet || !groove || !extraMusicnet) {
  throw new Error("Usage: node tests/experiments/local-peaks.js MUSICNET_PCM GROOVE_PCM NEW_WORKS_PCM");
}
const developmentDrummers = ["drummer1", "drummer3", "drummer5"];
const radiiMs = [60, 100, 180, 300];
const ratios = [.25, .50, .75, 1];
const baseline = { radiusMs: 0, ratio: 0 };
const candidates = [baseline, ...ratios.flatMap(ratio => radiiMs.map(radiusMs => ({ radiusMs, ratio })))];

function score(track, { radiusMs, ratio }) {
  const radius = Math.round(radiusMs * sampleRate / 1000);
  const detected = [];
  let left = 0;
  for (const peak of track.peaks) {
    while (track.peaks[left].frame < peak.frame - radius) left++;
    let strongest = peak.strength;
    for (let j = left; j < track.peaks.length && track.peaks[j].frame <= peak.frame + radius; j++) {
      strongest = Math.max(strongest, track.peaks[j].strength);
    }
    if (peak.strength >= strongest * ratio) detected.push(peak.frame);
  }
  return scoreFrames(track, detected);
}

function summarize(scores) {
  const sum = field => scores.reduce((total, row) => total + row[field], 0);
  const hit = sum("hit"), extra = sum("extra"), missed = sum("missed");
  const denominator = 2 * hit + extra + missed;
  const f1 = denominator ? 2 * hit / denominator : null;
  const withF1 = scores.filter(row => row.f1 !== null);
  const strongCount = scores.some(row => row.strongCount !== null) ? sum("strongCount") : null;
  const strongHits = strongCount !== null ? sum("strongHits") : null;
  return { tracks: scores.length, hit, extra, missed, f1,
    macroF1: withF1.length ? withF1.reduce((total, row) => total + row.f1, 0) / withF1.length : null,
    strongHits, strongCount, strongRecall: strongCount ? strongHits / strongCount : null };
}

const train = [], previouslyEvaluated = [], drumTrain = [], drumTest = [];
for await (const track of inputs(musicnet)) {
  if (!["train", "test"].includes(track.split)) throw new Error("Missing MusicNet split");
  (track.split === "train" ? train : previouslyEvaluated).push(track);
}
for await (const track of inputs(groove)) {
  (developmentDrummers.includes(track.id.split("/")[0]) ? drumTrain : drumTest).push(track);
}
if (train.length !== 15 || previouslyEvaluated.length !== 5 || !drumTrain.length || !drumTest.length) {
  throw new Error("Unexpected tuning or comparison cohort");
}
const tuning = candidates.map(parameters => {
  const { macroF1 } = summarize(train.map(track => score(track, parameters)));
  const { strongRecall } = summarize(drumTrain.map(track => score(track, parameters)));
  return { ...parameters, macroF1, strongRecall };
});
const permitted = tuning.filter(row => row.strongRecall >= .95);
if (!permitted.length) throw new Error("No candidate preserved the development accent floor");
const { radiusMs, ratio } = permitted.reduce((best, row) => row.macroF1 > best.macroF1 ? row : best);
const chosen = { radiusMs, ratio };

const newWorks = [];
const seen = new Set([...train, ...previouslyEvaluated].map(track => track.id));
for await (const track of inputs(extraMusicnet)) {
  if (seen.has(track.id) || track.split !== "train") throw new Error("Invalid new-work sample: " + track.id);
  seen.add(track.id);
  newWorks.push(track);
}
if (newWorks.length !== 6) throw new Error("Expected six distinct new works");
const synthetic = [];
for await (const track of inputs()) synthetic.push(track);

const result = {};
for (const [name, tracks] of Object.entries({ train, previouslyEvaluated, drumTrain, drumTest, newWorks, synthetic })) {
  const rows = tracks.map(track => ({ id: track.id, before: score(track, baseline), after: score(track, chosen) }));
  result[name] = { before: summarize(rows.map(row => row.before)), after: summarize(rows.map(row => row.after)), rows };
}
// Characterize the frozen filter on isolated, aligned click pairs at three relative levels.
const doublets = [];
for (const gapMs of [30, 40, 50, 55, 60, 65, 70, 80, 100, 120, 150, 200]) {
  for (const secondGain of [.25, .6, 1]) {
    const samples = new Float32Array(sampleRate);
    const first = Math.round(.4 * sampleRate);
    const truth = [first, first + Math.round(gapMs * sampleRate / 1000)];
    for (const [index, start] of truth.entries()) {
      const gain = index === 0 ? .8 : secondGain;
      for (let i = 0; i < .024 * sampleRate; i++) {
        samples[start + i] += gain * Math.exp(-i / 100) * Math.cos(2 * Math.PI * 320 * i / sampleRate);
      }
    }
    const track = { truth, accents: null, peaks: extractPeaks(samples) };
    const before = score(track, baseline), after = score(track, chosen);
    doublets.push({ gapMs, secondGain, beforeHits: before.hit, afterHits: after.hit });
  }
}
console.log(JSON.stringify({ sampleRate, toleranceFrames: sampleRate * .050, developmentDrummers, tuning, chosen, result, doublets }, null, 2));
