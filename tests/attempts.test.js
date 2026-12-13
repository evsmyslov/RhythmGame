import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { catalog } from "../dist/catalog.js";
import { attemptLedger } from "../leaderboard/offline/attempts.js";
import { maxPackedBytes, packAttempt } from "../leaderboard/offline/frame-pack.js";
import { chartFingerprint, rules } from "../leaderboard/offline/replay.js";
import { localLeaderboard } from "./fixtures/local-leaderboard.js";

const token = "a".repeat(64);
const player = createHash("sha256").update(token).digest("hex");
const map = "glass-ferry-v2";
const ttlMs = 120000; // Test input only.
const header = { rules, map, fingerprint: chartFingerprint(map), offsetMs: 0 };
const glass = catalog.find(m => m.id === "glass-ferry");

// The same first Miss and 120 ms late Good as the browser keyboard control.
function keyboard(perfect) {
  const events = [["frame", 0]];
  for (const [index, note] of glass.notes.entries()) {
    if (!perfect && index === 0) continue;
    let lane = note.lane;
    let time = note.time + (!perfect && index === 1 ? .12 : 0);
    events.push(["keydown", time, lane]);
    for (const point of note.path?.slice(1) ?? []) {
      time = point.time;
      events.push(["keydown", time, point.lane]);
      if (lane !== point.lane) events.push(["keyup", time, lane]);
      lane = point.lane;
    }
    events.push(["keyup", time, lane]);
  }
  events.push(["frame", glass.duration + .1]);
  return packAttempt(JSON.stringify({ ...header, events }));
}

const replay = { name: "Ferry", score: 42550, packed: keyboard(false) };
const ideal = { name: "Perfect", score: 44260, packed: keyboard(true) };
const recorded = { status: "recorded", score: 42550, best: 42550 };

function setup(t, now = () => 0) {
  const board = localLeaderboard();
  t.after(() => board.db.close());
  const ledger = attemptLedger(board.db, { ttlMs, now });
  const request = { ...ledger.issue(player, map), ...replay };
  const changes = () => board.db.prepare("SELECT total_changes() AS n").get().n;
  const rows = () => board.db.prepare("SELECT name, score FROM scores WHERE map = ?").all(map).map(r => ({ ...r }));
  return { ...board, ...ledger, request, rows, changes };
}

test("PW-052 an identical retry recovers the original response without rewriting a newer best", t => {
  const { db, issue, submit, request, rows, changes } = setup(t);
  assert.deepEqual(submit(player, request), recorded);
  const better = { ...issue(player, map), ...ideal };
  assert.notEqual(better.id, request.id);
  assert.equal(submit(player, better).best, 44260);
  const before = changes();
  const reopened = attemptLedger(db, { ttlMs, now: () => 10 });
  assert.deepEqual(reopened.submit(player, request), recorded);
  assert.equal(before, changes());
  assert.deepEqual(submit(player, { ...issue(player, map), ...replay }),
    { status: "duplicate", score: 42550, best: 44260 });
  assert.deepEqual(submit(player, { ...issue(player, map), ...replay, name: "Later" }), { ...recorded, best: 44260 });
  assert.deepEqual(rows(), [{ name: "Perfect", score: 44260 }]);
  const stored = JSON.stringify(db.prepare("SELECT * FROM offline_attempts").all());
  for (const raw of [token, request.id, "Ferry", "keydown", replay.packed.toString("base64")]) {
    assert.equal(stored.includes(raw), false);
  }
});

test("PW-052 a delayed retry leaves an equal-score rename by the existing Worker intact", async t => {
  const { submit, request, fetch, rows, changes } = setup(t);
  submit(player, request); // The response was lost after commit.
  const path = "/v1/maps/" + map + "/scores";
  const response = await fetch(path, {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Ferry 2", score: 42550 })
  });
  assert.equal(response.status, 200);
  const before = changes();
  assert.deepEqual(submit(player, request), recorded);
  assert.equal(changes(), before);
  assert.deepEqual(rows(), [{ name: "Ferry 2", score: 42550 }]);
  assert.deepEqual(await (await fetch(path)).json(), { scores: rows() });
});

test("PW-052 binds player, chart, rules, score, name and exact packet to the attempt", t => {
  const { issue, submit, request, rows, changes } = setup(t);
  const other = "f".repeat(64);
  assert.throws(() => issue(player, "glass-ferry"), /chart/);
  assert.throws(() => issue("untrusted", map), /player/);
  const wrongMap = { ...issue(player, "ion-storm-v2"), ...replay };
  const before = changes();
  assert.equal(submit(player, wrongMap).status, "invalid");
  for (const change of [{ rules: "future" }, { packed: replay.packed.subarray(2) }, { score: 42551 },
    { name: "" }, { name: "a".repeat(23) }, { score: 42550.5 }, { player: other },
    { packed: Buffer.alloc(maxPackedBytes + 1) }]) {
    assert.equal(submit(player, { ...request, ...change }).status, "invalid");
  }
  assert.equal(changes(), before);
  for (const consumed of [false, true]) {
    if (consumed) assert.deepEqual(submit(player, request), recorded);
    assert.equal(submit(other, request).status, "unavailable");
    assert.equal(submit(player, { ...request, map: "ion-storm-v2" }).status, "unavailable");
    assert.equal(submit(player, { ...request, id: "0".repeat(32) }).status, "unavailable");
  }
  for (const change of [{ name: "New" }, { score: 44260 }, { packed: ideal.packed }, ideal]) {
    assert.equal(submit(player, { ...request, ...change }).status, "conflict");
  }
  assert.deepEqual(rows(), [{ name: "Ferry", score: 42550 }]);
});

test("PW-052 a stored ticket from another chart or rules version cannot confirm a submission", t => {
  const { db, submit, request, rows } = setup(t);
  db.prepare("UPDATE offline_attempts SET fingerprint = ?").run(chartFingerprint("ion-storm-v2"));
  assert.equal(submit(player, request).status, "unavailable");
  db.prepare("UPDATE offline_attempts SET fingerprint = ?, rules = ?").run(header.fingerprint, "previous");
  assert.equal(submit(player, request).status, "unavailable");
  assert.deepEqual(rows(), []);
});

test("PW-052 expiry is exclusive and pruning never removes leaderboard scores", t => {
  let ms = 10;
  const { submit, issue, request, rows, pruneExpired } = setup(t, () => ms);
  const unused = { ...issue(player, map), ...ideal };
  ms = 9;
  assert.equal(submit(player, request).status, "expired");
  ms = 10 + ttlMs - 1;
  assert.deepEqual(submit(player, request), recorded);
  const fresh = { ...issue(player, map), ...ideal };
  assert.equal(pruneExpired(), 0);
  ms++;
  assert.equal(submit(player, request).status, "expired");
  assert.equal(submit(player, unused).status, "expired");
  assert.equal(pruneExpired(), 2);
  assert.equal(submit(player, request).status, "unavailable");
  assert.deepEqual(rows(), [{ name: "Ferry", score: 42550 }]);
  assert.equal(submit(player, fresh).best, 44260);
});

test("PW-052 expiry during replay is rechecked with the write lock held", t => {
  const times = [0, ttlMs - 1, ttlMs];
  const { submit, request, rows } = setup(t, () => times.shift());
  assert.equal(submit(player, request).status, "expired");
  assert.deepEqual(rows(), []);
});

test("PW-052 failed play closes its own attempt without writing a score", t => {
  const { submit, request, rows, changes } = setup(t);
  const packed = packAttempt(JSON.stringify({ ...header, events: [["frame", 0], ["frame", 52.34]] }));
  const failed = { ...request, packed, score: 0 };
  assert.deepEqual(submit(player, failed), { status: "failed" });
  const before = changes();
  assert.deepEqual(submit(player, failed), { status: "failed" });
  assert.equal(submit(player, request).status, "conflict");
  assert.equal(changes(), before);
  assert.deepEqual(rows(), []);
});

test("PW-052 a failed receipt write rolls back the best and allows a clean retry", t => {
  const { db, submit, request, rows } = setup(t);
  db.exec(`CREATE TEMP TRIGGER interrupt_receipt BEFORE UPDATE ON offline_attempts
    BEGIN SELECT RAISE(ABORT, 'simulated storage error'); END`);
  assert.throws(() => submit(player, request), /simulated storage error/);
  assert.deepEqual(rows(), []);
  assert.equal(db.prepare("SELECT request_hash FROM offline_attempts").get().request_hash, null);
  db.exec("DROP TRIGGER interrupt_receipt");
  assert.deepEqual(submit(player, request), recorded);
});

test("PW-052 a new ticket suppresses repeat work without freezing equal-score name changes", t => {
  const { issue, submit, request, rows, changes } = setup(t);
  assert.deepEqual(submit(player, request), recorded);
  const second = { ...issue(player, map), ...replay };
  const before = changes();
  const duplicate = { ...recorded, status: "duplicate" };
  assert.deepEqual(submit(player, second), duplicate);
  assert.deepEqual(submit(player, second), duplicate);
  assert.equal(changes() - before, 1); // Just the receipt for the second ticket.
  for (const name of ["Ferry 2", "Ferry"]) {
    assert.deepEqual(submit(player, { ...issue(player, map), ...replay, name }), recorded);
    assert.deepEqual(rows(), [{ name, score: 42550 }]);
  }
  const other = "f".repeat(64);
  assert.deepEqual(submit(other, { ...issue(other, map), ...replay }), recorded);
  assert.equal(rows().length, 2);
});

test("PW-052 expiry of another ticket cannot convert a skipped replay into a new result", t => {
  let ms = 0;
  const { db, issue, submit, request, changes } = setup(t, () => ms);
  assert.deepEqual(submit(player, request), recorded);
  ms = 1;
  const second = { ...issue(player, map), ...replay };
  const before = changes();
  const times = [ttlMs - 1, ttlMs];
  const racing = attemptLedger(db, { ttlMs, now: () => times.shift() });
  assert.deepEqual(racing.submit(player, second), { status: "retry" });
  assert.equal(changes(), before);
  ms = ttlMs;
  assert.deepEqual(submit(player, second), recorded);
  assert.equal(changes() - before, 1);
});

test("PW-052 an issuance quota counts spent tickets across maps and leaves reads and retries open", async t => {
  let ms = 0;
  const { db, request, fetch } = setup(t, () => ms);
  const capped = attemptLedger(db, { ttlMs, now: () => ms, maxLivePerPlayer: 1 });
  assert.equal(capped.issue(player, map).status, "limited");
  assert.deepEqual(capped.submit(player, request), recorded);
  assert.equal(capped.issue(player, "ion-storm-v2").status, "limited");
  assert.ok(capped.issue("f".repeat(64), map).id);
  assert.deepEqual(capped.submit(player, request), recorded);
  assert.deepEqual(await (await fetch("/v1/maps/" + map + "/scores")).json(),
    { scores: [{ name: "Ferry", score: 42550 }] });
  ms = ttlMs;
  assert.ok(capped.issue(player, map).id);
});

test("PW-052 busy decoders leave retries, duplicates and reads available", async t => {
  const { db, request, fetch, changes } = setup(t);
  const slots = new Uint8Array(new SharedArrayBuffer(1));
  const ledger = attemptLedger(db, { ttlMs, now: () => 0, slots });
  assert.deepEqual(ledger.submit(player, request), recorded);
  assert.equal(slots[0], 0);
  const next = { ...ledger.issue(player, map), ...ideal };
  const duplicate = { ...ledger.issue(player, map), ...replay };
  Atomics.store(slots, 0, 1);
  const before = changes();
  assert.equal(ledger.submit(player, next).status, "busy");
  assert.deepEqual(ledger.submit(player, request), recorded);
  assert.equal(changes(), before);
  assert.equal(ledger.submit(player, duplicate).status, "duplicate");
  assert.equal(slots[0], 1);
  assert.equal((await fetch("/v1/maps/" + map + "/scores")).status, 200);
  Atomics.store(slots, 0, 0);
  assert.equal(ledger.submit(player, { ...next, packed: Buffer.alloc(3) }).status, "invalid");
  assert.equal(slots[0], 0);
  assert.equal(ledger.submit(player, next).best, 44260);
  assert.equal(slots[0], 0);
});

for (const mode of ["identical", "conflicting", "separate tickets"]) {
  test("PW-052 concurrent submissions commit one score (" + mode + ")", async t => {
    const dir = mkdtempSync(join(tmpdir(), "pw-attempt-"));
    const path = join(dir, "board.sqlite");
    const db = new DatabaseSync(path);
    const workers = [];
    t.after(async () => {
      await Promise.all(workers.map(worker => worker.terminate()));
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    db.exec(readFileSync(new URL("../leaderboard/drizzle/0000_scores.sql", import.meta.url), "utf8"));
    const ledger = attemptLedger(db, { ttlMs, now: () => 0 });
    const ticket = ledger.issue(player, map);
    const gate = new SharedArrayBuffer(4);
    const separate = mode === "separate tickets";
    const otherTicket = separate ? ledger.issue(player, map) : ticket;
    const requests = [{ ...ticket, ...replay }, { ...otherTicket, ...(mode === "conflicting" ? ideal : replay) }];
    const results = await Promise.all(requests.map(request => new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./fixtures/submit-attempt.js", import.meta.url),
        { workerData: { path, request, gate, ttlMs, player } });
      workers.push(worker);
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", code => reject(Error("No reply, worker exited " + code)));
    })));
    assert.equal(new Int32Array(gate)[0], 2);
    // A second ticket only needs its own receipt. The score is written once.
    assert.deepEqual(results.map(r => r.changes).sort(), [separate ? 1 : 0, 2]);
    const winner = results.findIndex(r => r.changes === 2);
    const { name, score } = requests[winner];
    const receipt = { status: "recorded", score, best: score };
    assert.deepEqual(results[winner].reply, receipt);
    const expected = separate ? { ...receipt, status: "duplicate" } : receipt;
    assert.deepEqual(results[1 - winner].reply, mode === "conflicting" ? { status: "conflict" } : expected);
    assert.deepEqual(ledger.submit(player, requests[winner]), receipt);
    assert.deepEqual({ ...db.prepare("SELECT name, score FROM scores").get() }, { name, score });
  });
}
