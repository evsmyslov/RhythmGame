import { test, expect } from "@playwright/test";
import { attemptLedger } from "../../leaderboard/offline/attempts.js";
import { beginLog, checkLog } from "../fixtures/attempt-log.js";
import { localLeaderboard } from "../fixtures/local-leaderboard.js";
import { waveFile } from "../fixtures/click-track.js";

async function finishGlassFerry(page, { record = false, perfect = false } = {}) {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.evaluate(async () => {
    // Keep the real handlers, judgement, renderer and record writer. Only drive the local media clock.
    const moduleUrl = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(moduleUrl);
    RhythmGame.prototype.playedTime = function () {
      window.attempt = this;
      return window.replayTime;
    };
    window.replayTime = 0;
  });
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
  if (record) await beginLog(page, { animation: true });
  await page.evaluate(async perfect => {
    const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/catalog.js")).name;
    const { catalog } = await import(url);
    const track = catalog[0];
    const key = (type, lane) => document.dispatchEvent(new KeyboardEvent(type, { code: ["KeyD", "KeyF", "KeyJ", "KeyK"][lane], bubbles: true }));
    // The historical control skips the first tap and hits the second 120 ms late.
    for (const [i, note] of track.notes.entries()) {
      if (!perfect && !i) continue;
      window.replayTime = note.time + (!perfect && i === 1 ? .12 : 0);
      let held = note.lane;
      key("keydown", held);
      for (const checkpoint of note.path?.slice(1) || []) {
        window.replayTime = checkpoint.time;
        key("keydown", checkpoint.lane);
        if (held !== checkpoint.lane) key("keyup", held);
        held = checkpoint.lane;
      }
      key("keyup", held);
    }
    window.replayTime = track.duration + 1;
  }, perfect);
  await expect(page.locator("#result-back")).toBeVisible();
}

test("a deterministic keyboard replay gives the beta score and best", async ({ page }) => {
  await finishGlassFerry(page);
  const summary = await Promise.all(["result-score", "result-accuracy", "result-combo"].map(id => page.locator("#" + id).textContent()));
  expect(summary).toEqual(["42,550", "96%", "85"]);
  await expect(page.locator("#result-hit-timing dd")).toHaveText(["0", "32", "1"]);
  await expect(page.locator("#result-track")).toHaveText("Glass Ferry");
  await expect(page.locator("#result-level")).toContainText("Easy");
  await expect(page.locator("#result-art")).toBeVisible();
  await expect(page.locator("#result-diagnostics")).toBeHidden();
  await expect(page.locator("#result-record")).toContainText("New personal best");
  for (const [width, height] of [[812, 375], [640, 320], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const overlay = page.locator("#stage-overlay");
    await expect(overlay).toBeInViewport();
    for (const id of ["result-title", "result-score", "result-record", "replay-button", "result-back"]) {
      await expect(page.locator("#" + id)).toBeInViewport({ ratio: 1 });
    }
    expect(await overlay.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")));
  expect(best).toEqual({ score: 42550 });
});

test("PW-052 submits the Glass Ferry best twice to a local Worker and keeps one row", async ({ page }) => {
  const board = localLeaderboard();
  try {
    // Keep every external request in-process, including the generated test player key.
    await page.route(/^https:/, async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path !== "/v1/maps/glass-ferry-v2/scores") return route.abort();
      const response = await board.fetch(path, {
        method: request.method(), headers: await request.allHeaders(), body: request.postData()
      });
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    });
    await finishGlassFerry(page, { record: true });
    const { claimed } = await checkLog(page);
    expect(claimed).toMatchObject({ phase: "finished", score: 42550, maxCombo: 85 });
    expect(Math.round(claimed.accuracy * 100)).toBe(96);
    await page.locator("#result-board").click();
    await expect(page.locator("#board-status")).toHaveText("No scores yet");
    await page.locator("#player-name").fill("Ferry");
    await page.locator("#send-score").click();
    await expect(page.locator("#board-detail")).toHaveText("Best score published · 42,550");
    const names = page.locator("#board-rows li span");
    const points = page.locator("#board-rows li strong");
    await expect(names).toHaveText(["Ferry"]);
    await expect(points).toHaveText(["42,550"]);
    await page.locator("#player-name").fill("Ferry 2");
    await page.locator("#send-score").click();
    await expect(names).toHaveText(["Ferry 2"]);
    await expect(points).toHaveText(["42,550"]);
    await page.reload();
    await page.locator('#title-pane [data-tab="scores"]').click();
    await expect(names).toHaveText(["Ferry 2"]);
    await expect(points).toHaveText(["42,550"]);
    await expect(page.locator("#board-best")).toHaveText("42,550");
    expect(await page.pageErrors()).toEqual([]);
  } finally {
    board.db.close();
  }
});

test("PW-052 lost reply after commit keeps the best and a manual resend writes nothing", async ({ page }) => {
  const board = localLeaderboard();
  try {
    // This test adapter provides the identity, ticket and packet out of band.
    // The unmodified client sends only its existing name and score.
    const ledger = attemptLedger(board.db, { ttlMs: 120000 });
    const player = "f".repeat(64);
    const ticket = ledger.issue(player, "glass-ferry-v2");
    let packet;
    const methods = [], receipts = [], writes = [], entries = [];
    await page.route(/^https:/, async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path !== "/v1/maps/glass-ferry-v2/scores") return route.abort();
      methods.push(request.method());
      if (request.method() === "POST") {
        const entry = request.postDataJSON();
        entries.push(entry);
        const receipt = ledger.submit(player, { ...entry, ...ticket, packed: packet });
        receipts.push(receipt);
        writes.push(board.db.prepare("SELECT total_changes() AS n").get().n);
        if (receipts.length === 1) return route.abort();
        if (receipt.status !== "recorded") return route.fulfill({ status: 400 });
      }
      const response = await board.fetch(path);
      await route.fulfill({ headers: Object.fromEntries(response.headers), body: await response.text() });
    });
    await finishGlassFerry(page, { record: true });
    packet = (await checkLog(page)).packed;
    await page.locator("#result-board").click();
    await expect(page.locator("#board-status")).toHaveText("No scores yet");
    await page.locator("#player-name").fill("Ferry");
    await page.locator("#send-score").click();
    await expect(page.locator("#board-retry")).toBeVisible();
    await expect(page.locator("#board-best")).toHaveText("42,550");
    await page.locator("#board-retry").click();
    await expect(page.locator("#board-rows li strong")).toHaveText(["42,550"]);
    await page.locator("#send-score").click();
    await expect(page.locator("#board-detail")).toHaveText("Best score published · 42,550");
    await expect(page.locator("#board-rows li span")).toHaveText(["Ferry"]);
    expect(methods).toEqual(["GET", "POST", "GET", "POST"]);
    expect(entries).toEqual(Array(2).fill({ name: "Ferry", score: 42550 }));
    expect(receipts[0]).toEqual({ status: "recorded", score: 42550, best: 42550 });
    expect(receipts[1]).toEqual(receipts[0]);
    expect(writes[1]).toEqual(writes[0]);
    expect(await page.pageErrors()).toEqual([]);
  } finally {
    board.db.close();
  }
});

test("PW-052 after a weaker offline run and a reload the board publishes the earlier best", async ({ page, context }) => {
  const board = localLeaderboard();
  const verification = localLeaderboard();
  try {
    const map = "glass-ferry-v2";
    const player = "a".repeat(64);
    const ledger = attemptLedger(verification.db, { ttlMs: 120000 });
    const ticket = ledger.issue(player, map);
    const posts = [];
    let connected = false;
    await page.route(/^https:/, async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path !== "/v1/maps/" + map + "/scores") return route.abort();
      if (request.method() === "POST") posts.push(request.postDataJSON());
      if (!connected) return route.abort();
      const response = await board.fetch(path, {
        method: request.method(), headers: await request.allHeaders(), body: request.postData()
      });
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    });

    await finishGlassFerry(page, { record: true, perfect: true });
    const first = await checkLog(page);
    expect(first.claimed.score).toBe(44260);
    await expect(page.locator("#result-record")).toContainText("New personal best");
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await finishGlassFerry(page, { record: true });
    const last = await checkLog(page);
    expect(last.claimed.score).toBe(42550);
    await expect(page.locator("#result-record")).toContainText("Personal best 44,260");
    await page.reload();
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    await page.locator('#title-pane [data-tab="scores"]').click();
    await expect(page.locator("#board-retry")).toBeVisible();
    await expect(page.locator("#board-best")).toHaveText("44,260");

    await context.setOffline(false);
    connected = true;
    await page.locator("#board-retry").click();
    await expect(page.locator("#board-status")).toHaveText("No scores yet");
    expect(posts).toEqual([]);
    await page.locator("#player-name").fill("Ferry");
    await page.locator("#send-score").click();
    await expect(page.locator("#board-rows li strong")).toHaveText(["44,260"]);
    expect(posts).toEqual([{ name: "Ferry", score: 44260 }]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1"))))
      .toEqual({ score: 44260 });

    // The two packets stay in the test process. The legacy client has only a number after reload.
    const entry = { ...ticket, ...posts[0] };
    expect(ledger.submit(player, { ...entry, packed: last.packed })).toEqual({ status: "invalid" });
    expect(verification.db.prepare("SELECT count(*) AS n FROM scores").get().n).toBe(0);
    expect(ledger.submit(player, { ...entry, packed: first.packed })).toEqual({ status: "recorded", score: 44260, best: 44260 });
    expect(await page.pageErrors()).toEqual([]);
  } finally {
    board.db.close();
    verification.db.close();
  }
});

test.describe("Russian touch layout", () => {
  test.use({ locale: "ru-RU", hasTouch: true, viewport: { width: 812, height: 375 } });

  test("results keep replay and diagnostics reachable on the landscape screen", async ({ page }, info) => {
    await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
    await finishGlassFerry(page);
    await expect(page.locator("#result-record")).toContainText("Новый личный рекорд");
    await expect(page.locator("#result-level")).toContainText("Легко");
    await expect(page.locator("#result-hit-timing dt")).toHaveText(["Рано", "0 мс", "Поздно"]);
    await expect(page.locator("#result-hit-timing")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#result-diagnostics summary")).toHaveText("Диагностика");
    await expect(page.locator("#result-frames-input")).toBeHidden();
    await expect(page.locator("#replay-button")).toBeFocused();
    await expect(page.locator("#replay-button")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#result-back")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("glass-ferry-results-ru.jpg"), type: "jpeg", quality: 93 });
    await page.locator("#result-diagnostics summary").click();
    await page.locator("#result-frames-input").click();
    await expect(page.locator("#input-timing-data")).toHaveValue(/^kind,lane,eventMs,/);
    await page.keyboard.press("Escape");
    await page.locator("#replay-button").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(page.locator(".scorebar")).toBeVisible();
  });
});

test("a local recording keeps its best on replay and after reopening from the offline library", async ({ page, context }) => {
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator("#track-file").setInputFiles({ name: "practice-beats.wav", mimeType: "audio/wav", buffer: waveFile(12) });
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-screen")).toBeVisible();
  await page.evaluate(async () => {
    const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(url);
    RhythmGame.prototype.countBeforePlay = async function () {
      window.runGame = this;
      window.replayTime = 0;
    };
    RhythmGame.prototype.playedTime = () => window.replayTime;
  });
  let best;
  for (const button of ["start-button", "replay-button"]) {
    await page.locator("#" + button).click();
    await page.waitForFunction(() => window.runGame?.phase === "playing" && window.runGame.recordedPlay);
    const run = await page.evaluate(() => {
      const key = (type, lane) => document.dispatchEvent(new KeyboardEvent(type, { code: ["KeyD", "KeyF", "KeyJ", "KeyK"][lane], bubbles: true }));
      for (const note of runGame.notes) {
        window.replayTime = note.time;
        let lane = note.lane;
        key("keydown", lane);
        for (const next of note.path?.slice(1) || []) {
          window.replayTime = next.time;
          if (next.lane !== lane) {
            key("keydown", next.lane);
            key("keyup", lane);
            lane = next.lane;
          }
        }
        key("keyup", lane);
      }
      window.replayTime = runGame.track.duration + 1;
      return [runGame.notes.length, runGame.track.difficulty];
    });
    expect(run[0]).toBeGreaterThan(0);
    await expect(page.locator("#result-back")).toBeVisible();
    await expect(page.locator("#result-accuracy")).toHaveText("100%");
    const score = await page.locator("#result-score").innerText();
    if (best) expect(score).toBe(best);
    await expect(page.locator("#result-record")).toContainText(best ? "Matched personal best" : "New personal best");
    best = score;
    console.log("PW-034 file replay", { notes: run[0], level: run[1], score });
  }
  await page.locator("#result-back").click();
  await context.setOffline(true);
  await page.reload();
  await page.locator('#title-pane [data-tab="history"]').click();
  await page.locator("#played-list li").filter({ hasText: "practice-beats.wav" }).locator(".history-play").click();
  await expect(page.locator("#ready-record")).toContainText(best);
});
