// Linux /proc and a fresh local browser only. No installed profile or device data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

const file = process.argv[2];
const mode = process.argv[4] || "import";
assert(["import", "mp3"].includes(mode), "Expected import or mp3");
const base = new URL(process.argv[3] || "http://127.0.0.1:4173/");
assert(file && ["127.0.0.1", "localhost"].includes(base.hostname), "Use the synthetic FLAC and a local game server");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

try {
  const cdp = await browser.newBrowserCDPSession();
  const page = await browser.newPage({ viewport: { width: 812, height: 375 }, serviceWorkers: "block" });
  const renderer = await page.context().newCDPSession(page);
  const click = selector => page.locator(selector).click();
  await page.addInitScript(() => {
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    const urls = new Set();
    const refs = [];
    OfflineAudioContext.prototype.decodeAudioData = async function (...args) {
      const audio = await decode.apply(this, args);
      refs.push(new WeakRef(audio));
      return audio;
    };
    URL.createObjectURL = function (object) {
      const url = create(object);
      urls.add(url);
      return url;
    };
    URL.revokeObjectURL = function (url) { urls.delete(url); revoke(url); };
    window.measureAudio = () => ({
      decoded: refs.length,
      livePcmBytes: refs.reduce((sum, ref) => {
        const value = ref.deref();
        return sum + (value ? value.length * value.numberOfChannels * 4 : 0);
      }, 0),
      objectUrls: urls.size
    });
  });
  await page.goto(base.href);
  await click('#title-pane [data-tab="custom"]');
  const readings = [];
  let peak = 0;
  let samples = 0;
  let sampling = true;
  let error;
  async function pss() {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const kib = await Promise.all(processInfo.map(async ({ id }) => {
      try {
        const data = await readFile("/proc/" + id + "/smaps_rollup", "utf8");
        return Number(/^Pss:\s+(\d+) kB$/m.exec(data)[1]);
      } catch (e) {
        if (e.code === "ENOENT" || e.code === "ESRCH") return 0;
        throw e;
      }
    }));
    return kib.reduce((sum, x) => sum + x, 0);
  }
  async function sample() {
    while (sampling) {
      peak = Math.max(peak, await pss());
      samples++;
      await delay(100);
    }
  }
  async function snapshot(stage) {
    await delay(350);
    await renderer.send("HeapProfiler.collectGarbage");
    const usage = await page.evaluate(() => window.measureAudio());
    const pssKiB = await pss();
    readings.push({ stage, pssKiB, sampledPeakKiB: Math.max(peak, pssKiB), ...usage, workers: page.workers().length });
    peak = 0;
    return readings.at(-1);
  }
  async function measureImport() {
    for (let n = 1; n <= 3; n++) {
      await page.locator("#track-file").setInputFiles(file);
      await click("#generate-button");
      await page.locator("#start-button").waitFor();
      await snapshot("ready-" + n);
      await click("#start-button");
      // On a ten-minute chart the first whole percent occurs after six seconds.
      // Watch the visual progress bar so the first missed passage cannot end the run first.
      await page.waitForFunction(() => {
        const bar = document.querySelector("#game-progress").firstElementChild;
        return bar.style.transform && bar.style.transform !== "scaleX(0)";
      });
      await snapshot("playing-" + n);
      await click("#back-button");
      await click("#confirm-exit");
      await click("#remove-file");
      await snapshot("closed-" + n);
    }
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await snapshot("pagehide");
  }
  await snapshot("baseline");
  const sampler = sample().catch(e => { error = e; });
  let mp3;
  try {
    if (mode === "mp3") mp3 = await measureExport(page, snapshot);
    else await measureImport();
  } finally {
    sampling = false;
    await sampler;
  }
  if (error) throw error;
  console.log(JSON.stringify({ chromium: browser.version(), compressedBytes: (await stat(file)).size, samples, readings, mp3 }, null, 2));
  assert.deepEqual(await page.pageErrors(), []);
} finally {
  await browser.close();
}

// Same ten-minute stereo fixture. Exercise the visible cancel control during
// encoding and retry with the original selection. Never open a native picker.
async function measureExport(page, snapshot) {
  const downloads = [];
  page.on("download", item => downloads.push(item));
  await page.locator("#track-file").setInputFiles(file);
  await snapshot("selected");
  const button = page.locator("#download-mp3");
  for (let n = 1; n <= 4; n++) {
    await button.click();
    await page.waitForFunction(() => {
      const match = document.querySelector("#status-text").textContent.match(/MP3.*?(\d+)%/);
      return match && Number(match[1]) >= 5;
    }, null, { timeout: 90000 });
    const active = await snapshot("encoding-" + n);
    assert.equal(active.workers, 1);
    assert.equal(active.livePcmBytes, 600 * 32000 * 2 * 4);
    if (n === 4) break;
    await page.locator("#cancel-generation").click();
    await page.locator("#generation-status").waitFor({ state: "hidden" });
    const cancelled = await snapshot("cancel-" + n);
    assert.equal(cancelled.workers, 0);
    assert.equal(cancelled.livePcmBytes, 0);
    assert.equal(downloads.length, 0);
    assert(await button.isEnabled());
  }
  const download = downloads[0] || await page.waitForEvent("download", { timeout: 240000 });
  const path = await download.path();
  const exported = await snapshot("exported");
  assert.equal(exported.workers, 0);
  assert.equal(exported.livePcmBytes, 0);
  await page.locator("#remove-file").click();
  await snapshot("cleared");
  // The browser download keeps its object URL for 60 seconds.
  await page.waitForFunction(() => window.measureAudio().objectUrls === 0, null, { timeout: 75000, polling: 1000 });
  const released = await snapshot("after-revoke");
  assert.equal(released.objectUrls, 0);
  assert.equal(downloads.length, 1);
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_name,sample_rate,channels,duration,bit_rate", "-of", "json", path], { encoding: "utf8" }));
  assert.equal(info.streams.length, 1);
  const audio = info.streams[0];
  assert.equal(audio.codec_name, "mp3");
  assert.equal(audio.channels, 2);
  assert.equal(Number(audio.sample_rate), 32000);
  assert.equal(Number(audio.bit_rate), 192000);
  assert(Math.abs(Number(audio.duration) - 600) < 0.1);
  return { ...audio, bytes: (await stat(path)).size };
}
