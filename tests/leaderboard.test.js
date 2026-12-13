import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../dist/catalog.js";
import { RunState } from "../dist/core/run-state.js";
import { localLeaderboard } from "./fixtures/local-leaderboard.js";

function leaderboard(t) {
  const { db, fetch } = localLeaderboard();
  t.after(() => db.close());
  const scores = (map, options) => fetch("/v1/maps/" + map + "/scores", options);
  const submit = (map, name, score) => scores(map, {
    method: "POST", headers: { Authorization: "Bearer " + "a".repeat(64), "Content-Type": "application/json" },
    body: JSON.stringify({ name, score })
  });
  return { db, fetch, scores, submit };
}

test("the beta schema and Worker keep bests per player and map revision", async t => {
  const { scores, submit } = leaderboard(t);
  const map = "glass-ferry-v2";
  assert.equal((await scores(map, { method: "POST" })).status, 401);
  assert.equal((await scores("unknown")).status, 404);
  assert.equal((await submit(map, "Player", 0)).status, 400);
  assert.equal((await submit(map, "Player", 1650)).status, 200);
  await submit(map, "Old", 650);
  assert.deepEqual(await (await scores(map)).json(), { scores: [{ name: "Player", score: 1650 }] });
  assert.deepEqual(await (await scores("glass-ferry")).json(), { scores: [] });
  assert.equal((await submit(map, "Игрок", 2700)).status, 200);
  assert.deepEqual(await (await scores(map)).json(), { scores: [{ name: "Игрок", score: 2700 }] });
});

// Pulsewake 1.1, 842078b:dist/catalog.js. Only heads and slide counts affect
// an all-perfect score. Sustain ticks raise display combo, never scoringCombo.
const legacy = [
  ["glass-ferry", 37, 5], ["copper-wire", 90, 7], ["night-market", 150, 9],
  ["red-shift", 241, 13], ["ion-storm", 417, 14]
];

function perfectScore(slides) {
  const run = new RunState([], 1);
  for (const hasPath of slides) run.hit(true, hasPath);
  return run.score;
}

const boards = [
  ...legacy.map(([id, heads, slides]) => [id, perfectScore(Array.from({ length: heads }, (_, i) => i < slides))]),
  ...catalog.map(map => [map.id + "-v2", perfectScore(map.notes.map(note => Boolean(note.path)))])
];

test("PW-052 only known chart revisions have a scoreboard", async t => {
  const { fetch, scores, submit } = leaderboard(t);
  const index = await fetch("/");
  assert.deepEqual((await index.json()).maps, boards.map(([id]) => id));
  for (const id of ["glass-ferry-v1", "glass-ferry-v3", "remix-v2"]) {
    assert.equal((await scores(id)).status, 404);
    assert.equal((await submit(id, "Player", 42550)).status, 404);
  }
});

for (const [id, maximum] of boards) {
  test("PW-052 accepts a perfect run and rejects one point above it on " + id, async t => {
    const { scores, submit } = leaderboard(t);
    const best = { scores: [{ name: "Perfect", score: maximum }] };
    assert.deepEqual(await (await submit(id, "Perfect", maximum)).json(), best);
    const rejected = await submit(id, "Excess", maximum + 1);
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { error: "invalid_score" });
    assert.deepEqual(await (await scores(id)).json(), best);
  });
}

test("PW-052 keeps old rows visible and the Glass Ferry replay eligible on the same board", async t => {
  const { db, scores, submit } = leaderboard(t);
  const id = "glass-ferry-v2";
  db.prepare("INSERT INTO scores VALUES (?, ?, ?, ?)").run(id, "old-player", "Existing", 46990);
  const board = { scores: [{ name: "Existing", score: 46990 }, { name: "Replay", score: 42550 }] };
  assert.deepEqual(await (await submit(id, "Replay", 42550)).json(), board);
  assert.equal((await submit(id, "Player", 46990)).status, 400);
  assert.deepEqual(await (await scores(id)).json(), board);
  assert.equal((await submit("glass-ferry", "Player", 46990)).status, 200);
});
