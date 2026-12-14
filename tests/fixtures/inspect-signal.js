import { analyzeRecording, timingSections } from "../../dist/pcm-analysis.js";
import { sampleRate } from "./click-track.js";

export function inspectSignal(samples) {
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
  return { peaks, sections, gridFrames };
}
