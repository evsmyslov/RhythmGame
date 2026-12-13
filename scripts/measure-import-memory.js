// Linux /proc and a fresh local browser only. No installed profile or device data.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { directAudio } from "../tests/fixtures/direct-audio.js";
import { chromium } from "@playwright/test";

const file = process.argv[2];
const mode = process.argv[4] || "import";
const remote = mode === "length" || mode === "chunked";
assert(remote || ["import", "mp3", "library"].includes(mode), "Expected import, length, chunked, mp3 or library");
const base = new URL(process.argv[3] || "http://127.0.0.1:4173/");
assert(file && ["127.0.0.1", "localhost"].includes(base.hostname), "Use synthetic audio and a local game server");
const server = remote && await directAudio(await readFile(file), base.origin, mode === "length");
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: server ? server.args : [] });
  const cdp = await browser.newBrowserCDPSession();
  const page = await browser.newPage({ viewport: { width: 812, height: 375 }, serviceWorkers: "block" });
  const renderer = await page.context().newCDPSession(page);
  const click = selector => page.locator(selector).click();
  const library = mode === "library";
  await page.addInitScript(library => {
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    const urls = new Set();
    const refs = [];
    let pending = 0, maxPending = 0;
    OfflineAudioContext.prototype.decodeAudioData = async function (...args) {
      maxPending = Math.max(maxPending, ++pending);
      try {
        if (window.beforeAudioDecode) await window.beforeAudioDecode();
        const audio = await decode.apply(this, args);
        refs.push(new WeakRef(audio));
        return audio;
      } finally { pending--; }
    };
    URL.createObjectURL = function (object) {
      const url = create(object);
      urls.add(url);
      return url;
    };
    URL.revokeObjectURL = function (url) { urls.delete(url); revoke(url); };
    window.measureAudio = () => ({
      ...(library ? { pending, maxPending } : {}),
      decoded: refs.length,
      livePcmBytes: refs.reduce((sum, ref) => {
        const value = ref.deref();
        return sum + (value ? value.length * value.numberOfChannels * 4 : 0);
      }, 0),
      objectUrls: urls.size
    });
  }, library);
  await page.goto(base.href);
  await click('#title-pane [data-tab="custom"]');
  if (library) await prepareLibrary(page);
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
      if (server) await page.locator("#track-url").fill(server.origin + "/track.wav");
      else await page.locator("#track-file").setInputFiles(file);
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
      if (server) await page.locator("#track-url").fill("");
      else await click("#remove-file");
      const closed = await snapshot("closed-" + n);
      assert.equal(closed.livePcmBytes, 0);
      assert.equal(closed.objectUrls, 0);
      assert.equal(closed.workers, 0);
    }
    if (server) {
      await page.locator("#track-url").fill(server.origin + "/stall.wav");
      await click("#generate-button");
      await within(server.half, "half transfer");
      const partial = await snapshot("partial");
      assert.equal(partial.decoded, 3);
      await click("#cancel-generation");
      await within(server.closed, "socket close");
      const cancelled = await snapshot("cancelled");
      assert.equal(cancelled.decoded, 3);
      assert.equal(cancelled.livePcmBytes, 0);
      await page.locator("#track-file").setInputFiles("dist/assets/neon-pulse.mp3");
      await click("#generate-button");
      await page.locator("#start-button").waitFor();
      assert.equal(await page.locator("#ready-title").textContent(), "neon-pulse.mp3");
      assert.equal((await snapshot("retry")).decoded, 4);
      await click("#back-button");
      await click("#remove-file");
    }
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    const final = await snapshot("pagehide");
    assert.equal(final.livePcmBytes + final.objectUrls + final.workers, 0);
  }
  // Record the compressed input before the native decoder allocates PCM.
  // Do not trigger GC or delay the response while bytes are arriving.
  const beforeDecode = [];
  if (mode === "import" || server) {
    await page.exposeFunction("beforeAudioDecode", async () => {
      const { backingStorageSize } = await renderer.send("Runtime.getHeapUsage");
      beforeDecode.push({ pssKiB: await pss(), backingStorageSize });
    });
  }
  await snapshot("baseline");
  const sampler = sample().catch(e => { error = e; });
  let mp3;
  try {
    if (mode === "import" || server) await measureImport();
    else mp3 = await measureExport(page, snapshot, library);
  } finally {
    sampling = false;
    await sampler;
  }
  if (error) throw error;
  // Reading and hashing the original allocates another copy. Do so only
  // after stopping the sampler, outside the import and cancellation peaks.
  let original;
  if (!mp3) {
    const { entry, digest } = await savedAudio(page);
    const sha256 = createHash("sha256").update(await readFile(file)).digest("hex");
    assert.equal(Buffer.from(digest).toString("hex"), sha256);
    original = { key: entry.key, sha256 };
  }
  console.log(JSON.stringify({ chromium: browser.version(), mode, original, beforeDecode, compressedBytes: (await stat(file)).size, samples, readings, mp3 }, null, 2));
  assert.deepEqual(await page.pageErrors(), []);
} finally {
  if (server) server.close();
  await browser?.close();
}

async function within(promise, stage) {
  const timeout = new AbortController();
  try {
    await Promise.race([promise, delay(10000, null, { signal: timeout.signal }).then(() => {
      throw Error("Timed out waiting for " + stage);
    })]);
  } finally {
    timeout.abort();
  }
}

// Start a real play so the game writes the original to IndexedDB. Reload to
// release the game session and profile the saved track independently.
async function prepareLibrary(page) {
  await page.locator("#track-file").setInputFiles(file);
  await page.locator("#generate-button").click();
  await page.locator("#start-button").click();
  await page.waitForFunction(() => {
    const bar = document.querySelector("#game-progress").firstElementChild;
    return bar.style.transform && bar.style.transform !== "scaleX(0)";
  });
  await page.locator("#back-button").click();
  await page.locator("#confirm-exit").click();
  await page.locator("#remove-file").click();
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  await page.locator(".history-export").waitFor();
}

async function savedAudio(page) {
  return page.evaluate(async () => {
    const { entry, blob } = await new Promise((resolve, reject) => {
      const open = indexedDB.open("pulsewake-played");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(["entries", "audio"]);
        const entries = tx.objectStore("entries").getAll();
        const audio = tx.objectStore("audio");
        let bytes;
        entries.onsuccess = () => { bytes = audio.get(entries.result[0].key); };
        tx.oncomplete = () => { db.close(); resolve({ entry: entries.result[0], blob: bytes.result }); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return { entry, digest: Array.from(new Uint8Array(hash)) };
  });
}

// Close and immediately reopen the library dialog while native decoding is
// outstanding. Do not alter the decoder, clock or worker response times.
async function retryDuringDecode(page) {
  await page.waitForFunction(() => window.measureAudio().pending > 0);
  await page.evaluate(async () => {
    for (let n = 0; n < 3; n++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      if (n === 1) window.pulsewakeBack();
      else document.querySelector("#export-cancel").click();
      document.querySelector(".history-export").click();
      document.querySelector("#export-save").click();
    }
  });
}

// Same ten-minute stereo fixture. Exercise the visible cancel control during
// encoding and retry with the original selection. Never open a native picker.
async function measureExport(page, snapshot, library) {
  const downloads = [];
  page.on("download", item => downloads.push(item));
  const before = library && await savedAudio(page);
  if (library) {
    assert.deepEqual(before.digest, Array.from(createHash("sha256").update(await readFile(file)).digest()));
  } else await page.locator("#track-file").setInputFiles(file);
  await snapshot("selected");
  const button = page.locator(library ? ".history-export" : "#download-mp3");
  for (let n = 1; n <= 4; n++) {
    await button.click();
    if (library) {
      await page.locator("#export-save").click();
      if (n === 1) await retryDuringDecode(page);
    }
    await page.waitForFunction(library => {
      if (library) return document.querySelector("#export-progress").value >= 0.05;
      const match = document.querySelector("#status-text").textContent.match(/MP3.*?(\d+)%/);
      return match && Number(match[1]) >= 5;
    }, library, { timeout: 90000 });
    const active = await snapshot("encoding-" + n);
    assert.equal(active.workers, 1);
    assert.equal(active.livePcmBytes, 600 * 32000 * 2 * 4);
    if (n === 4) break;
    if (library && n === 2) await page.keyboard.press("Escape");
    else if (library && n === 3) assert(await page.evaluate(() => window.pulsewakeBack()));
    else await page.locator(library ? "#export-cancel" : "#cancel-generation").click();
    await page.locator(library ? "#library-export" : "#generation-status").waitFor({ state: "hidden" });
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
  if (library) {
    await page.locator("#library-export").waitFor({ state: "hidden" });
    assert.deepEqual(await savedAudio(page), before);
    await snapshot("original-verified");
  } else {
    await page.locator("#remove-file").click();
    await snapshot("cleared");
  }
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
