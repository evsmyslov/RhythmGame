// Controlled edits, not intact performances. Repeat the same four Groove hits.
// Keep or rotate four MusicNet excerpts, with identical timing and gain in both arms.
import assert from "node:assert/strict";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { chartHandler } from "../fixtures/chart-harness.js";
import { inspectSignal } from "../fixtures/inspect-signal.js";
import { sparsePlan, preserveSparse } from "./sparse-phrases.js";
import { rememberPhrases } from "./phrase-memory.js";

const [drums, music, set = "main"] = process.argv.slice(2);
assert.ok(drums && music, "Pass prepared Groove and MusicNet directories");
const generate = await chartHandler();
const series = {
  sparse: { period: .24, first: .040, delays: [.040, .052, .064, .076], durations: [.14], gains: [.12, .26] },
  late: { period: .245, first: .066, delays: [.026, .058, .082, .098], durations: [.17], gains: [.08, .18, .32] },
  shuffled: { period: .225, first: .050, delays: [.036, .059, .079, .094], durations: [.13], gains: [.10, .19] },
  soft: { period: .26, first: .050, delays: [.036, .059, .079, .094], durations: [.13], gains: [.10, .19] },
  main: { period: .5, first: .064, delays: [.119, .139, .159, .179], durations: [.16], gains: [.12, .26] },
  reverse: { period: .48, first: .201, delays: [.052, .079, .117, .144], durations: [.12, .20, .27], gains: [.12, .26] },
  middle: { period: .53, first: .222, delays: [.067, .091, .121, .155], durations: [.19, .25, .29], gains: [.16, .23] },
  ending: { period: .54, first: .213, delays: [.060, .083, .117, .149], durations: [.18, .24, .30], gains: [.15, .25] }
};
assert.ok(Object.hasOwn(series, set), "Expected one of " + Object.keys(series).join(", "));
const shuffle = set === "shuffled" || set === "soft";
const thinned = set === "sparse" || set === "late" || shuffle;
const { period, first, delays, durations, gains } = series[set];
const rate = 16000;
const variation = set === "ending" ? [0, 1, 3, 2] : shuffle ? [2, 0, 3, 1] : [1, 2, 3, 0];

async function cuts(directory, corpus, duration) {
  const lines = [];
  for await (const track of annotatedRecordings(directory)) {
    assert.equal(track.corpus, corpus);
    const frames = track.accents ?? track.truth;
    const line = [];
    let last = set === "middle" ? track.samples.length / 2 : set === "ending" ? track.samples.length / 4 : -rate;
    if (set === "late") last = Math.floor(track.samples.length / 2);
    if (set === "shuffled") last = Math.floor(track.samples.length / 3);
    if (set === "soft") last = Math.floor(track.samples.length * .4);
    for (const frame of frames) {
      if (frame - last < .4 * rate || frame + Math.round(duration * rate) > track.samples.length) continue;
      const clip = track.samples.slice(frame, frame + Math.round(duration * rate));
      let max = 0;
      for (let i = 0; i < clip.length; i++) {
        clip[i] *= Math.min(1, i / 32, (clip.length - 1 - i) / 320);
        max = Math.max(max, Math.abs(clip[i]));
      }
      if (max < .001) continue;
      line.push(clip.map(v => v / max));
      last = frame;
      if (line.length === 4) break;
    }
    assert.equal(line.length, 4, track.id);
    lines.push(line);
  }
  return lines;
}

function mix(beat, line, gain, change, delay) {
  const samples = new Float32Array((set === "middle" || set === "ending" ? 6 : 5.5) * rate);
  const times = [];
  for (let i = 0; i < 8; i++) {
    const second = i >= 4;
    const time = .55 + i * period + (second ? period : 0);
    times.push(time);
    const start = Math.round(time * rate);
    const offset = Math.round((second ? delay : first) * rate);
    const slot = i % 4;
    const low = beat[slot], high = line[second && change ? variation[slot] : slot];
    // Soften both layers of one attack to exercise thinning even on dense charts.
    const scale = set === "soft" && slot === 1 ? .075 : 1;
    for (let j = 0; j < low.length; j++) {
      samples[start + j] += scale * .70 * low[j];
      samples[start + offset + j] += scale * gain * high[j] * (set !== "main" && second ? .72 : 1);
    }
  }
  return { samples, times };
}

for (const duration of durations) {
  const beats = await cuts(drums, "groove", duration);
  const lines = await cuts(music, "musicnet", duration);
  const levels = shuffle ? [1, 2, 3, 4, 5] : thinned ? [1, 2] : [2];
  for (const level of levels) for (const gain of gains) {
    const stats = () => thinned
      ? { total: 0, eligible: 0, order: 0, early: 0, previous: 0, extra: 0, altered: 0 }
      : { total: 0, complete: 0, control: 0, raw: 0, tail: 0, sustain: 0, order: 0,
      restored: 0, lost: 0, addedByOrder: 0, removedByOrder: 0 };
    const report = { set, duration, gain, same: stats(), rotated: stats() };
    if (thinned) report.level = level;
    for (const [i, line] of lines.entries()) {
      for (const [j, delay] of delays.entries()) {
        const beat = beats[(i + j * 5) % beats.length];
        for (const change of [false, true]) {
          const arm = change ? report.rotated : report.same;
          arm.total++;
          const { samples, times } = mix(beat, line, gain, change, delay);
          const { notes } = generate(samples, rate, level);
          if (thinned) {
            // Only compare thinned charts with at least two shared solo taps.
            const slots = times.map(t => notes.filter(n => Math.abs(n.time - t) <= .05));
            if (slots.every(group => group.length)) continue;
            const tap = slots.map(group => group.length === 1 && !group[0].path);
            if (tap.slice(0, 4).filter((yes, k) => yes && tap[k + 4]).length < 2) continue;
            arm.eligible++;
            const { peaks, attacks } = inspectSignal(samples);
            const old = rememberPhrases(notes, samples, rate, level, { peaks, wideUpper: "order" });
            const early = sparsePlan(samples, rate, attacks, { checkBody: false });
            if (preserveSparse(old, level, early).changed > old.changed) arm.early++;
            const prior = sparsePlan(samples, rate, attacks, { checkBacking: false });
            const previous = preserveSparse(old, level, prior);
            const next = preserveSparse(old, level, sparsePlan(samples, rate, attacks));
            if (old.changed) arm.order++;
            if (previous.changed > old.changed) arm.previous++;
            // A new correct prediction must not hide a regression on another mix.
            if (previous.notes.some((n, k) => n.lane !== next.notes[k].lane)) {
              arm.altered++;
              if (!change) assert.fail("Changed a known return " + JSON.stringify({ set, level, i, j, gain }));
            }
            if (next.changed > old.changed) arm.extra++;
            continue;
          }
          if (notes.length !== 8 || notes.some((n, k) => Math.abs(n.time - times[k]) > .05)) continue;
          arm.complete++;
          const { peaks } = inspectSignal(samples);
          let previous;
          for (const mode of ["control", "raw", "tail", "sustain", "order"]) {
            const wideUpper = mode === "control" ? false : mode;
            const moved = rememberPhrases(notes, samples, rate, level, { peaks, wideUpper }).changed > 0;
            if (moved) arm[mode]++;
            if (mode === "sustain" && moved !== previous) arm[moved ? "restored" : "lost"]++;
            if (mode === "order" && moved !== previous) arm[moved ? "addedByOrder" : "removedByOrder"]++;
            previous = moved;
          }
        }
      }
    }
    console.log(JSON.stringify(report));
  }
}
