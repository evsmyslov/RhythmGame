// Local experiment only. No replay is accepted by the public score endpoint.
import { createHash } from "node:crypto";
import { catalog } from "../../dist/catalog.js";
import { difficulties } from "../../dist/audio.js";
import { RhythmGame } from "../../dist/game.js";

export const maxEvents = 20000;
export const maxLogBytes = 1024 * 1024;
export const rules = "slice22-v1";
const charts = new Map(catalog.map(map => {
  const fingerprint = createHash("sha256").update(JSON.stringify([map.difficulty, map.notes])).digest("hex");
  // The bundled masters decoded by loadMap in Chromium end on a 32 kHz sample.
  const duration = Math.ceil(map.duration * 32000) / 32000;
  return [map.id + "-v2", { ...map, duration, fingerprint }];
}));

export function chartFingerprint(map) {
  return charts.get(map)?.fingerprint;
}

class InvalidReplay extends Error {}
function requireReplay(condition, reason) {
  if (!condition) throw new InvalidReplay(reason);
}

function silent() {}

// Use the trusted checkout's judgement and RunState on fresh notes. Bypass the
// DOM constructor, renderer, audio output and record writer, never the hit path.
function createSession(track, offsetMs) {
  const game = Object.assign(Object.create(RhythmGame.prototype), {
    track, settings: difficulties[track.difficulty], timingOffset: offsetMs / 1000,
    phase: "playing", keys: new Set(), pointers: new Map(),
    playedTime() { return this.mediaSec; },
    healthMeter: { classList: { add: silent } },
    field: { reset: silent, illuminate: silent, fadeSlide: silent, lanePosition: position => position },
    hitSounds: { play: silent },
    celebrateCombo: silent, updateCombo: silent, feedback: silent, clearFeedback: silent,
    draw: silent, lightPads: silent, renderHealth: silent, showMiss: silent,
    stopAudio: silent, updateProgress: silent, updateScores: silent,
    showReady() { this.phase = "paused"; },
    endRun(failed) { this.phase = failed ? "failed" : "finished"; }
  });
  game.reset();
  return game;
}

function frame(game, time) {
  // Non-stream tick order. No animation callback or browser clock in Node.
  const chartSec = time - game.timingOffset;
  game.updateSlide(chartSec);
  game.markMisses(chartSec);
  if (game.phase === "playing") game.drainHealth(chartSec);
  if (game.phase === "playing" && time >= game.track.duration + Math.max(0, game.timingOffset)) game.finish();
}

function applyEvent(game, event) {
  requireReplay(Array.isArray(event), "event");
  const [kind, time, id, position] = event;
  // The keyboard control deliberately jumps one second beyond the audio end.
  const end = game.track.duration + Math.max(0, game.timingOffset);
  requireReplay(Number.isFinite(time) && time >= game.mediaSec && time <= end + 1, "time");
  if (game.phase === "paused") {
    requireReplay(kind === "resume" && event.length === 2 && time === game.mediaSec, "resume");
    game.phase = "resuming";
    return;
  }
  if (game.phase === "resuming") {
    requireReplay(kind === "frame" && time === game.mediaSec, "resume frame");
    game.phase = "playing";
  }
  requireReplay(game.phase === "playing", "after end");
  requireReplay(kind !== "resume", "unexpected resume");
  game.mediaSec = time;
  if (kind === "frame" || kind === "pause") {
    requireReplay(event.length === 2, "clock event");
    if (kind === "frame") frame(game, time);
    else game.pause(false, time);
    return;
  }
  if (kind === "keydown" || kind === "keyup") {
    requireReplay(event.length === 3 && Number.isInteger(id) && id >= 0 && id <= 3, "key");
    if (kind === "keydown") {
      game.keys.add(id);
      game.press(id, true);
    } else {
      requireReplay(game.keys.has(id), "unpaired key");
      const chartSec = game.slide ? game.inputChartTime() : null;
      if (chartSec !== null) game.releaseSlideInput(chartSec, id);
      game.keys.delete(id);
      if (chartSec !== null) game.updateSlide(chartSec);
    }
    return;
  }

  requireReplay(event.length === 4 && Number.isInteger(id) && id >= 0 && id < 16 &&
    Number.isFinite(position) && position >= -.5 && position <= 3.5, "pointer");
  if (kind === "down") {
    requireReplay(!game.pointers.has(id), "duplicate contact");
    game.pointers.set(id, position);
    game.press(Math.max(0, Math.min(3, Math.round(position))), true);
    return;
  }
  requireReplay(game.pointers.has(id), "unpaired contact");
  if (kind === "move") {
    game.pointers.set(id, position);
    if (game.slide) game.updateSlide(game.inputChartTime());
  } else {
    requireReplay(kind === "up" || kind === "cancel", "contact type");
    game.releasePointer({ pointerId: id, clientX: position }, kind === "cancel");
  }
}

export function replayAttempt(json) {
  requireReplay(typeof json === "string" && Buffer.byteLength(json) <= maxLogBytes, "size");
  let log;
  try { log = JSON.parse(json); } catch { throw new InvalidReplay("json"); }
  requireReplay(log?.rules === rules && Object.keys(log).length === 5, "version");
  const track = charts.get(log.map);
  requireReplay(track && log.fingerprint === track.fingerprint, "chart");
  requireReplay(Number.isInteger(log.offsetMs) && Math.abs(log.offsetMs) <= 220, "offset");
  requireReplay(Array.isArray(log.events) && log.events.length <= maxEvents &&
    log.events[0]?.[0] === "frame" && log.events[0][1] === 0, "start");
  const game = createSession(track, log.offsetMs);
  game.mediaSec = 0;
  for (const event of log.events) applyEvent(game, event);
  requireReplay(game.phase === "finished" || game.phase === "failed", "incomplete");
  const { score, accuracy, combo, maxCombo, scoringCombo, perfect, good, misses, extraTaps, health } = game.run;
  return { map: log.map, phase: game.phase, score, accuracy, combo, maxCombo, scoringCombo, perfect, good, misses, extraTaps, health };
}

// A match establishes consistency only. A fabricated input stream can also match.
export function matchesCompletion(json, claimed) {
  try {
    const result = replayAttempt(json);
    return result.phase === "finished" && Object.entries(result).every(([key, value]) => claimed?.[key] === value);
  } catch (error) {
    if (error instanceof InvalidReplay) return false;
    throw error;
  }
}
