import { performance } from "node:perf_hooks";
import { cpus } from "node:os";
import { chartHandler } from "../fixtures/chart-harness.js";
import { phraseScore, layeredScore } from "../fixtures/phrase-score.js";
import { inspectSignal } from "../fixtures/inspect-signal.js";
import { rememberPhrases } from "./phrase-memory.js";

const generate = await chartHandler();
const level = 2;
const cases = {
  returning: phraseScore(),
  displaced: phraseScore({ beat: .57, notes: [247, 392, 185, 294], gain: .76, positions: [0, .875, 2, 3] }),
  different: phraseScore({ order: [0, 1] }),
  uniform: phraseScore({ notes: [220, 220, 220, 220], order: [0, 0] })
};
// The accompaniment repeats underneath a *different* high line.
for (const volume of [.04, .08, .15, .30]) cases["mix-" + volume] = layeredScore(volume);
const unseen = { beat: .46, backing: [131, 196, 165, 196], line: [523, 784, 587, 698] };
cases.newMix = layeredScore(.18, unseen);
cases.sameMix = layeredScore(.18, { ...unseen, order: [0, 0] });

for (const [id, { samples, rate, attacks }] of Object.entries(cases)) {
  const { notes } = generate(samples, rate, level);
  const { peaks } = inspectSignal(samples);
  const report = {};
  for (const mode of ["original", "intervals", "spectrum"]) {
    const result = mode === "original" ? { notes, changed: 0 }
      : rememberPhrases(notes, samples, rate, level, { peaks, rhythmOnly: mode === "intervals" });
    const lanes = times => times.map(t => result.notes.find(n => Math.abs(n.time - t) <= .05)?.lane);
    const first = lanes(attacks[0]);
    report[mode] = { changed: result.changed, equal: lanes(attacks.at(-1)).filter((lane, i) =>
      lane !== undefined && lane === first[i]).length, total: first.length };
  }
  console.log(id, JSON.stringify(report));
}

// Balanced pairs. Same accompaniment, level and low noise floor, either a
// repeated line or its cyclic permutation. Count missing chart heads separately.
const basses = [[98, 147, 123.47, 164.81], [130.81, 174.61, 110, 196],
  [164.81, 220, 123.47, 146.83], [110, 138.59, 185, 164.81]];
const melodies = [[493.88, 739.99, 622.25, 880], [587.33, 659.25, 523.25, 698.46],
  [440, 493.88, 554.37, 659.25], [987.77, 830.61, 1046.50, 739.99]];
for (const volume of [.06, .08, .12, .20]) {
  const stats = () => ({ complete: 0, detected: 0, transferred: 0 });
  const report = { volume, same: stats(), different: stats() };
  for (const [i, backing] of basses.entries()) {
    for (const [j, line] of melodies.entries()) {
      for (const change of [0, 1]) {
        const beat = [.44, .48, .52, .56][(i + j) % 4];
        const { samples, rate, attacks } = layeredScore(volume, { backing, line, beat, order: [0, change] });
        let x = 2701;
        for (let k = 0; k < samples.length; k++) {
          x = (Math.imul(1664525, x) + 1013904223) >>> 0;
          samples[k] += .002 * (x / 4294967296 - .5);
        }
        const { notes } = generate(samples, rate, level);
        const reference = attacks.flat();
        if (notes.length !== reference.length || notes.some((n, k) => Math.abs(n.time - reference[k]) > .05)) continue;
        const arm = change ? report.different : report.same;
        arm.complete++;
        const { peaks } = inspectSignal(samples);
        const result = rememberPhrases(notes, samples, rate, level, { peaks });
        if (result.phrases.length) arm.detected++;
        if (result.changed) arm.transferred++;
      }
    }
  }
  console.log("16 pairs", JSON.stringify(report));
}

const { samples, rate } = phraseScore({ order: Array.from({length: 23}, (_, i) => i % 2) });
const { peaks } = inspectSignal(samples); // Already available in the lab. Excluded in both arms.
const runs = { baseline: [], withMemory: [] };
for (let i = -6; i < 30; i++) {
  for (const mode of i % 2 ? ["baseline", "withMemory"] : ["withMemory", "baseline"]) {
    const start = performance.now();
    const { notes } = generate(samples, rate, level);
    if (mode === "withMemory") rememberPhrases(notes, samples, rate, level, { peaks });
    if (i >= 0) runs[mode].push(performance.now() - start);
  }
}
console.log(process.version, cpus()[0].model, samples.length / rate, "s", rate, "Hz", level, "stars");
for (const [mode, times] of Object.entries(runs)) {
  times.sort((a,b) => a-b);
  const p = fraction => times[Math.ceil(fraction * times.length) - 1].toFixed(2);
  console.log(mode, times.length, "runs, p50", p(.5), "ms, p95", p(.95), "ms");
}
