import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRecording, timingSections } from "../../dist/pcm-analysis.js";
import { sampleRate } from "./click-track.js";
import { rhythmScores, renderRhythmScore } from "./rhythm-corpus.js";

export async function* annotatedRecordings(directory) {
  if (directory) {
    const index = JSON.parse(await readFile(join(directory, "index.json"), "utf8"));
    if (index.sampleRate !== sampleRate) throw new Error("Unexpected corpus sample rate");
    for (const track of index.tracks) {
      const bytes = await readFile(join(directory, track.pcm));
      if (bytes.length !== track.frames * 4) throw new Error("PCM length mismatch for " + track.id);
      const samples = new Float32Array(track.frames);
      for (let i = 0; i < samples.length; i++) samples[i] = bytes.readFloatLE(i * 4);
      if (index.corpus === "musicnet") {
        if (!Array.isArray(track.onsetFrames) || track.accentFrames !== null || track.beatFrames !== null) {
          throw new Error("Expected MusicNet score onsets with unannotated accents and beat times");
        }
        for (const [i, frame] of track.onsetFrames.entries()) {
          if (!Number.isSafeInteger(frame) || frame < 0 || frame >= track.frames || (i && frame <= track.onsetFrames[i - 1])) {
            throw new Error("Unordered or out-of-range MusicNet onset in " + track.id);
          }
        }
        yield { id: track.id, samples, truth: track.onsetFrames, accents: null, beats: null,
          corpus: "musicnet", title: track.title, source: track.source, split: track.split };
        continue;
      }
      if (!Number.isSafeInteger(track.quarterUs) || track.quarterUs <= 0) {
        throw new Error("Invalid MIDI quarter-note duration for " + track.id);
      }
      const truth = track.attacks.map(([frame]) => frame);
      const accents = track.attacks.filter(([, velocity]) => velocity >= 100).map(([frame]) => frame);
      const beats = [];
      for (let k = 0; ; k++) {
        const frame = Math.round(k * track.quarterUs * sampleRate / 1e6);
        if (frame >= track.frames) break;
        beats.push(frame);
      }
      yield { id: track.id, samples, truth, accents, beats, corpus: "groove" };
    }
  } else {
    for (const score of rhythmScores) {
      const { samples, onsets, beats } = renderRhythmScore(score);
      const truth = onsets.map(onset => onset.frame);
      const accents = onsets.filter(onset => onset.voice === "K").map(onset => onset.frame);
      yield { id: score.id, samples, truth, accents, beats: onsets.length ? beats : [] };
    }
  }
}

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
