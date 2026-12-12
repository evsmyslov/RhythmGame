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

function countGroups(sections, variant) {
  return {
    sections: sections.length,
    original: sections.reduce((sum, s) => sum + s.original, 0),
    kept: sections.reduce((sum, s) => sum + s[variant], 0),
    emptied: sections.filter(s => !s[variant]).length
  };
}

for (const directory of directories) {
  const rows = [];
  for await (const { id, samples } of annotatedRecordings(directory)) {
    const { notes } = generate(samples, sampleRate, 1);
    const paths = notes.filter(n => n.path);
    const levels = paths.map(n => rms(samples, n.time + .1, n.path.at(-1).time));
    const bySection = new Map();
    const sectionLevels = paths.map(note => {
      const start = 4 * Math.floor(note.time / 4);
      if (!bySection.has(start)) {
        bySection.set(start, { level: rms(samples, start, start + 4), original: 0, paired: 0, local: 0, relativePairs: 0, absoluteQuota: 0 });
      }
      const section = bySection.get(start);
      section.original++;
      return section.level;
    });
    const { paired, local } = easyPatternVariants(notes, levels, sectionLevels);
    // Cross the allocation rule with the strength metric. A unit denominator
    // gives the same quota and grouping as local, ranked by absolute RMS.
    const relative = levels.map((value, i) => sectionLevels[i] > 0 ? value / sectionLevels[i] : 0);
    const relativePairs = easyPatternVariants(notes, relative).paired;
    const absoluteQuota = easyPatternVariants(notes, levels, levels.map(() => 1)).local;
    const variants = Object.entries({ paired, local, relativePairs, absoluteQuota });
    const quotaChanges = [];
    for (const [i, note] of notes.entries()) {
      if (Boolean(local[i].path) !== Boolean(absoluteQuota[i].path)) {
        quotaChanges.push({ time: note.time, lane: note.lane, keptBy: local[i].path ? "local" : "absoluteQuota" });
      }
      for (const [name, candidate] of variants) {
        assert.equal(candidate[i].time, note.time);
        assert.equal(candidate[i].lane, note.lane);
        if (!candidate[i].path) continue;
        assert.deepEqual(candidate[i].path, note.path);
        bySection.get(4 * Math.floor(note.time / 4))[name]++;
      }
    }
    const sections = [...bySection.values()].sort((a, b) => a.level - b.level);
    const split = Math.floor(sections.length / 2);
    const inRange = count => notes.length > 0 && count * 100 >= 5 * notes.length && count * 100 <= 10 * notes.length;
    function summarize(name) {
      const quiet = countGroups(sections.slice(0, split), name);
      const loud = countGroups(sections.slice(split), name);
      const kept = quiet.kept + loud.kept;
      return { kept, inRange: inRange(kept), quiet, loud };
    }
    const pairs = summarize("paired");
    const localStats = summarize("local");
    const relativeStats = summarize("relativePairs");
    const quotaStats = summarize("absoluteQuota");
    assert.equal(pairs.kept, relativeStats.kept);
    assert.equal(localStats.kept, quotaStats.kept);
    rows.push({ id, heads: notes.length, original: paths.length, paired: pairs.kept, inRange: pairs.inRange,
      quiet: pairs.quiet, loud: pairs.loud, local: localStats, relativePairs: relativeStats, absoluteQuota: quotaStats, quotaChanges });
  }
  console.log(JSON.stringify(rows));
}
