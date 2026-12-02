import { readFile, writeFile } from "node:fs/promises";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { annotatedRecordings, inspectSignal } from "../tests/fixtures/rhythm-inspection.js";
import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { inspectChart } from "../tests/fixtures/chart-contacts.js";
import { crossing } from "../tests/fixtures/slide-segments.js";
import { laneAt } from "../dist/game-field.js";

const [output, directory] = process.argv.slice(2);
if (!output) throw new Error("Usage: node scripts/inspect-chart.js OUTPUT.html [GROOVE_PCM_DIRECTORY]");
const generate = await chartHandler();
function gestures(notes) {
  const { contacts } = inspectChart(notes);
  const positions = new Set(notes.map(note => Math.round(note.time * sampleRate))).size;
  return { notes, positions, contacts: contacts.map(contact => {
    const first = notes[contact.first];
    return { ...contact, lane: laneAt(first.path ?? [first], contact.time) };
  }) };
}

const tracks = [];
for await (const { id, samples, truth, accents, beats } of annotatedRecordings(directory)) {
  const maps = [];
  for (let difficulty = 1; difficulty <= 5; difficulty++) {
    maps.push(gestures(generate(samples, sampleRate, difficulty).notes));
  }
  tracks.push({ id, duration: samples.length / sampleRate, truth, accents, beats,
    ...inspectSignal(samples), maps });
}
tracks.push({ id: "PW-022 · контроль пересечения", duration: 4, truth: [], accents: [], beats: [],
  peaks: [], sections: [], gridFrames: [], maps: [gestures(crossing)] });
const template = await readFile(new URL("./chart-inspector.html", import.meta.url), "utf8");
const data = JSON.stringify({ sampleRate, tracks }).replaceAll("<", "\\u003c");
await writeFile(output, template.replace("<!--REPORT-DATA-->", () => data));
