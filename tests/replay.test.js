import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import { packAttempt, unpackAttempt } from "../leaderboard/offline/frame-pack.js";
import { catalog } from "../dist/catalog.js";
import { matchesCompletion, replayAttempt } from "../leaderboard/offline/replay.js";

const map = catalog.find(m => m.id === "glass-ferry");
const header = {
  rules: "slice22-v1", map: "glass-ferry-v2", offsetMs: 0,
  fingerprint: createHash("sha256").update(JSON.stringify([map.difficulty, map.notes])).digest("hex")
};
const trace = (...events) => JSON.stringify({ ...header, events: [["frame", 0], ...events] });
const end = ["frame", 52.34];
const idle = trace(end);

test("PW-052 checks the map, rules and envelope before replay", () => {
  const log = JSON.parse(idle);
  for (const change of [
    { rules: "other" }, { map: "glass-ferry" }, { map: "unknown-v2" }, { map: "red-shift-v2" },
    { fingerprint: "wrong" }, { offsetMs: -221 }, { offsetMs: 220.5 }, { score: 1234 },
    { events: [] }, { events: [end] }, { events: Array(20001).fill(["frame", 0]) }
  ]) assert.throws(() => replayAttempt(JSON.stringify({ ...log, ...change })), /version|chart|offset|start/);
  assert.throws(() => replayAttempt(" ".repeat(1024 * 1024 + 1)), /size/);
  assert.throws(() => replayAttempt("{"), /json/);
  assert.equal(matchesCompletion("null", {}), false);
});

test("PW-052 rejects missing boundaries, reversed time and activity outside play", () => {
  for (const events of [
    [["frame", 0.1]], [["frame", 2], ["frame", 1], end], [end, end],
    [["frame", -1], end], [["frame", 99]], [["frame", null], end], [["pause", 1], end],
    [["resume", 1], end], [["pause", 1], ["resume", 2], end],
    [["pause", 1], ["down", 1, 0, 0], end], [["pause", 1], ["resume", 1], end]
  ]) assert.throws(() => replayAttempt(trace(...events)), /time|end|resume|incomplete|contact/);
});

test("PW-052 keeps contact identity and order even at identical timestamps", () => {
  const down = ["down", 3.15, 0, 0];
  const up = ["up", 3.15, 0, 0];
  for (const events of [
    [up, down], [down, down], [down, up, up], [down, ["cancel", 3.15, 1, 0]],
    [down, ["move", 3.15, 0, 4]], [down, ["tap", 3.15, 0, 0]],
    [down, ["pause", 3.15], ["resume", 3.15], ["frame", 3.15], up],
    [["down", 3.15, 0, null]], [["down", 3.15, 16, 0]], [["down", 3.15, 1, .1, 2]],
    [["keyup", 1, 0]], [["keydown", 1, 1.5]], [["keydown", 1, 4]]
  ]) assert.throws(() => replayAttempt(trace(...events, end)), /pointer|contact|key/);
  const oneHit = trace(down, up, end);
  const result = replayAttempt(oneHit);
  assert.equal(result.score, 1000);
  assert.equal(result.phase, "failed");
  assert.equal(matchesCompletion(oneHit, result), false);
  assert.equal(replayAttempt(idle).score, 0);
  assert.deepEqual(replayAttempt(oneHit), result);
});

test("PW-052 preserves absolute frame anchors and the exact edge of the Good window", () => {
  const edge = map.notes[0].time + .25;
  for (const time of [edge, edge + 4 * Number.EPSILON]) {
    // 0.2 + (0.9 - 0.2) evaluates to 0.8999999999999999.
    const regular = Array.from({ length: 96 }, (_, i) => ["frame", 1 + i / 64]);
    const log = trace(["frame", .2], ["frame", .9], ...regular, ["frame", time],
      ["down", time, 0, 0], ["up", time, 0, 0], end);
    const packed = packAttempt(log);
    const encoded = JSON.parse(gunzipSync(packed));
    assert.equal(encoded.codec, "frame-delta-v1");
    assert.deepEqual(encoded.events.slice(0, 3), [0, .2, ["frame", .9]]);
    const { json, result } = unpackAttempt(packed);
    assert.equal(json, log);
    assert.equal(result.score, time === edge ? 650 : 0);
  }
});

test("PW-052 bounds compressed data and revalidates events after unpacking", () => {
  const packed = packAttempt(idle);
  assert.throws(() => unpackAttempt(packed.subarray(0, packed.length - 1)));
  assert.throws(() => unpackAttempt(Buffer.alloc(2 * 1024 * 1024 + 1)), /Packed size/);
  assert.throws(() => unpackAttempt(gzipSync(Buffer.alloc(2 * 1024 * 1024 + 1))), { code: "ERR_BUFFER_TOO_LARGE" });
  const pack = events => gzipSync(JSON.stringify({ ...header, events, codec: "frame-delta-v1" }));
  assert.deepEqual(packed, gzipSync(idle));
  assert.equal(unpackAttempt(packed).json, idle);
  assert.throws(() => unpackAttempt(gzipSync('{"codec":"unknown"}')), /Frame format/);
  assert.throws(() => unpackAttempt(pack([0, -1])), /Frame step/);
  assert.throws(() => unpackAttempt(pack([0, ["frame", "1"], 2])), /Frame event/);
  assert.throws(() => unpackAttempt(pack([0, 1, ["up", 1, 0, 0], end])), /unpaired/);
  assert.throws(() => unpackAttempt(pack([0, 1])), /incomplete/);
});
