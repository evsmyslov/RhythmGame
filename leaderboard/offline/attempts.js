// PW-052 experiment for a disposable SQLite copy of the beta schema.
// The caller supplies the authenticated player's hash separately from the payload.
import { createHash, randomBytes } from "node:crypto";
import { maxPackedBytes, unpackAttempt } from "./frame-pack.js";
import { chartFingerprint, rules } from "./replay.js";

const hash = value => createHash("sha256").update(value).digest("hex");
const fields = ["id", "map", "rules", "name", "score", "packed"];
const isPlayer = player => typeof player === "string" && /^[0-9a-f]{64}$/.test(player);

// Optional local load experiment. Threads share one byte per decoder slot.
// Callers that need a distributed limit cannot use this process-local pool.
export function attemptLedger(db, { ttlMs, now = Date.now, maxLivePerPlayer = null, slots = null }) {
  if (slots !== null && (!(slots instanceof Uint8Array) || !(slots.buffer instanceof SharedArrayBuffer) ||
      slots.length === 0)) throw new TypeError("Expected shared replay slots");
  if (maxLivePerPlayer !== null && (!Number.isSafeInteger(maxLivePerPlayer) || maxLivePerPlayer < 1)) {
    throw new RangeError("Attempt quota");
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new RangeError("Attempt lifetime");
  function clock() {
    const ms = now();
    if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError("Attempt clock");
    return ms;
  }

  db.exec(`CREATE TABLE IF NOT EXISTS offline_attempts (
    id_hash TEXT PRIMARY KEY,
    player TEXT NOT NULL,
    map TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    rules TEXT NOT NULL,
    issued_ms INTEGER NOT NULL,
    expires_ms INTEGER NOT NULL,
    request_hash TEXT,
    receipt TEXT,
    CHECK ((request_hash IS NULL) = (receipt IS NULL))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS offline_expiry ON offline_attempts (expires_ms);
  CREATE INDEX IF NOT EXISTS offline_player ON offline_attempts (player, expires_ms);
  CREATE INDEX IF NOT EXISTS offline_payload ON offline_attempts (player, request_hash, expires_ms)`);
  const read = db.prepare("SELECT * FROM offline_attempts WHERE id_hash = ?");
  // Check and reserve in a single statement across connections. Spent tickets
  // still count until expiry. A retry never asks for another ticket.
  const reserve = db.prepare(`INSERT INTO offline_attempts
    (id_hash, player, map, fingerprint, rules, issued_ms, expires_ms)
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE ? IS NULL OR (SELECT count(*) FROM offline_attempts WHERE player = ? AND expires_ms > ?) < ?`);
  // A duplicate cannot extend the original receipt's replay window.
  // A new ticket may still rename an equal best, even back to a previous name.
  const previous = db.prepare(`SELECT s.score AS best FROM offline_attempts a
    JOIN scores s ON s.player = a.player AND s.map = a.map
    WHERE a.player = ? AND a.request_hash = ? AND a.map = ? AND a.fingerprint = ? AND a.rules = ?
      AND a.issued_ms <= ? AND a.expires_ms > ? AND json_extract(a.receipt, '$.status') = 'recorded'
      AND (s.score > ? OR (s.score = ? AND s.name = ?)) LIMIT 1`);
  const saveReceipt = db.prepare(`UPDATE offline_attempts SET request_hash = ?, receipt = ?
    WHERE id_hash = ? AND request_hash IS NULL`);
  const writeBest = db.prepare(`INSERT INTO scores (map, player, name, score) VALUES (?, ?, ?, ?)
    ON CONFLICT (map, player) DO UPDATE SET name=excluded.name, score=excluded.score
    WHERE excluded.score > scores.score OR (excluded.score = scores.score AND excluded.name <> scores.name)`);
  const readBest = db.prepare("SELECT score FROM scores WHERE map = ? AND player = ?");

  function issue(player, map) {
    const fingerprint = chartFingerprint(map);
    if (!isPlayer(player) || !fingerprint) throw new TypeError("Unknown player or chart");
    const issued = clock();
    if (!Number.isSafeInteger(issued + ttlMs)) throw new RangeError("Attempt expiry");
    const id = randomBytes(16).toString("hex");
    const inserted = reserve.run(hash(id), player, map, fingerprint, rules, issued, issued + ttlMs,
      maxLivePerPlayer, player, issued, maxLivePerPlayer);
    if (!inserted.changes) return { status: "limited" };
    return { id, map, rules };
  }

  function submit(player, request) {
    if (!request || Object.keys(request).length !== fields.length ||
        !fields.every(key => Object.hasOwn(request, key))) return { status: "invalid" };
    const { id, map, rules: version, score, packed } = request;
    const name = typeof request.name === "string" ? request.name.trim() : "";
    if (!isPlayer(player) || typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id) ||
        !chartFingerprint(map) || version !== rules || !/^[\p{L}\p{N} _.-]{1,22}$/u.test(name) ||
        !Number.isSafeInteger(score) || score < 0 || !(packed instanceof Uint8Array) ||
        packed.byteLength > maxPackedBytes) return { status: "invalid" };

    const key = hash(id);
    const packet = Buffer.from(packed);
    const digest = createHash("sha256").update(JSON.stringify([name, score])).update(packet).digest("hex");
    function inspect() {
      const row = read.get(key);
      if (!row || row.player !== player || row.map !== map || row.rules !== rules ||
          row.fingerprint !== chartFingerprint(map)) return { reply: { status: "unavailable" } };
      const time = clock();
      if (time < row.issued_ms || time >= row.expires_ms) return { reply: { status: "expired" } };
      if (row.request_hash !== null) {
        return { reply: row.request_hash === digest ? JSON.parse(row.receipt) : { status: "conflict" } };
      }
      const duplicate = previous.get(player, digest, map, row.fingerprint, rules, time, time, score, score, name);
      return { duplicate };
    }

    const first = inspect();
    if (first.reply) return first.reply;
    // Never hold the write lock while inflating and replaying an input stream.
    let result;
    if (!first.duplicate) {
      const slot = slots?.findIndex((_, i) => Atomics.compareExchange(slots, i, 0, 1) === 0);
      if (slot === -1) return { status: "busy" };
      try {
        result = unpackAttempt(packet).result;
      } catch {
        return { status: "invalid" };
      } finally {
        if (slots) Atomics.store(slots, slot, 0);
      }
      if (result.map !== map || result.score !== score) return { status: "invalid" };
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      // Another connection may have committed, or the ticket may have expired.
      const current = inspect();
      let receipt = current.reply;
      if (!receipt) {
        if (current.duplicate) {
          receipt = { status: "duplicate", score, best: current.duplicate.best };
        } else if (!result) {
          // The earlier receipt expired while waiting for the lock. No result
          // was verified for this ticket. Leave it unused for a fresh retry.
          db.exec("ROLLBACK");
          return { status: "retry" };
        } else if (result.phase === "finished" && result.score > 0) {
          writeBest.run(map, player, name, result.score);
          receipt = { status: "recorded", score: result.score, best: readBest.get(map, player).score };
        } else {
          receipt = { status: "failed" };
        }
        if (saveReceipt.run(digest, JSON.stringify(receipt), key).changes !== 1) throw Error("Attempt state changed");
      }
      db.exec("COMMIT");
      return receipt;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  function pruneExpired() {
    return db.prepare("DELETE FROM offline_attempts WHERE expires_ms <= ?").run(clock()).changes;
  }
  return { issue, submit, pruneExpired };
}
