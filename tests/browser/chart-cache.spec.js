import { expect, test } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

async function observeWorkers(page) {
  await page.addInitScript(() => {
    const Native = window.Worker;
    let number = 0;
    window.workerLog = { requests: [], stopped: [] };
    window.Worker = class extends Native {
      constructor(...args) { super(...args); this.number = ++number; }
      postMessage(message, ...extra) {
        window.workerLog.requests.push({ worker: this.number, bytes: message.samples?.byteLength || 0, difficulty: message.difficulty });
        if (message.reuse && window.lowMemory) {
          window.lowMemory = false;
          queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: { error: "memory", memory: true } })));
          return;
        }
        if (message.reuse && window.breakReuse) {
          window.breakReuse = false;
          queueMicrotask(() => this.dispatchEvent(new MessageEvent("messageerror")));
          return;
        }
        if (window.holdNext) {
          window.holdNext = false;
          window.releaseMessage = () => super.postMessage(message, ...extra);
        } else super.postMessage(message, ...extra);
      }
      terminate() { window.workerLog.stopped.push(this.number); super.terminate(); }
    };
  });
}

async function openBench(page) {
  await observeWorkers(page);
  await page.goto("./manifest.webmanifest");
  await page.evaluate(async () => {
    const { chartTrack } = await import("./audio.js");
    window.sound = spacing => {
      const buffer = new AudioBuffer({ numberOfChannels: 1, length: 32000 * 12, sampleRate: 32000 });
      const pcm = buffer.getChannelData(0);
      for (let start = 16000; start + 1200 < pcm.length; start += spacing) {
        for (let j = 0; j < 1200; j++) pcm[start + j] = .7 * Math.cos(j / 12) * Math.exp(-j / 170);
      }
      return buffer;
    };
    window.chart = (buffer, difficulty, signal = new AbortController().signal) =>
      chartTrack({ buffer, songId: "same-display-id" }, difficulty, signal, () => {});
  });
}

test("switching difficulty after defeat sends only the level to the original analysis worker", async ({ page }) => {
  await observeWorkers(page);
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "retry.wav", mimeType: "audio/wav", buffer: waveFile(16) });
  await page.locator('label.difficulty-option:has(input[value="3"])').click();
  await page.locator("#generate-button").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#defeat-actions")).toBeVisible({ timeout: 20000 });
  await page.locator("#defeat-level-button").click();
  await page.locator("#new-difficulty").selectOption("2");
  await page.locator("#retry-level").click();
  await expect(page.locator("#countdown")).toBeVisible();
  const requests = await page.evaluate(() => window.workerLog.requests);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({ difficulty: 3, bytes: 16 * 16000 * 4 });
  expect(requests[1]).toEqual({ worker: requests[0].worker, bytes: 0, difficulty: 2 });
  await expect(page.locator("#health-meter")).toHaveAttribute("aria-valuenow", "100");
});

test("overlapping requests keep distinct recordings isolated and the latest result reusable", async ({ page }) => {
  await openBench(page);
  const result = await page.evaluate(async () => {
    const a = sound(16000), b = sound(11200);
    window.holdNext = true;
    const pending = chart(a, 2);
    const firstB = await chart(b, 3);
    releaseMessage();
    const firstA = await pending;
    const reusedB = await chart(b, 4);
    const coldB = await chart(sound(11200), 4);
    const snapshot = ({ notes, accents, climaxes, bpm, beatPhase, brightness }) =>
      JSON.stringify([notes, accents, climaxes, bpm, beatPhase, brightness]);
    return { equal: snapshot(reusedB) === snapshot(coldB), distinct: firstA.bpm !== firstB.bpm, ...workerLog };
  });
  expect(result.equal).toBe(true);
  expect(result.distinct).toBe(true);
  const [a, b, reuse, fresh] = result.requests;
  expect(a.worker).not.toBe(b.worker);
  expect(reuse).toEqual({ worker: b.worker, bytes: 0, difficulty: 4 });
  expect(fresh.bytes).toBeGreaterThan(0);
  expect(result.stopped).toEqual([a.worker, b.worker]);
});

test("cancellation, page hiding and idle expiry release the cached analysis", async ({ page }) => {
  await openBench(page);
  await page.clock.install();
  await page.evaluate(async () => {
    window.recording = sound(16000);
    await chart(recording, 2);
    const controller = new AbortController();
    window.holdNext = true;
    const pending = chart(recording, 3, controller.signal);
    controller.abort();
    const error = await pending.catch(e => e.name);
    if (error !== "AbortError") throw new Error("Expected AbortError");
    await chart(recording, 4);
    window.dispatchEvent(new Event("pagehide"));
    await chart(recording, 1);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    await chart(recording, 2);
  });
  await page.clock.fastForward(90001);
  const log = await page.evaluate(async () => { await chart(recording, 5); return workerLog; });
  expect(log.requests.map(r => r.bytes > 0)).toEqual([true, false, true, true, true, true]);
  expect(log.stopped).toEqual([log.requests[0].worker, log.requests[2].worker, log.requests[3].worker, log.requests[4].worker]);
});

test("a failed cached worker retries once from the correct PCM", async ({ page }) => {
  await openBench(page);
  const log = await page.evaluate(async () => {
    const buffer = sound(16000);
    const first = await chart(buffer, 3);
    window.breakReuse = true;
    const recovered = await chart(buffer, 3);
    await chart(buffer, 1);
    return { ...workerLog, same: JSON.stringify(first.notes) === JSON.stringify(recovered.notes) };
  });
  expect(log.same).toBe(true);
  expect(log.requests.map(r => r.bytes > 0)).toEqual([true, false, true, false]);
  expect(log.requests[2].worker).not.toBe(log.requests[0].worker);
  expect(log.requests[3].worker).toBe(log.requests[2].worker);
  expect(log.stopped).toEqual([log.requests[0].worker]);
});

test("Back during pre-play generation keeps the file and chart ready for another choice", async ({ page }) => {
  await observeWorkers(page);
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "warmup.wav", mimeType: "audio/wav", buffer: waveFile(12) });
  await page.locator('label.difficulty-option:has(input[value="3"])').click();
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-source")).toHaveText("Audio file · 0:12");
  const notes = await page.locator("#ready-description").innerText();
  await page.evaluate(() => { window.holdNext = true; });
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("2");
  await page.locator("#retry-level").click();
  await page.waitForFunction(() => window.releaseMessage !== undefined);
  await expect(page.locator("#new-difficulty")).toBeDisabled();
  await page.evaluate(() => window.pulsewakeBack());
  await expect.poll(() => page.evaluate(() => window.workerLog.stopped)).toEqual([1]);
  await expect(page.locator("#ready-description")).toHaveText(notes);
  await expect(page.locator("#ready-level")).toContainText("★★★ · Hard");
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("5");
  await page.locator("#retry-level").click();
  await expect(page.locator("#ready-level")).toContainText("★★★★★ · Master");
  await expect(page.locator("#ready-title")).toHaveText("warmup.wav");
  await expect(page.locator("#countdown")).toBeHidden();
  await expect(page.locator("#start-button")).toBeEnabled();
  expect(await page.evaluate(() => window.workerLog.requests.map(r => [r.worker, r.difficulty, r.bytes > 0])))
    .toEqual([[1, 3, true], [1, 2, false], [2, 5, true]]);
  await page.locator("#back-button").click();
  await expect(page.locator("#generate-button")).toBeVisible();
  expect(await page.evaluate(() => window.workerLog.stopped)).toEqual([1, 2]);
});

test("memory pressure keeps the prepared chart and waits for explicit retry before copying PCM", async ({ page }) => {
  await observeWorkers(page);
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "memory.wav", mimeType: "audio/wav", buffer: waveFile(6) });
  await page.locator("#generate-button").click();
  await page.locator("#ready-level").click();
  await page.locator("#new-difficulty").selectOption("3");
  await page.evaluate(() => { window.lowMemory = true; });
  await page.locator("#retry-level").click();
  await expect(page.locator("#defeat-level-status")).toContainText("Not enough memory");
  const { requests, stopped } = await page.evaluate(() => window.workerLog);
  expect(requests.map(r => r.bytes)).toEqual([6 * 16000 * 4, 0]);
  expect(stopped).toEqual([1]);
  await page.locator("#retry-level").click();
  await expect(page.locator("#ready-level")).toContainText("★★★ · Hard");
  expect(await page.evaluate(() => window.workerLog.requests.length)).toBe(3);
});
