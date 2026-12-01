import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { rhythmScores, renderRhythmScore } from "../tests/fixtures/rhythm-corpus.js";
import { matchFrames } from "../tests/fixtures/onset-metrics.js";

const generate = await chartHandler();
const tolerance = sampleRate * .050;
const rows = [];
for (const score of rhythmScores) {
  const { samples, onsets } = renderRhythmScore(score);
  const truth = onsets.map(onset => onset.frame);
  const accents = onsets.filter(onset => onset.voice === "K").map(onset => onset.frame);
  for (const difficulty of [1, 2, 3, 4, 5]) {
    const chart = generate(samples, sampleRate, difficulty);
    // A chord has several lanes at the same instant. A slide contributes its head.
    const heads = [...new Set(chart.notes.map(note => Math.round(note.time * sampleRate)))].sort((a, b) => a - b);
    const matches = matchFrames(truth, heads, tolerance);
    rows.push({ id: score.id, difficulty, introBpm: chart.introGrid?.bpm ?? null,
      heads: heads.length, ...matches, accentHits: matchFrames(accents, heads, tolerance).hit, accents: accents.length });
  }
}
console.log(JSON.stringify({ sampleRate, toleranceFrames: tolerance, rows }, null, 2));
