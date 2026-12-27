// Run on the prepared, hash-checked MusicNet and Groove corpora. Never log PCM.
import assert from "node:assert/strict";
import { annotatedRecordings } from "../fixtures/rhythm-inspection.js";
import { chartHandler } from "../fixtures/chart-harness.js";
import { checkChart } from "../fixtures/chart-invariants.js";
import { inspectChart } from "../fixtures/chart-contacts.js";
import { measureFingerDemand } from "../fixtures/finger-demand.js";
import { inspectSignal } from "../fixtures/inspect-signal.js";
import { rememberPhrases } from "./phrase-memory.js";

const generate = await chartHandler();
const rate = 16000;
const directories = process.argv.slice(2);
const pinned = directories[0] === "--incompetech";
const mp3 = pinned || directories[0] === "--mp3";
if (mp3) directories.shift();
assert.ok(directories.length, "Pass one or more prepared corpus directories");

// Decode packaged tracks or a local directory of public mixes through the lab.
async function* recordings(directory) {
  if (!mp3) return yield* annotatedRecordings(directory);
  const { chromium } = await import("playwright");
  const { startLab } = await import("../../scripts/phrase-lab/server.js");
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const files = (await readdir(directory)).filter(f => f.endsWith(".mp3")).sort();
  assert.ok(files.length, "No MP3 files");
  if (pinned) {
    const { createHash } = await import("node:crypto");
    const manifest = new URL("../fixtures/incompetech-phrases.csv", import.meta.url);
    const rows = (await readFile(manifest, "utf8")).trim().split(/\r?\n/).slice(1);
    const hashes = new Map(rows.map(row => row.split(",")));
    assert.deepEqual(files, [...hashes.keys()].sort());
    for (const file of files) {
      const bytes = await readFile(join(directory, file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), hashes.get(file), file);
    }
  }
  const browser = await chromium.launch();
  try {
    const server = await startLab();
    try {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:" + server.address().port);
      for (const id of files) {
        await page.setInputFiles("#recording", join(directory, id));
        const data = await page.evaluate(async () => {
          const { decodeTrack } = await import("/audio.js");
          const file = document.getElementById("recording").files[0];
          const { buffer } = await decodeTrack({ file }, new AbortController().signal, () => {});
          const { inspectPCM } = await import("/tests/fixtures/inspect-signal.js");
          const pcm = inspectPCM(buffer);
          return new Uint8Array(pcm.buffer).toBase64();
        });
        const bytes = Buffer.from(data, "base64");
        yield { id, samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4) };
      }
    } finally {
      server.close();
    }
  } finally {
    await browser.close();
  }
}

function check(base, notes, duration, level) {
  checkChart(notes, duration);
  assert.equal(notes.length, base.length);
  for (const [i, n] of notes.entries()) {
    assert.equal(n.time, base[i].time);
    assert.equal(n.path, base[i].path);
  }
  assert.equal(inspectChart(notes).contacts.length, 0);
  assert.ok(measureFingerDemand(notes, { level }).peakIncludingTails <= 2);
}

function stats() {
  return { charts: 0, heads: 0, transfers: 0, wideTransfers: 0, differentCharts: 0, differentHeads: 0 };
}

function compare(pcm, { id, truth, corpus }, start, mode, report) {
  const { peaks } = inspectSignal(pcm);
  for (let level = 1; level <= 5; level++) {
    const { notes } = generate(pcm, rate, level);
    const current = rememberPhrases(notes, pcm, rate, level, { peaks });
    check(notes, current.notes, pcm.length / rate, level);
    let short, sustained;
    for (const wideUpper of ["raw", "tail", "sustain", "order"]) {
      const totals = report[wideUpper];
      const pairs = new Map();
      const wide = rememberPhrases(notes, pcm, rate, level, { peaks, wideUpper,
        onWidePair(a, b, conflict) { pairs.set(a + "/" + b, { a, b, conflict }); } });
      check(notes, wide.notes, pcm.length / rate, level);
      if (wideUpper === "tail") short = wide.notes;
      if (wideUpper === "sustain") {
        sustained = wide.notes;
        const changed = short.filter((n, i) => n.lane !== wide.notes[i].lane);
        if (changed.length) {
          totals.changedFromTail++;
          totals.headsFromTail += changed.length;
          console.log(JSON.stringify({ mode, id, start: start / rate, level, fromTail: changed.map(n => n.time) }));
        }
      }
      if (wideUpper === "order") {
        const changed = sustained.filter((n, i) => n.lane !== wide.notes[i].lane);
        if (changed.length) {
          totals.changedFromSustain++;
          totals.headsFromSustain += changed.length;
          console.log(JSON.stringify({ mode, id, start: start / rate, level, fromSustain: changed.map(n => n.time) }));
        }
      }
      const differences = notes.flatMap((n, i) =>
        current.notes[i].lane === wide.notes[i].lane ? [] : [n.time]);
      totals.charts++;
      totals.heads += notes.length;
      totals.transfers += current.changed;
      totals.wideTransfers += wide.changed;
      if (wideUpper === "raw") {
        totals.widePairs += pairs.size;
        for (const { a, b, conflict } of pairs.values()) {
          if (!conflict) continue;
          totals.vetoes++;
          if (corpus === "groove" && [a, b].every(t =>
            truth.some(frame => Math.abs(frame - start - t * rate) <= .035 * rate))) totals.supported++;
        }
      }
      if (differences.length) {
        totals.differentCharts++;
        totals.differentHeads += differences.length;
        console.log(JSON.stringify({ wideUpper, mode, id, start: start / rate, level, differences }));
      }
    }
  }
}

for (const directory of directories) {
  const report = () => ({
    raw: { ...stats(), widePairs: 0, vetoes: 0, supported: 0 },
    tail: stats(),
    sustain: { ...stats(), changedFromTail: 0, headsFromTail: 0 },
    order: { ...stats(), changedFromSustain: 0, headsFromSustain: 0 }
  });
  const full = report(), lab = report();
  let tracks = 0;
  for await (const track of recordings(directory)) {
    tracks++;
    const { samples } = track;
    compare(samples, track, 0, "full", full);
    const step = 60 * rate;
    for (let start = 0; start + 4 * rate <= samples.length; start += step) {
      compare(samples.subarray(start, start + step), track, start, "lab", lab);
    }
  }
  console.log(JSON.stringify({ directory, tracks, full, lab }));
}
