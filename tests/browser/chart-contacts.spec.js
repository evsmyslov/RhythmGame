import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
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
    const charts = [];
    for (const map of [...catalog, null]) {
      const decoded = map ? await loadMap(map, signal) : await decodeTrack({ demo: true }, signal, update);
      const id = map?.id ?? "neon-pulse";
      if (map) charts.push({ id, source: "authored", difficulty: map.difficulty, notes: map.notes });
      for (let difficulty = 1; difficulty <= 5; difficulty++) {
        const { notes } = await chartTrack(decoded, difficulty, signal, update);
        charts.push({ id, source: "pcm", difficulty, duration: decoded.duration, notes });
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
  await report.locator("#track").selectOption({ label: "Glass Ferry · PCM" });
  const rows = report.locator("#mix tr");
  await expect(rows).toHaveCount(5);
  const easy = charts.find(chart => chart.id === "glass-ferry" && chart.source === "pcm" && chart.difficulty === 1);
  const paths = easy.notes.filter(note => note.path);
  const holds = paths.filter(note => new Set(note.path.map(point => point.lane)).size === 1);
  await expect(rows.first().locator("td")).toHaveText(["1★", String(easy.notes.length), String(holds.length),
    String(paths.length - holds.length), (100 * paths.length / easy.notes.length).toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%", "5–10%"]);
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
  await report.locator("#track").selectOption({ label: "silence" });
  await expect(report.locator("#listen")).toBeHidden();
  expect(await report.pageErrors()).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});
