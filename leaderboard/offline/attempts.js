// PW-052 experiment for a disposable SQLite copy of the beta schema.
// The caller supplies the authenticated player's hash separately from the payload.
import { createHash, randomBytes } from "node:crypto";
import { maxPackedBytes, unpackAttempt } from "./frame-pack.js";
import { chartFingerprint, rules } from "./replay.js";

const hash = value => createHash("sha256").update(value).digest("hex");
const fields = ["id", "map", "rules", "name", "score", "packed"];
const isPlayer = player => typeof player === "string" && /^[0-9a-f]{64}$/.test(player);

export function attemptLedger(db, { ttlMs, now = Date.now }) {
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
  CREATE INDEX IF NOT EXISTS offline_expiry ON offline_attempts (expires_ms)`);
  const read = db.prepare("SELECT * FROM offline_attempts WHERE id_hash = ?");
  const reserve = db.prepare(`INSERT INTO offline_attempts
    (id_hash, player, map, fingerprint, rules, issued_ms, expires_ms) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const saveReceipt = db.prepare(`UPDATE offline_attempts SET request_hash = ?, receipt = ?
    WHERE id_hash = ? AND request_hash IS NULL`);
  const writeBest = db.prepare(`INSERT INTO scores (map, player, name, score) VALUES (?, ?, ?, ?)
    ON CONFLICT (map, player) DO UPDATE SET name=excluded.name, score=excluded.score
    WHERE excluded.score >= scores.score`);
  const readBest = db.prepare("SELECT score FROM scores WHERE map = ? AND player = ?");

  function issue(player, map) {
    const fingerprint = chartFingerprint(map);
    if (!isPlayer(player) || !fingerprint) throw new TypeError("Unknown player or chart");
    const issued = clock();
    if (!Number.isSafeInteger(issued + ttlMs)) throw new RangeError("Attempt expiry");
    const id = randomBytes(16).toString("hex");
    reserve.run(hash(id), player, map, fingerprint, rules, issued, issued + ttlMs);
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
    function prior() {
      const row = read.get(key);
      if (!row || row.player !== player || row.map !== map || row.rules !== rules ||
          row.fingerprint !== chartFingerprint(map)) return { status: "unavailable" };
      const time = clock();
      if (time < row.issued_ms || time >= row.expires_ms) return { status: "expired" };
      if (row.request_hash === null) return null;
      return row.request_hash === digest ? JSON.parse(row.receipt) : { status: "conflict" };
    }

    const cached = prior();
    if (cached) return cached;
    // Never hold the write lock while inflating and replaying an input stream.
    let result;
    try { result = unpackAttempt(packet).result; }
    catch { return { status: "invalid" }; }
    if (result.map !== map || result.score !== score) return { status: "invalid" };

    db.exec("BEGIN IMMEDIATE");
    try {
      // Another connection may have committed, or the ticket may have expired.
      let receipt = prior();
      if (!receipt) {
        if (result.phase === "finished" && result.score > 0) {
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
