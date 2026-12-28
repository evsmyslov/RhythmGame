// Run on the prepared, hash-checked MusicNet and Groove corpora. Never log PCM.
import assert from "node:assert/strict";
import { recordings } from "../fixtures/phrase-recordings.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sparsePlan, preserveSparse } from "./sparse-phrases.js";
import { chartHandler } from "../fixtures/chart-harness.js";
import { checkChart } from "../fixtures/chart-invariants.js";
import { inspectChart } from "../fixtures/chart-contacts.js";
import { measureFingerDemand } from "../fixtures/finger-demand.js";
import { inspectSignal } from "../fixtures/inspect-signal.js";
import { rememberPhrases } from "./phrase-memory.js";

const generate = await chartHandler();
const rate = 16000;
const directories = process.argv.slice(2);
const source = directories.shift();
const pinned = source === "--incompetech";
const mp3 = pinned || source === "--mp3";
assert.ok(directories.length, "Pass MusicNet root (or --mp3 / --incompetech) and prepared directories");
const slots = [0, 1, 2, 3];

// Independent of detected attacks, chart selection and lanes. Use exactly the
// same onset grouping as the prepared MusicNet corpus, including whole chords.
function references(track) {
  const file = join(source, track.split + "_labels", track.id.split("/")[1] + ".csv");
  const rows = readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1)
    .map(t => t.split(",").slice(0, 4).map(Number)).sort((a, b) => a[0] - b[0]);
  const groups = [];
  for (const [frame, , instrument, pitch] of rows) {
    const n = Math.round(frame / 44100 * rate);
    if (n >= track.samples.length) continue;
    if (!groups.length || n - groups.at(-1).n > .030 * rate) groups.push({ n, voices: [] });
    groups.at(-1).voices.push(instrument + "." + pitch);
  }
  assert.deepEqual(groups.map(g => g.n), track.truth);
  const seen = new Map(), pairs = [];
  const keys = groups.map(g => g.voices.sort().join("/"));
  for (let i = 0; i + 4 <= groups.length; i++) {
    const figure = keys.slice(i, i + 4);
    if (new Set(figure).size < 2) continue;
    const times = slots.map(k => groups[i + k].n / rate);
    if (times.some((t, k) => k && (t - times[k - 1] < .12 || t - times[k - 1] > .9))) continue;
    const key = figure.join("-"), history = seen.get(key) ?? [];
    const prev = history.findLast(a => a.i + 4 <= i &&
      times.every((t, k) => Math.abs(t - times[0] - a.times[k] + a.times[0]) <= .09));
    if (prev) pairs.push([...prev.times, ...times]);
    history.push({ i, times });
    seen.set(key, history);
  }
  return pairs;
}

function nearest(seq, t) {
  let l = 0, r = seq.length;
  while (l < r) {
    const mid = (l + r) >> 1;
    if (seq[mid].time < t) l = mid + 1;
    else r = mid;
  }
  if (l && (!seq[l] || t - seq[l - 1].time < seq[l].time - t)) l--;
  return seq[l] && Math.abs(seq[l].time - t) <= .05 ? l : -1;
}

// Score only playable common positions. Count regressions even when a
// neighbouring overlapping pair improved. No attribution of human preference.
function evaluate(pairs, before, after, stats) {
  let tail = -Infinity;
  const tap = before.map((note, h) => {
    tail = Math.max(tail, note.path?.at(-1).time ?? -Infinity);
    return note.time > tail && note.time !== before[h - 1]?.time && note.time !== before[h + 1]?.time;
  });
  for (const times of pairs) {
    const at = times.map(t => nearest(before, t));
    if (at.every(h => h >= 0)) stats.allEight++;
    const shared = slots.filter(k => tap[at[k]] && tap[at[k + 4]]);
    if (shared.length < 2) continue;
    stats.comparable++;
    stats.positions += shared.length;
    const count = notes => shared.filter(k => notes[at[k]].lane === notes[at[k + 4]].lane).length;
    const old = count(before), next = count(after);
    stats.before += old;
    stats.after += next;
    if (next > old) stats.better++;
    if (next < old) stats.worse++;
  }
}

function stats() {
  return Array.from({ length: 5 }, () => ({ charts: 0, changedFromPrevious: 0, different: 0, transfers: 0, moved: 0,
    allEight: 0, comparable: 0, positions: 0, before: 0, after: 0, better: 0, worse: 0 }));
}

function compare(samples, pairs, report) {
  const { peaks, attacks } = inspectSignal(samples);
  const prior = sparsePlan(samples, rate, attacks, { checkBacking: false });
  const plan = sparsePlan(samples, rate, attacks);
  for (let level = 1; level <= 5; level++) {
    const base = generate(samples, rate, level).notes;
    const order = rememberPhrases(base, samples, rate, level, { peaks, wideUpper: "order" });
    const previous = preserveSparse(order, level, prior);
    const result = preserveSparse(order, level, plan);
    const { notes } = result;
    checkChart(notes, samples.length / rate);
    assert.equal(notes.length, base.length);
    let moved = 0;
    for (const [h, note] of notes.entries()) {
      assert.equal(note.time, base[h].time);
      assert.equal(note.path, base[h].path);
      assert.equal(note.accent, base[h].accent);
      if (note.path || note.time === base[h - 1]?.time || note.time === base[h + 1]?.time) {
        assert.equal(note.lane, base[h].lane);
      }
      if (note.lane !== order.notes[h].lane) moved++;
    }
    assert.equal(result.changed - order.changed, moved);
    assert.equal(inspectChart(notes).contacts.length, 0);
    assert.ok(measureFingerDemand(notes, { level }).peakIncludingTails <= 2);
    const row = report[level - 1];
    row.charts++;
    if (previous.notes.some((n, h) => n.lane !== notes[h].lane)) row.changedFromPrevious++;
    if (moved) row.different++;
    row.transfers += result.phrases.length - order.phrases.length;
    row.moved += moved;
    if (pairs.length) evaluate(pairs, order.notes, notes, row);
  }
  const frames = peaks.map(frame => ({ time: frame / rate }));
  return pairs.filter(times => times.every(t => nearest(frames, t) >= 0)).length;
}

for (const directory of directories) {
  const full = stats(), lab = stats();
  let tracks = 0, referencesFound = 0, detected = 0;
  for await (const track of recordings(directory, { mp3, pinned })) {
    const pairs = track.corpus === "musicnet" ? references(track) : [];
    tracks++;
    referencesFound += pairs.length;
    detected += compare(track.samples, pairs, full);
    const step = 60 * rate;
    for (let start = 0; start + 4 * rate <= track.samples.length; start += step) {
      compare(track.samples.subarray(start, start + step), [], lab);
    }
  }
  console.log(JSON.stringify({ directory, tracks, referencesFound, detected, full, lab }));
}
