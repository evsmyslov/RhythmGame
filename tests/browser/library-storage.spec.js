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
      port2.postMessage(JSON.stringify({ id, status: attempt === 2 ? "space" : "ok" }));
    };
    const blob = new Blob([new Uint8Array(49153)]);
    const aborted = await saveMp3Blob(blob, { signal: controller.signal }).catch(e => e.name);
    const storage = await saveMp3Blob(blob).catch(exportErrorMessage);
    await saveMp3Blob(blob);
    port1.close();
    port2.close();
    return { aborted, storage, messages };
  });
  expect(results.aborted).toBe("AbortError");
  expect(results.storage).toContain("Not enough storage");
  expect(results.messages).toEqual(["begin", "chunk", "cancel", "begin", "cancel", "begin", "chunk", "chunk", "save"]);
});
