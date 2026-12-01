import { test, expect } from "@playwright/test";
import { inspectChart } from "../fixtures/chart-contacts.js";
import { fingerDemandReport, measureFingerDemand } from "../fixtures/finger-demand.js";

test("PW-022 inspects authored maps and PCM charts decoded from the shipped tracks", async ({ page }, info) => {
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
        charts.push({ id, source: "pcm", difficulty, notes });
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
  expect(await page.pageErrors()).toEqual([]);
});
