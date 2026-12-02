import { analyzeRecording } from "../../dist/pcm-analysis.js";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { sampleRate } from "../fixtures/click-track.js";
import { matchFrames } from "../fixtures/onset-metrics.js";

export function extractPeaks(samples) {
  const analysis = analyzeRecording(samples, sampleRate);
  return analysis?.peaks.map(peak => ({
    frame: Math.round(peak.time * sampleRate), strength: peak.strength / analysis.maxStrength
  })) ?? [];
}

export async function* inputs(directory) {
  for await (const { id, samples, truth, accents, split } of annotatedRecordings(directory)) {
    yield { id, truth, accents, split, peaks: extractPeaks(samples) };
  }
}

export function scoreFrames(track, detected) {
  const tolerance = sampleRate * .050;
  const { hit, extra, missed, f1 } = matchFrames(track.truth, detected, tolerance);
  return { hit, extra, missed, f1,
    strongHits: track.accents && matchFrames(track.accents, detected, tolerance).hit,
    strongCount: track.accents?.length ?? null };
}
