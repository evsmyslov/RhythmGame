import { readFile, writeFile } from "node:fs/promises";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { annotatedRecordings, inspectSignal } from "../tests/fixtures/rhythm-inspection.js";
import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { inspectChart } from "../tests/fixtures/chart-contacts.js";
import { crossing } from "../tests/fixtures/slide-segments.js";
import { laneAt } from "../dist/game-field.js";

const [output, directory, mode] = process.argv.slice(2);
const excerpt = mode === "--musicnet-example";
if (!output || (mode && !excerpt)) throw new Error("Usage: node scripts/inspect-chart.js OUTPUT [PCM_DIRECTORY [--musicnet-example]]");
const exampleFile = new URL("../tests/fixtures/musicnet-1819-opening.json", import.meta.url);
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
for await (const { id, samples, truth, accents, beats, corpus, title, source } of annotatedRecordings(directory)) {
  if (excerpt && id !== "musicnet/1819") continue;
  const fullDuration = samples.length / sampleRate;
  const duration = excerpt ? 8 : fullDuration;
  const maps = [];
  for (let difficulty = 1; difficulty <= 5; difficulty++) {
    const { notes } = generate(samples, sampleRate, difficulty);
    const map = gestures(excerpt ? notes.filter(note => note.time < duration) : notes);
    if (excerpt) map.contacts = map.contacts.filter(contact => contact.time < duration);
    maps.push(map);
  }
  const { peaks, sections, gridFrames } = inspectSignal(samples);
  const windowFrames = frames => excerpt && frames ? frames.filter(frame => frame < duration * sampleRate) : frames;
  tracks.push({ id, duration, excerptOf: excerpt ? fullDuration : undefined, corpus, title, source,
    truth: windowFrames(truth), accents: windowFrames(accents), beats: windowFrames(beats),
    peaks: windowFrames(peaks), gridFrames: windowFrames(gridFrames),
    sections: excerpt ? sections.filter(section => section.start < duration) : sections, maps });
  if (excerpt) break;
}
if (excerpt) {
  if (!tracks.length) throw new Error("Missing MusicNet 1819 in the supplied corpus");
  await writeFile(output, JSON.stringify(tracks[0], null, 2) + "\n");
} else {
  if (!directory) tracks.push(JSON.parse(await readFile(exampleFile, "utf8")));
  tracks.push({ id: "PW-022 · контроль пересечения", duration: 4, truth: [], accents: [], beats: [],
    peaks: [], sections: [], gridFrames: [], maps: [gestures(crossing)] });
  const template = await readFile(new URL("./chart-inspector.html", import.meta.url), "utf8");
  const data = JSON.stringify({ sampleRate, tracks }).replaceAll("<", "\\u003c");
  await writeFile(output, template.replace("<!--REPORT-DATA-->", () => data));
}
