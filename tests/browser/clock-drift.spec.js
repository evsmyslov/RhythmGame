import { test, expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { measureClockSample } from "../fixtures/pcm-clock-sample.js";

const span = process.env.PW_LONG_AUDIO === "1" ? 300 : 6;
const offsetMs = 37;
const stall = process.env.PW_CLOCK_STALL === "1";

test("input and field stay aligned with rendered PCM through a long local run and a pause", async ({ page }, info) => {
  test.setTimeout((span * 1.6 + 55) * 1000);
  await page.addInitScript(offset => {
    localStorage.setItem("ritm-timing-offset", String(offset));
    localStorage.setItem("pulsewake-settings", JSON.stringify({ frameStats: true, music: 0 }));
  }, offsetMs);
  await page.goto("./");
  await page.evaluate(async () => {
    const url = performance.getEntriesByType("resource").find(r => new URL(r.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(url);
    const open = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function (track) {
      window.gameUnderTest = this;
      return open.call(this, track);
    };
  });
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await expect(page.locator("#ready-screen")).toBeVisible();
  const worklet = await readFile(new URL("../fixtures/pcm-marker-worklet.js", import.meta.url), "utf8");
  const metadata = await page.evaluate(async ({ span, worklet, stall }) => {
    const game = window.gameUnderTest;
    const ctx = game.makeContext();
    const duration = span + 10;
    const buffer = ctx.createBuffer(1, duration * ctx.sampleRate, ctx.sampleRate);
    const pcm = buffer.getChannelData(0);
    for (let sec = 1; sec < duration; sec++) pcm.fill(sec / 512, sec * ctx.sampleRate, sec * ctx.sampleRate + 16);
    game.track = { ...game.track, buffer, duration, notes: [], bpm: 240, songId: null, id: null };
    const url = URL.createObjectURL(new Blob([worklet], { type: "text/javascript" }));
    try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    const probe = new AudioWorkletNode(ctx, "pcm-marker");
    probe.connect(ctx.destination); // A silent observer branch, upstream of the game's volume setting.

    // Observe the native values returned to the estimator and its separate
    // reference sample. A later output timestamp can describe a different pair.
    const nativeStamp = ctx.getOutputTimestamp.bind(ctx);
    const nativeCurrent = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "currentTime").get.bind(ctx);
    let reading, lastRead, frame;
    ctx.getOutputTimestamp = () => {
      const stamp = nativeStamp();
      if (reading) reading.usedStamp = stamp;
      return stamp;
    };
    Object.defineProperty(ctx, "currentTime", { get() {
      const current = nativeCurrent();
      if (reading) reading.usedCurrent = current;
      return current;
    } });
    const playedTime = game.playedTime.bind(game);
    game.playedTime = () => {
      const clock = { beforeStamp: nativeStamp(), beforeCurrent: nativeCurrent(), anchor: game.sourceStart,
        offset: game.offset, start: performance.now() };
      reading = clock;
      try {
        return playedTime();
      } finally {
        clock.end = performance.now();
        reading = null;
        clock.afterCurrent = nativeCurrent();
        clock.afterStamp = nativeStamp();
        lastRead = clock;
      }
    };
    const draw = game.field.draw.bind(game.field);
    game.field.draw = (...args) => {
      if (game.phase === "playing") {
        frame = { start: lastRead.start, end: lastRead.end, chart: args[2], clock: lastRead, stamp: nativeStamp() };
      }
      return draw(...args);
    };
    const rows = window.markerRows = [];
    window.observeSource = () => game.source.connect(probe);
    probe.port.onmessage = ({ data }) => {
      if (game.phase !== "playing") return;
      // Deterministically delay JS delivery on selected markers while Web Audio
      // renders on its own thread. Keep ordinary markers in the same segment.
      let blockedMs = 0;
      if (stall && data.second % 2 === 0 && data.second <= 6) {
        const start = performance.now();
        while (performance.now() - start < 128) { /* intentional main-thread stall */ }
        blockedMs = performance.now() - start;
      }
      document.querySelector(".lane-control").click();
      const clock = lastRead;
      const stamp = nativeStamp();
      const trace = game.inputTiming.report().csv.split("\n").at(-1).split(",");
      rows.push({ ...data, blockedMs, frame, input: { start: Number(trace[3]), end: Number(trace[5]), chart: Number(trace[8]), clock, stamp } });
    };
    return { sampleRate: ctx.sampleRate, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency,
      offsetMs: game.timingOffset * 1000, browser: navigator.userAgent };
  }, { span, worklet, stall });

  async function startSegment() {
    await page.locator("#start-button").click();
    await page.waitForFunction(() => gameUnderTest.phase === "playing");
    await page.evaluate(() => observeSource());
  }
  await startSegment();
  await page.waitForFunction(last => markerRows.at(-1)?.second >= last && gameUnderTest.playedTime() > last + .30,
    span + 1, { timeout: (span * 1.6 + 15) * 1000 });
  await page.locator("#pause-button").click();
  const pause = await page.evaluate(() => ({ offset: gameUnderTest.offset, count: markerRows.length, at: performance.now() }));
  await page.waitForFunction(start => performance.now() - start >= 1250, pause.at);
  expect(await page.evaluate(() => [gameUnderTest.offset, markerRows.length, gameUnderTest.inputChartTime()]))
    .toEqual([pause.offset, pause.count, null]);
  await startSegment();
  await page.waitForFunction(last => markerRows.at(-1)?.second >= last, span + 6);
  await page.locator("#pause-button").click();
  const rows = await page.evaluate(() => markerRows);
  const observations = info.outputPath("pcm-clock-observations.json");
  await writeFile(observations, JSON.stringify({ metadata, span, pause, rows }));
  await info.attach("pcm-clock-observations.json", { path: observations, contentType: "application/json" });
  expect(metadata.offsetMs).toBe(offsetMs);
  expect(rows.map(r => r.second)).toEqual(Array.from({ length: span + 6 }, (_, i) => i + 1));
  expect(pause.count).toBe(span + 1);
  expect(rows.filter(r => r.blockedMs >= 128).map(r => r.second)).toEqual(stall ? [2, 4, 6] : []);
  for (const row of rows) {
    for (const { clock, chart } of [row.input, row.frame]) {
      expect(clock.beforeCurrent <= clock.usedCurrent && clock.usedCurrent <= clock.afterCurrent).toBe(true);
      // The exact performance.now() used by the estimator is inside this bracket.
      const project = now => clock.usedStamp.contextTime + (now - clock.usedStamp.performanceTime) / 1000;
      const low = project(clock.start), high = project(clock.end);
      if (clock.usedStamp.contextTime > 0 && Math.max(Math.abs(clock.usedCurrent - low), Math.abs(clock.usedCurrent - high)) < .3) {
        const observed = chart + metadata.offsetMs / 1000 + clock.anchor - clock.offset;
        expect(observed).toBeGreaterThanOrEqual(Math.min(low, clock.usedCurrent) - 1e-7);
        expect(observed).toBeLessThanOrEqual(Math.min(high, clock.usedCurrent) + 1e-7);
      }
    }
  }

  // Project the observed PCM edge onto the browser output timestamp. Neither
  // sourceStart nor the game's saved offset is used to construct this reference.
  const errors = rows.map(r => {
    const field = measureClockSample(r, r.frame, metadata);
    const input = measureClockSample(r, r.input, metadata);
    const diagnostic = { second: r.second, blockedMs: r.blockedMs, sinceFieldMs: r.input.start - r.frame.start, ...input };
    return { second: r.second, edgeMs: input.edgeMs, frameMs: field.residualMs, inputMs: input.residualMs,
      pairedFrameMs: field.pairedMs, pairedInputMs: input.pairedMs, diagnostic };
  });
  function describe(group) {
    const first = group[0], last = group.at(-1);
    const measures = {};
    for (const key of ["frameMs", "inputMs", "pairedFrameMs", "pairedInputMs"]) {
      const sorted = group.map(r => Math.abs(r[key])).sort((a, b) => a - b);
      measures[key] = { first: first[key], last: last[key], drift: last[key] - first[key],
        p95Abs: sorted[Math.ceil(sorted.length * .95) - 1], maxAbs: sorted.at(-1) };
    }
    return { samples: group.length, ...measures,
      wallMinusPcmMs: last.edgeMs - first.edgeMs - 1000 * (last.second - first.second) };
  }
  const segments = [describe(errors.slice(0, pause.count)), describe(errors.slice(pause.count))];
  const report = { metadata, span, quantum: rows[0].quantum, pauseOffset: pause.offset, segments,
    maxReadBracketMs: Math.max(...rows.flatMap(r => [r.frame.end - r.frame.start, r.input.end - r.input.start])) };
  report.stalls = errors.filter(e => e.diagnostic.blockedMs > 0).map(e => e.diagnostic);
  report.worstInput = errors.reduce((worst, e) => Math.abs(e.inputMs) > Math.abs(worst.inputMs) ? e : worst).diagnostic;
  console.log("PW-010 PCM clock", JSON.stringify(report));
  await info.attach("pcm-clock-summary.json", { body: JSON.stringify(report), contentType: "application/json" });
  for (const r of rows) {
    expect([r.input, r.frame].every(s => s.stamp.contextTime > 0 && s.stamp.performanceTime > 0 &&
      Number.isFinite(s.chart) && s.start <= s.end)).toBe(true);
  }
  for (const segment of segments) {
    for (const channel of [segment.frameMs, segment.inputMs]) {
      expect(Math.abs(channel.drift)).toBeLessThanOrEqual(10);
      expect(channel.p95Abs).toBeLessThan(25);
    }
  }
  expect(await page.pageErrors()).toEqual([]);
});
