import { test, expect } from "@playwright/test";
import { waveFile } from "../fixtures/click-track.js";

test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });

async function enter(page) {
  await page.goto("./");
  await page.evaluate(async () => {
    const url = performance.getEntriesByType("resource").find(e => e.name.includes("/game.js?")).name;
    const { RhythmGame } = await import(url);
    RhythmGame.prototype.countBeforePlay = async () => {};
  });
  await page.locator('#title-pane [data-tab="custom"]').click();
}

async function play(page, name, duration) {
  await page.locator("#track-file").setInputFiles({ name, mimeType: "audio/wav", buffer: waveFile(duration) });
  await page.locator("#generate-button").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", "0");
  await page.locator("#back-button").click();
  await page.locator("#confirm-exit").click();
  await page.waitForFunction(() => !document.fullscreenElement && document.getElementById("game").hidden);
}

async function contents(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("pulsewake-played");
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["audio", "entries"]);
      const blobs = tx.objectStore("audio").getAllKeys();
      const entries = tx.objectStore("entries").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve({ blobs: blobs.result, entries: entries.result });
      };
      tx.onabort = () => reject(tx.error);
    };
  }));
}

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("quota after the audio write rolls back both stores and can retry after explicit removal", async ({ page }) => {
  await enter(page);
  await play(page, "First.wav", 4);
  await play(page, "Second.wav", 5);
  const before = await contents(page);
  expect(before.blobs).toHaveLength(2);
  const best = "ritm-best-v1:" + before.entries.find(e => e.title === "First.wav").key.slice(6) + "-v2:1";
  await page.evaluate(key => {
    localStorage.setItem(key, '{"score":7654}');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "entries") throw new DOMException("Test quota", "QuotaExceededError");
      return put.apply(this, args);
    };
    window.restoreWrites = () => { IDBObjectStore.prototype.put = put; };
  }, best);
  await play(page, "Third.wav", 6);
  const retry = page.locator("#library-retry");
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#recovery-title")).toHaveText("Storage full");
  await retry.click();
  await expect(retry).toBeEnabled();
  expect(await contents(page)).toEqual(before);
  await page.locator('#setup [data-tab="history"]').click();
  const rows = page.locator("#played-list li");
  await expect(rows.first()).toContainText("Second.wav");
  await rows.first().locator("select").selectOption("4");
  await page.locator("#played-sort").click();
  await expect(rows.first()).toContainText("First.wav");
  await expect(rows.last().locator("select")).toHaveValue("4");
  await page.evaluate(() => window.restoreWrites());
  page.once("dialog", dialog => dialog.dismiss());
  await rows.first().locator(".history-remove").click();
  expect(await contents(page)).toEqual(before);
  page.once("dialog", dialog => dialog.accept());
  await rows.first().locator(".history-remove").click();
  await expect(rows).toHaveCount(1);
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText("Third.wav");
  await expect(rows.last()).toContainText("188 KB");
  await expect(rows.first().locator("select")).toHaveValue("4");
  await page.locator('#played-pane [data-tab="custom"]').click();
  await play(page, "Renamed.wav", 6);
  const after = await contents(page);
  expect(after.entries.map(e => e.title).sort()).toEqual(["Renamed.wav", "Second.wav"]);
  expect(after.blobs).toEqual(after.entries.map(e => e.key));
  expect(await page.evaluate(key => localStorage.getItem(key), best)).toBe('{"score":7654}');
});

test("legacy preview exports offline after cancelling a worker and retrying a memory failure", async ({ page, context }) => {
  await enter(page);
  await play(page, "Echo.wav", 4);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    await new Promise((resolve, reject) => {
      const open = indexedDB.open("pulsewake-played");
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("entries", "readwrite");
        const table = tx.objectStore("entries");
        const get = table.getAll();
        get.onsuccess = () => {
          const [entry] = get.result;
          delete entry.audioBytes;
          table.put({ ...entry, preview: true, provider: "Apple Music" });
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  await context.setOffline(true);
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  await expect(page.locator(".history-play")).toContainText("Preview · 126 KB");
  await page.evaluate(() => {
    let attempts = 0;
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("mp3-worker.js")) this.attempt = ++attempts;
      }
      postMessage(message, transfer) {
        if (this.attempt === 1) { window.held = true; return; }
        if (this.attempt === 2 && message.type === "samples") throw new RangeError("Test memory");
        super.postMessage(message, transfer);
      }
      terminate() {
        if (this.attempt) window.stopped = this.attempt;
        super.terminate();
      }
    };
  });
  const save = page.locator("#export-save");
  await page.locator(".history-export").click();
  await expect(page.locator("#export-title")).toHaveText("MP3 preview");
  await save.click();
  await page.waitForFunction(() => window.held);
  await page.locator("#export-cancel").click();
  expect(await page.evaluate(() => window.stopped)).toBe(1);
  await page.locator(".history-export").click();
  await save.click();
  await expect(page.locator("#export-status")).toContainText("Not enough memory");
  expect(await page.evaluate(() => window.stopped)).toBe(2);
  const download = page.waitForEvent("download");
  await save.click();
  expect((await download).suggestedFilename()).toBe("Echo (preview).mp3");
  await expect(page.locator("#library-export")).toBeHidden();
  expect((await contents(page)).blobs).toHaveLength(1);
});

test("PW-051 an immediate library retry waits for decoding and skips cancelled requests", async ({ page, context }) => {
  await enter(page);
  await play(page, "Hold.wav", 4);
  const before = await contents(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  const downloads = [];
  page.on("download", item => downloads.push(item.suggestedFilename()));
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsArrayBuffer;
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    window.calls = { reads: 0, decodes: 0 };
    FileReader.prototype.readAsArrayBuffer = function (file) { calls.reads++; return read.call(this, file); };
    OfflineAudioContext.prototype.decodeAudioData = async function (...args) {
      if (++calls.decodes === 1) await new Promise(resolve => { window.releaseDecoder = resolve; });
      return decode.apply(this, args);
    };
  });
  const open = async () => {
    await page.locator(".history-export").click();
    await page.locator("#export-save").click();
  };
  await open();
  await page.waitForFunction(() => window.releaseDecoder !== undefined);
  for (const close of ["button", "escape", "back"]) {
    if (close === "button") await page.locator("#export-cancel").click();
    if (close === "escape") await page.keyboard.press("Escape");
    if (close === "back") expect(await page.evaluate(() => window.pulsewakeBack())).toBe(true);
    await expect(page.locator("#library-export")).toBeHidden();
    await open();
    await expect(page.locator("#export-status")).toHaveText("Finishing the previous track…");
    await expect(page.locator("#export-cancel")).toBeEnabled();
    expect(await page.evaluate(() => window.calls)).toEqual({ reads: 1, decodes: 1 });
  }
  const saved = page.waitForEvent("download");
  await page.evaluate(() => window.releaseDecoder());
  expect((await saved).suggestedFilename()).toBe("Hold.mp3");
  await expect(page.locator("#library-export")).toBeHidden();
  expect(downloads).toEqual(["Hold.mp3"]);
  expect(await page.evaluate(() => window.calls)).toEqual({ reads: 2, decodes: 2 });
  expect(await contents(page)).toEqual(before);
});

test("Android bridge cancels one pending transfer, reports storage full and accepts the next save", async ({ page }) => {
  const origin = "https://appassets.androidplatform.net";
  await page.route(origin + "/**", route => {
    const file = new URL(route.request().url()).pathname;
    return ["/mp3-export.js", "/i18n.js"].includes(file)
      ? route.fulfill({ path: "dist" + file, contentType: "text/javascript" })
      : route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang=en></html>" });
  });
  await page.goto(origin);
  const results = await page.evaluate(async () => {
    const { saveMp3Blob, exportErrorMessage } = await import("/mp3-export.js");
    const { port1, port2 } = new MessageChannel();
    window.pulsewakeFilePort = port1;
    const controller = new AbortController();
    const messages = [];
    let attempt = 0;
    port2.onmessage = ({ data }) => {
      const { type, id } = JSON.parse(data);
      messages.push(type);
      if (type === "begin") attempt++;
      if (type === "chunk" && attempt === 1) return controller.abort();
      const status = attempt === 2 ? "space" : attempt === 3 ? "memory" : "ok";
      port2.postMessage(JSON.stringify({ id, status }));
    };
    const blob = new Blob([new Uint8Array(49153)]);
    const aborted = await saveMp3Blob(blob, { signal: controller.signal }).catch(e => e.name);
    const storage = await saveMp3Blob(blob).catch(exportErrorMessage);
    const memory = await saveMp3Blob(blob).catch(exportErrorMessage);
    await saveMp3Blob(blob);
    port1.close();
    port2.close();
    return { aborted, storage, memory, messages };
  });
  expect(results.aborted).toBe("AbortError");
  expect(results.storage).toContain("Not enough storage");
  expect(results.memory).toContain("Not enough memory");
  expect(results.messages).toEqual(["begin", "chunk", "cancel", "begin", "cancel", "begin", "cancel", "begin", "chunk", "chunk", "save"]);
});

const androidOrigin = "https://appassets.androidplatform.net";

async function serveAndroid(page, baseURL) {
  const origin = androidOrigin;
  await page.route(origin + "/**", async route => {
    const { pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(pathname + search, baseURL).href });
    await route.fulfill({ response });
  });
}

test("PW-042 a stalled Android transfer retries the encoded file, never the open picker", async ({ page, baseURL }) => {
  await serveAndroid(page, baseURL);
  await page.setViewportSize({ width: 600, height: 320 });
  await page.clock.install();
  await page.goto(androidOrigin + "/index.html");
  await page.evaluate(() => {
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    window.decodes = 0;
    window.encodes = 0;
    OfflineAudioContext.prototype.decodeAudioData = function (...args) {
      window.decodes++;
      return decode.apply(this, args);
    };
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("mp3-worker.js")) window.encodes++;
      }
    };
    const { port1, port2 } = new MessageChannel();
    window.pulsewakeFilePort = port1;
    window.attempts = [];
    port2.onmessage = ({ data }) => {
      const { type, id, bytes, size } = JSON.parse(data);
      const reply = status => port2.postMessage(JSON.stringify({ id, status }));
      if (type === "begin") {
        attempts.push({ id, size, parts: [], picks: 0, reply });
        if (attempts.length === 2) {
          // An error from the cancelled ID must not interrupt the new transfer.
          attempts[0].reply("space");
          reply("ok");
        }
        return;
      }
      const attempt = attempts.find(entry => entry.id === id);
      if (type === "cancel") { attempt.cancelled = true; return; }
      if (type === "save") { attempt.picks++; return; }
      attempt.parts.push(bytes);
      if (attempt.parts.length === 1 || attempts.length === 2) reply("ok");
    };
  });
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator(".difficulty-option").nth(1).click();
  await page.locator("#track-file").setInputFiles({ name: "Retry.wav", mimeType: "audio/wav", buffer: waveFile(9) });
  const start = page.locator("#download-mp3");
  const retry = page.locator("#retry-transfer");
  await start.click();
  await page.waitForFunction(() => window.attempts.length === 1);
  await page.clock.fastForward(4100);
  await expect(retry).toBeVisible();
  // A slow acknowledgement restores normal progress without a restart.
  await page.evaluate(() => attempts[0].reply("ok"));
  await page.waitForFunction(() => attempts[0].parts.length === 2);
  await expect(retry).toBeHidden();
  await page.clock.fastForward(4100);
  await expect(page.locator("#status-text")).toHaveText("Waiting for Android · 33%");
  await expect(retry).toBeInViewport({ ratio: 1 });
  await retry.click();
  await page.waitForFunction(() => window.attempts[1]?.picks);
  await page.clock.fastForward(60000);
  await expect(retry).toBeHidden();
  await expect(page.locator("#status-text")).toHaveText("Saving MP3…");
  expect(await page.evaluate(() => {
    const [old, current] = attempts;
    return { decodes, encodes, cancelled: old.cancelled, changed: old.id !== current.id,
      prefix: old.parts.every((bytes, i) => current.parts[i] === bytes),
      complete: current.parts.reduce((n, part) => n + atob(part).length, 0) === old.size,
      picks: attempts.map(a => a.picks) };
  })).toEqual({ decodes: 1, encodes: 1, cancelled: true, changed: true, prefix: true, complete: true, picks: [0, 1] });
  await page.evaluate(() => attempts[1].reply("ok"));
  await expect(page.locator("#import-result")).toContainText("Retry.mp3");

  await start.click();
  await page.waitForFunction(() => window.attempts.length === 3);
  await page.clock.fastForward(31000);
  await expect(page.locator("#source-error")).toContainText("Android did not respond");
  await expect(page.locator("#source-error")).toBeInViewport({ ratio: 1 });
  await expect(start).toBeEnabled();
  await expect(page.locator("#file-name")).toHaveText("Retry.wav");
  expect(await page.evaluate(() => attempts.map(a => a.picks))).toEqual([0, 1, 0]);
});

test("PW-051 both export paths release the PCM while the Android save response is pending", async ({ page, baseURL }) => {
  await serveAndroid(page, baseURL);
  await page.addInitScript(() => {
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    const refs = [];
    OfflineAudioContext.prototype.decodeAudioData = async function (...args) {
      const buffer = await decode.apply(this, args);
      refs.push(new WeakRef(buffer));
      return buffer;
    };
    window.audioRefs = () => [refs.length, refs.filter(ref => ref.deref()).length];
    // Acknowledge every chunk but hold the final message until the user
    // would have chosen a file or cancelled in the Android picker.
    const { port1, port2 } = new MessageChannel();
    window.pulsewakeFilePort = port1;
    port2.onmessage = ({ data }) => {
      const { type, id } = JSON.parse(data);
      const reply = status => port2.postMessage(JSON.stringify({ id, status }));
      if (type === "save") {
        window.finishPicker = status => { window.finishPicker = null; reply(status); };
      } else reply("ok");
    };
  });
  const session = await page.context().newCDPSession(page);
  const finishPicker = async (attempts, outcome) => {
    await page.waitForFunction(() => Boolean(window.finishPicker));
    await expect.poll(async () => {
      await session.send("HeapProfiler.collectGarbage");
      return page.evaluate(() => window.audioRefs());
    }).toEqual([attempts, 0]);
    await page.evaluate(status => window.finishPicker(status), outcome);
  };
  await page.goto(androidOrigin + "/index.html");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "Save.wav", mimeType: "audio/wav", buffer: waveFile(4) });
  await page.locator("#download-mp3").click();
  await finishPicker(1, "cancelled");
  await expect(page.locator("#download-mp3")).toBeEnabled();
  await play(page, "Save.wav", 4);
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  const before = await contents(page);
  for (const [attempt, status] of [[1, "cancelled"], [2, "ok"]]) {
    await page.locator(".history-export").click();
    await page.locator("#export-save").click();
    await finishPicker(attempt, status);
    await expect(page.locator("#library-export")).toBeHidden();
    expect(await contents(page)).toEqual(before);
  }
});

test("PW-042 stale Android replies cannot advance a different track during transfer or picker return", async ({ page, baseURL }) => {
  await serveAndroid(page, baseURL);
  await page.setViewportSize({ width: 600, height: 320 });
  await page.goto(androidOrigin + "/index.html");
  await page.evaluate(() => {
    const { port1, port2 } = new MessageChannel();
    window.pulsewakeFilePort = port1;
    window.transfers = [];
    port2.onmessage = ({ data }) => {
      const { type, id, filename, size, bytes } = JSON.parse(data);
      if (type === "begin") transfers.push({ id, filename, size, parts: [], reply: status => port2.postMessage(JSON.stringify({ id, status })) });
      const current = transfers.find(item => item.id === id);
      if (type === "cancel") { current.cancelled = true; return; }
      if (type === "save") { current.picking = true; return; }
      if (type === "chunk") {
        current.parts.push(Uint8Array.from(atob(bytes), ch => ch.charCodeAt(0)));
        if (current.parts.length === 2) return;
      }
      current.reply("ok");
    };
  });
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "Old.wav", mimeType: "audio/wav", buffer: waveFile(9) });
  await page.locator("#download-mp3").click();
  await page.waitForFunction(() => transfers[0]?.parts.length === 2);
  const percent = await page.evaluate(() => Math.floor(49152 / transfers[0].size * 100));
  await expect(page.locator("#status-text")).toHaveText("Sending MP3 · " + percent + "%");
  await expect(page.locator("#cancel-generation")).toBeInViewport({ ratio: 1 });
  await page.locator("#cancel-generation").click();
  await page.waitForFunction(() => transfers[0].cancelled);
  await play(page, "New.wav", 7);
  await page.locator('#setup [data-tab="history"]').click();
  const before = await contents(page);
  await page.locator(".history-export").click();
  await page.locator("#export-save").click();
  await page.waitForFunction(() => transfers[1]?.parts.length === 2);
  await page.evaluate(() => {
    transfers[0].reply("space");
    transfers[0].reply("ok");
    // The final old reply is delivered on the same ordered port.
    pulsewakeFilePort.addEventListener("message", function done({ data }) {
      if (JSON.parse(data).status === "ok") {
        pulsewakeFilePort.removeEventListener("message", done);
        window.delivered = true;
      }
    });
  });
  await page.waitForFunction(() => window.delivered);
  await expect(page.locator("#export-status")).toContainText("Sending MP3");
  await expect(page.locator("#export-cancel")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => transfers[1].parts.length)).toBe(2);
  await page.evaluate(() => transfers[1].reply("ok"));
  await page.waitForFunction(() => transfers[1].picking);
  await expect(page.locator("#export-status")).toHaveText("Saving MP3…");
  const result = await page.evaluate(async () => {
    const [old, next] = transfers;
    window.dispatchEvent(new Event("pulsewake-pause"));
    old.reply("cancelled");
    const bytes = await new Blob(next.parts).arrayBuffer();
    const received = bytes.byteLength;
    const decoded = await new OfflineAudioContext(1, 1, 32000).decodeAudioData(bytes);
    window.dispatchEvent(new Event("pulsewake-resume"));
    return { different: old.id !== next.id, filename: next.filename, size: next.size, received, duration: decoded.duration };
  });
  expect(result).toMatchObject({ different: true, filename: "New.mp3", received: result.size });
  expect(Math.abs(result.duration - 7)).toBeLessThan(.1);
  await expect(page.locator("#library-export")).toBeVisible();
  await page.evaluate(() => transfers[1].reply("ok"));
  await expect(page.locator("#library-export")).toBeHidden();
  expect(await contents(page)).toEqual(before);
  const original = await page.evaluate(async key => {
    const moduleURL = performance.getEntriesByType("resource").find(e => e.name.includes("/played-tracks.js?")).name;
    const { readPlayedAudio } = await import(moduleURL);
    const blob = await readPlayedAudio(key);
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())));
  }, before.blobs[0]);
  expect(original).toEqual([...new Uint8Array(await crypto.subtle.digest("SHA-256", waveFile(7)))]);
});
