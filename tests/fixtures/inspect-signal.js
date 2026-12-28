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
  return { peaks, sections, gridFrames, attacks: analysis?.peaks ?? [] };
}

// Follow audio.js monoSamples so the inspector and the released worker see the same 16 kHz PCM.
export function inspectPCM(buffer) {
  const left = buffer.getChannelData(0), right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const pcm = new Float32Array(Math.floor(buffer.length / 2));
  for (let i = 0, f = 0; i < pcm.length; i++, f += 2) {
    pcm[i] = (left[f] + left[f + 1]) * .35 + (right[f] + right[f + 1]) * .15;
  }
  return pcm;
}
