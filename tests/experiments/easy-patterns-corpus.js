import assert from "node:assert/strict";
import { sampleRate } from "../fixtures/click-track.js";
import { chartHandler } from "../fixtures/chart-harness.js";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { easyPatternVariants } from "./easy-patterns.js";

const directories = process.argv.slice(2);
if (!directories.length) throw new Error("Supply one or more prepared PCM corpus directories");
const generate = await chartHandler();

function rms(samples, from, to) {
  const start = Math.ceil(from * sampleRate);
  const end = Math.min(samples.length, Math.ceil(to * sampleRate));
  let power = 0;
  for (let i = start; i < end; i++) power += samples[i] * samples[i];
  return Math.sqrt(power / Math.max(1, end - start));
}

function countGroups(sections) {
  return {
    sections: sections.length,
    original: sections.reduce((sum, s) => sum + s.original, 0),
    kept: sections.reduce((sum, s) => sum + s.kept, 0),
    emptied: sections.filter(s => !s.kept).length
  };
}

for (const directory of directories) {
  const rows = [];
  for await (const { id, samples } of annotatedRecordings(directory)) {
    const { notes } = generate(samples, sampleRate, 1);
    const paths = notes.filter(n => n.path);
    const levels = paths.map(n => rms(samples, n.time + .1, n.path.at(-1).time));
    const { paired } = easyPatternVariants(notes, levels);
    const bySection = new Map();
    for (const [i, note] of notes.entries()) {
      assert.equal(paired[i].time, note.time);
      assert.equal(paired[i].lane, note.lane);
      if (!note.path) continue;
      const start = 4 * Math.floor(note.time / 4);
      if (!bySection.has(start)) bySection.set(start, { level: rms(samples, start, start + 4), original: 0, kept: 0 });
      const section = bySection.get(start);
      section.original++;
      if (paired[i].path) section.kept++;
    }
    const sections = [...bySection.values()].sort((a, b) => a.level - b.level);
    const split = Math.floor(sections.length / 2);
    const kept = paired.filter(n => n.path).length;
    rows.push({ id, heads: notes.length, original: paths.length, paired: kept,
      inRange: notes.length > 0 && kept * 100 >= 5 * notes.length && kept * 100 <= 10 * notes.length,
      quiet: countGroups(sections.slice(0, split)), loud: countGroups(sections.slice(split)) });
  }
  console.log(JSON.stringify(rows));
}
