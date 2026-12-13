import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { packAttempt, unpackAttempt } from "../../leaderboard/offline/frame-pack.js";
import { replayAttempt, matchesCompletion, rules } from "../../leaderboard/offline/replay.js";

// Only install on deterministic runs with a frozen local media clock. This probe
// and all input it sees stay in Playwright. The shipping game never loads it.
export async function beginLog(page, { animation = false } = {}) {
  await page.evaluate(async ({ rules, animation }) => {
    const game = window.attempt;
    const track = game.track;
    if (game.phase !== "playing" || game.playedTime() !== 0) throw Error("Expected a fresh attempt");
    const bytes = new TextEncoder().encode(JSON.stringify([track.difficulty, track.notes]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    // First tick already ran synchronously in start(), at media time zero.
    const events = [["frame", 0]];
    window.attemptLog = { rules, map: track.songId, fingerprint, offsetMs: Math.round(game.timingOffset * 1000), events };
    const contacts = new Map();
    for (const kind of ["down", "move", "up", "cancel"]) {
      window.addEventListener("pointer" + kind, event => {
        if (game.phase !== "playing") return;
        if (kind === "down") {
          if (event.button !== 0 || !document.getElementById("lane-controls").contains(event.target)) return;
          let slot = 0;
          while ([...contacts.values()].includes(slot)) slot++;
          contacts.set(event.pointerId, slot);
        }
        if (!contacts.has(event.pointerId)) return;
        const position = game.field.lanePosition(event.clientX, event.clientY);
        events.push([kind, game.playedTime(), contacts.get(event.pointerId), position]);
        if (kind === "up" || kind === "cancel") contacts.delete(event.pointerId);
      }, true);
    }
    for (const kind of ["keydown", "keyup"]) {
      window.addEventListener(kind, event => {
        const lane = ["KeyD", "KeyF", "KeyJ", "KeyK"].indexOf(event.code);
        if (game.phase === "playing" && lane >= 0 && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey) {
          events.push([kind, game.playedTime(), lane]);
        }
      }, true);
    }
    const pause = game.pause.bind(game);
    const tick = game.tick;
    let paused = false;
    game.pause = (...args) => {
      if (game.phase === "playing") {
        events.push(["pause", game.playedTime()]);
        contacts.clear();
        paused = true;
      }
      return pause(...args);
    };
    game.tick = frameTime => {
      if (game.phase === "playing") {
        if (paused) events.push(["resume", game.playedTime()]);
        paused = false;
        events.push(["frame", game.playedTime()]);
      }
      tick(frameTime);
    };
    if (animation) {
      cancelAnimationFrame(game.animation);
      game.animation = requestAnimationFrame(game.tick);
    }
  }, { rules, animation });
}

export async function checkLog(page, measure = false) {
  const { json, claimed } = await page.evaluate(() => {
    const { phase, run } = window.attempt;
    const { score, accuracy, combo, maxCombo, scoringCombo, perfect, good, misses, extraTaps, health } = run;
    return { json: JSON.stringify(window.attemptLog),
      claimed: { map: window.attempt.track.songId, phase, score, accuracy, combo, maxCombo, scoringCombo, perfect, good, misses, extraTaps, health } };
  });
  assert.deepEqual(replayAttempt(json), claimed);
  assert.equal(matchesCompletion(json, claimed), claimed.phase === "finished");
  const packed = packAttempt(json);
  const gzip = gzipSync(json).length;
  assert.ok(packed.length <= gzip);
  const restored = unpackAttempt(packed);
  assert.equal(restored.json, json);
  assert.deepEqual(restored.result, claimed);
  if (measure) {
    const timings = [], restoredMs = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      replayAttempt(json);
      timings.push(performance.now() - start);
      const decode = performance.now();
      unpackAttempt(packed);
      restoredMs.push(performance.now() - decode);
    }
    const { map, events } = JSON.parse(json);
    const median = samples => +samples.sort((a, b) => a - b)[7].toFixed(3);
    console.log("PW-052 replay", JSON.stringify({ map, events: events.length, bytes: Buffer.byteLength(json),
      gzip, packed: packed.length, medianMs: median(timings), unpackAndReplayMs: median(restoredMs) }));
  }
  return { json, claimed, packed };
}
