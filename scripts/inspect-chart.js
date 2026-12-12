import { readFile, writeFile } from "node:fs/promises";
import { sampleRate } from "../tests/fixtures/click-track.js";
import { annotatedRecordings, inspectSignal } from "../tests/fixtures/rhythm-inspection.js";
import { chartHandler } from "../tests/fixtures/chart-harness.js";
import { inspectChart } from "../tests/fixtures/chart-contacts.js";
import { easyPatternVariants } from "../tests/experiments/easy-patterns.js";
import { crossing } from "../tests/fixtures/slide-segments.js";
import { catalog } from "../dist/catalog.js";
import { laneAt } from "../dist/game-field.js";

const [output, input, mode] = process.argv.slice(2);
const bundled = input === "--bundled-maps";
const directory = bundled ? undefined : input;
const excerpt = !bundled && mode === "--musicnet-example";
if (!output || (bundled ? !mode : mode && !excerpt)) {
  throw new Error("Usage: node scripts/inspect-chart.js OUTPUT [PCM_DIRECTORY [--musicnet-example] | --bundled-maps JSON]");
}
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
  if (bundled) {
    const charts = JSON.parse(await readFile(mode, "utf8"));
    for (const song of catalog) {
      const levels = charts.filter(chart => chart.id === song.id && chart.source === "pcm").sort((a, b) => a.difficulty - b.difficulty);
      if (levels.length !== 5 || levels.some((chart, i) => chart.difficulty !== i + 1 || !(chart.duration > 0))) {
        throw new Error("Incomplete difficulty comparison for " + song.id);
      }
      const audio = await readFile(new URL("../dist/" + song.url, import.meta.url));
      const easy = levels[0];
      const variants = Object.fromEntries(Object.entries(easyPatternVariants(easy.notes, easy.bodyRms, easy.sectionRms))
        .map(([id, notes]) => [id, gestures(notes)]));
      tracks.push({ variants, id: song.title + " · PCM", duration: levels[0].duration, audio: audio.toString("base64"),
        truth: null, peaks: [], sections: [], gridFrames: [], maps: levels.map(({ notes }) => gestures(notes)) });
    }
  }
  const template = await readFile(new URL("./chart-inspector.html", import.meta.url), "utf8");
  const data = JSON.stringify({ sampleRate, tracks }).replaceAll("<", "\\u003c");
  await writeFile(output, template.replace("<!--REPORT-DATA-->", () => data));
}
