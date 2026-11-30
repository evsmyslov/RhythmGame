import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../leaderboard/worker/index.js";

test("the beta schema and Worker keep bests per player and map revision", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(await readFile(new URL("../leaderboard/drizzle/0000_scores.sql", import.meta.url), "utf8"));
  const env = { DB: { prepare(sql) {
    const statement = db.prepare(sql);
    return { bind(...args) { return {
      run: () => statement.run(...args),
      all: () => ({ results: statement.all(...args) })
    }; } };
  } } };
  const scores = (map, options) => worker.fetch(new Request("https://test.invalid/v1/maps/" + map + "/scores", options), env);
  const map = "glass-ferry-v2";
  const submit = (name, score) => scores(map, {
    method: "POST", headers: { Authorization: "Bearer " + "a".repeat(64), "Content-Type": "application/json" },
    body: JSON.stringify({ name, score })
  });
  assert.equal((await scores(map, { method: "POST" })).status, 401);
  assert.equal((await scores("unknown")).status, 404);
  assert.equal((await submit("Player", 0)).status, 400);
  assert.equal((await submit("Player", 1650)).status, 200);
  await submit("Old", 650);
  assert.deepEqual(await (await scores(map)).json(), { scores: [{ name: "Player", score: 1650 }] });
  assert.deepEqual(await (await scores("glass-ferry")).json(), { scores: [] });
  assert.equal((await submit("Игрок", 2700)).status, 200);
  assert.deepEqual(await (await scores(map)).json(), { scores: [{ name: "Игрок", score: 2700 }] });
});
