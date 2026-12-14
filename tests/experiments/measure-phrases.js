import { performance } from "node:perf_hooks";
import { cpus } from "node:os";
import { chartHandler } from "../fixtures/chart-harness.js";
import { phraseScore, layeredScore } from "../fixtures/phrase-score.js";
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
for (const volume of [.08, .15, .30]) cases["mix-" + volume] = layeredScore(volume);
const unseen = { beat: .46, backing: [131, 196, 165, 196], line: [523, 784, 587, 698] };
cases.newMix = layeredScore(.18, unseen);
cases.sameMix = layeredScore(.18, { ...unseen, order: [0, 0] });

for (const [id, { samples, rate, attacks }] of Object.entries(cases)) {
  const { notes } = generate(samples, rate, level);
  const report = {};
  for (const mode of ["original", "intervals", "spectrum"]) {
    const result = mode === "original" ? { notes, changed: 0 }
      : rememberPhrases(notes, samples, rate, level, { rhythmOnly: mode === "intervals" });
    const lanes = times => times.map(t => result.notes.find(n => Math.abs(n.time - t) <= .05)?.lane);
    const first = lanes(attacks[0]);
    report[mode] = { changed: result.changed, equal: lanes(attacks.at(-1)).filter((lane, i) =>
      lane !== undefined && lane === first[i]).length, total: first.length };
  }
  console.log(id, JSON.stringify(report));
}

const { samples, rate } = phraseScore({ order: Array.from({length: 23}, (_, i) => i % 2) });
const runs = { baseline: [], withMemory: [] };
for (let i = -6; i < 30; i++) {
  for (const mode of i % 2 ? ["baseline", "withMemory"] : ["withMemory", "baseline"]) {
    const start = performance.now();
    const { notes } = generate(samples, rate, level);
    if (mode === "withMemory") rememberPhrases(notes, samples, rate, level);
    if (i >= 0) runs[mode].push(performance.now() - start);
  }
}
console.log(process.version, cpus()[0].model, samples.length / rate, "s", rate, "Hz", level, "stars");
for (const [mode, times] of Object.entries(runs)) {
  times.sort((a,b) => a-b);
  const p = fraction => times[Math.ceil(fraction * times.length) - 1].toFixed(2);
  console.log(mode, times.length, "runs, p50", p(.5), "ms, p95", p(.95), "ms");
}
