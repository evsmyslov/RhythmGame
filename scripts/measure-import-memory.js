// Linux /proc and a fresh local browser only. No installed profile or device data.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

const file = process.argv[2];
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
  }
  await snapshot("baseline");
  const sampler = sample().catch(e => { error = e; });
  try {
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
  } finally {
    sampling = false;
    await sampler;
  }
  if (error) throw error;
  console.log(JSON.stringify({ chromium: browser.version(), compressedBytes: (await stat(file)).size, samples, readings }, null, 2));
  assert.deepEqual(await page.pageErrors(), []);
} finally {
  await browser.close();
}
