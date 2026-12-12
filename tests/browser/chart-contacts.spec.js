import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { checkChart } from "../fixtures/chart-invariants.js";
import { inspectChart } from "../fixtures/chart-contacts.js";
import { fingerDemandReport, measureFingerDemand } from "../fixtures/finger-demand.js";

test("PW-022/023 inspects shipped tracks and plays their generated patterns offline", async ({ page, context }, info) => {
  await page.goto("./");
  const charts = await page.evaluate(async () => {
    const { catalog } = await import("./catalog.js");
    const { loadMap } = await import("./library.js");
    const { decodeTrack, chartTrack } = await import("./audio.js");
    const signal = new AbortController().signal;
    const update = () => {};
    function rms(buffer, from, to) {
      const end = Math.min(buffer.length, Math.ceil(to * buffer.sampleRate));
      const start = Math.min(end, Math.ceil(from * buffer.sampleRate));
      let power = 0;
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let i = start; i < end; i++) power += samples[i] * samples[i];
      }
      return Math.sqrt(power / Math.max(1, (end - start) * buffer.numberOfChannels));
    }
    const charts = [];
    for (const map of [...catalog, null]) {
      const decoded = map ? await loadMap(map, signal) : await decodeTrack({ demo: true }, signal, update);
      const id = map?.id ?? "neon-pulse";
      if (map) charts.push({ id, source: "authored", difficulty: map.difficulty, notes: map.notes });
      for (let difficulty = 1; difficulty <= 5; difficulty++) {
        const { notes } = await chartTrack(decoded, difficulty, signal, update);
        const paths = map && difficulty === 1 ? notes.filter(note => note.path) : null;
        const bodyRms = paths?.map(note => rms(decoded.buffer, note.time + .1, note.path.at(-1).time));
        const sectionRms = paths?.map(note => {
          const start = 4 * Math.floor(note.time / 4);
          return rms(decoded.buffer, start, start + 4);
        });
        charts.push({ id, source: "pcm", difficulty, duration: decoded.duration, notes, bodyRms, sectionRms });
      }
    }
    return charts;
  });
  const demand = { authored: fingerDemandReport(), pcm: fingerDemandReport() };
  for (const { notes, source, id, difficulty } of charts) {
    measureFingerDemand(notes, { id, difficulty }, demand[source]);
  }
  const results = charts.map(({ notes, ...track }) => ({ ...track, ...inspectChart(notes) }));
  await info.attach("chart-contacts.json", { body: JSON.stringify(results), contentType: "application/json" });
  await info.attach("finger-demand.json", { body: JSON.stringify(demand), contentType: "application/json" });
  for (const source of ["authored", "pcm"]) {
    console.log("PW-022 finger demand", source, JSON.stringify(demand[source]));
    expect(demand[source].firstOverload).toBeNull();
    expect(demand[source].firstBoundaryOverload).toBeNull();
    const group = results.filter(r => r.source === source);
    expect(group.length).toBe(source === "authored" ? 5 : 30);
    const paths = group.reduce((sum, r) => sum + r.paths, 0);
    expect(paths).toBeGreaterThan(0);
    const heads = group.reduce((sum, r) => sum + r.heads, 0);
    const shortest = group.filter(r => r.minRecovery).sort((a, b) => a.minRecovery.seconds - b.minRecovery.seconds)[0];
    console.log("PW-022", source, { charts: group.length, heads, paths,
      shortestRecovery: shortest && { id: shortest.id, difficulty: shortest.difficulty, ...shortest.minRecovery } });
  }
  for (const result of results) {
    const label = `${result.source} ${result.id} ${result.difficulty}★`;
    expect(result.heads, label).toBeGreaterThan(0);
    expect(result.contacts, label).toEqual([]);
    expect(result.simultaneousPaths, label).toBe(0);
  }
  const mapsFile = info.outputPath("bundled-maps.json");
  const reportFile = process.env.PW_CHART_INSPECTOR || info.outputPath("Pulsewake-chart-inspector.html");
  await writeFile(mapsFile, JSON.stringify(charts.filter(chart => chart.source === "pcm" && chart.id !== "neon-pulse")));
  execFileSync(process.execPath, ["scripts/inspect-chart.js", reportFile, "--bundled-maps", mapsFile]);
  const report = await context.newPage();
  await context.setOffline(true);
  await report.setViewportSize({ width: 360, height: 740 });
  await report.setContent(await readFile(reportFile, "utf8"));
  const comparisons = await report.locator("#data").evaluate(el =>
    JSON.parse(el.textContent).tracks.filter(track => track.variants).map(({ id, duration, maps, variants }) =>
      ({ id, duration, original: maps[0].notes, variants })));
  expect(comparisons).toHaveLength(5);
  for (const { id, duration, original, variants } of comparisons) {
    for (const [name, { notes }] of Object.entries(variants)) {
      const label = id + " " + name;
      checkChart(notes, duration);
      expect(notes.map(({ time, lane }) => [time, lane]), label).toEqual(original.map(({ time, lane }) => [time, lane]));
      for (const [i, note] of notes.entries()) {
        if (note.path) expect(note.path, label).toEqual(original[i].path);
      }
      expect(inspectChart(notes).contacts, label).toEqual([]);
      expect(measureFingerDemand(notes, { id, difficulty: 1 }).peakIncludingTails, label).toBeLessThanOrEqual(2);
    }
  }
  await report.locator("#track").selectOption({ label: "Glass Ferry · PCM" });
  const rows = report.locator("#mix tr");
  await expect(rows).toHaveCount(5);
  const easy = charts.find(chart => chart.id === "glass-ferry" && chart.source === "pcm" && chart.difficulty === 1);
  const paths = easy.notes.filter(note => note.path);
  const holds = paths.filter(note => new Set(note.path.map(point => point.lane)).size === 1);
  await expect(rows.first().locator("td")).toHaveText(["1★", String(easy.notes.length), String(holds.length),
    String(paths.length - holds.length), (100 * paths.length / easy.notes.length).toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%", "5–10%"]);
  // Exercise the wider Linux fallback as well as the default font. All six columns
  // must fit without swiping at a typical narrow phone width.
  await report.setViewportSize({ width: 320, height: 740 });
  await report.addStyleTag({ content: ":root { font-family: 'DejaVu Sans', system-ui; }" });
  await report.locator("#patterns").scrollIntoViewIfNeeded();
  await expect(report.locator("#patterns th").last()).toBeInViewport({ ratio: 1 });
  expect(await report.locator(".pattern-table").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await report.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.sectionPlayback = { offset: args[1], duration: args[2], source: this };
      return start.apply(this, args);
    };
  });
  await report.locator("#section").selectOption("1");
  await report.getByRole("button", { name: "Послушать секцию" }).click();
  await expect.poll(() => report.evaluate(() => window.sectionPlayback && [window.sectionPlayback.offset,
    window.sectionPlayback.duration, window.sectionPlayback.source.context.state])).toEqual([4, 4, "running"]);
  await report.locator("#next").click();
  await expect(report.locator("#listen")).toHaveAttribute("aria-pressed", "false");
  await report.locator("#track").selectOption({ label: "Red Shift · PCM" });
  await report.locator("#level").selectOption("1");
  await report.locator("#section").selectOption("1");
  await expect(report.locator("#summary")).toContainText("слайдов 1");
  await report.locator("#listen").click();
  await expect(report.locator("#playhead")).toBeVisible();
  await expect.poll(() => report.locator("#playhead").evaluate(el => parseFloat(el.style.left))).toBeGreaterThan(0);
  await report.locator("#variant").selectOption("spaced");
  await expect(report.locator("#playhead")).toBeHidden();
  await expect(report.locator("#listen")).toHaveAttribute("aria-pressed", "false");
  await expect(report.locator("#section")).toHaveValue("1");
  await expect(report.locator("#summary")).toContainText("слайдов 0 · превращено в одиночные 1");
  await expect(rows.first().locator("td")).toHaveText(["1★", "45", "5", "0", "11,1%", "5–10%"]);
  await report.locator("#variant").selectOption("paired");
  await expect(report.locator("#summary")).toContainText("слайдов 1 · превращено в одиночные 0");
  await expect(rows.first().locator("td")).toHaveText(["1★", "45", "3", "3", "13,3%", "5–10%"]);
  await report.locator("#listen").click();
  await expect.poll(() => report.evaluate(() => window.sectionPlayback.offset)).toBe(4);
  await report.locator("#variant").selectOption("local");
  await expect(report.locator("#summary")).toContainText("слайдов 1 · превращено в одиночные 0");
  await expect(rows.first().locator("td")).toHaveText(["1★", "45", "2", "2", "8,9%", "5–10%"]);
  await report.locator("#section").selectOption("4");
  await expect(report.locator("#summary")).toContainText("слайдов 0 · превращено в одиночные 1");
  await report.locator("#level").selectOption("2");
  await expect(report.locator("#variant")).toBeHidden();
  await expect(report.locator("#playhead")).toBeHidden();
  await expect(rows.first().locator("td")).toHaveText(["1★", "45", "5", "5", "22,2%", "5–10%"]);
  await report.locator("#track").selectOption({ label: "silence" });
  await expect(report.locator("#listen")).toBeHidden();
  expect(await report.pageErrors()).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});
