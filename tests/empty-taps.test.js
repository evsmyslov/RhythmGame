import assert from "node:assert/strict";
import test from "node:test";
import { difficulties } from "../dist/audio.js";
import { catalog } from "../dist/catalog.js";
import { RhythmGame } from "../dist/game.js";
import { RunState } from "../dist/core/run-state.js";

// Sweep schedules through the actual note, slide and health methods. The DOM,
// audio output and persistence paths are covered in browser/empty-taps.spec.js.
function blindChords(map, intervalMs, offsetMs) {
  const notes = map.notes.map(note => ({ ...note, judged: false }));
  const game = Object.create(RhythmGame.prototype);
  const noop = () => {};
  let seconds = 0;
  Object.assign(game, {
    track: map, notes, missCursor: 0, phase: "playing", settings: difficulties[map.difficulty],
    recentMisses: Array(4).fill(-Infinity), lateTapUsed: Array(4).fill(false),
    keys: new Set(), pointers: new Map(), run: new RunState(notes, map.difficulty),
    timingOffset: 0, playedTime: () => seconds, hitSounds: { play: noop },
    field: { illuminate: noop, celebrate: noop, fadeSlide: noop },
    feedback: noop, renderHealth: noop, updateCombo: noop, updateScores: noop,
    endRun(failed) { this.phase = failed ? "failed" : "finished"; }
  });

  let frame = 1;
  function advance(ms) {
    while (frame * 1000 / 60 <= ms && game.phase === "playing") {
      seconds = frame++ / 60;
      game.updateSlide(seconds);
      game.markMisses(seconds);
      if (game.phase === "playing") game.drainHealth(seconds);
    }
    seconds = ms / 1000;
  }

  for (let ms = offsetMs; ms < map.duration * 1000 && game.phase === "playing"; ms += intervalMs) {
    advance(ms);
    for (let lane = 0; lane < 4 && game.phase === "playing"; lane++) {
      game.keys.add(lane);
      game.press(lane, true);
    }
    advance(ms + Math.min(45, intervalMs / 2));
    for (let lane = 0; lane < 4 && game.phase === "playing"; lane++) {
      if (game.slide) game.releaseSlideInput(seconds, lane);
      game.keys.delete(lane);
      game.updateSlide(seconds);
    }
  }
  if (game.phase === "playing") game.finish();
  return game.phase;
}

test("blind four-key bursts cannot clear the five authored maps across 650 schedules", () => {
  const cleared = [];
  for (const map of catalog) {
    for (const ms of [70, 90, 100, 120, 140, 155, 170, 190, 210, 230, 250, 275, 300]) {
      for (let step = 0; step < 10; step++) {
        const offset = step * ms / 10;
        if (blindChords(map, ms, offset) !== "failed") cleared.push([map.id, ms, offset]);
      }
    }
  }
  assert.deepEqual(cleared, []);
});
