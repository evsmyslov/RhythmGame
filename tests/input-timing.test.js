import assert from "node:assert/strict";
import test from "node:test";
import { InputTimingLog } from "../dist/core/input-timing.js";

test("input summary keeps the newest 64 rows in order and excludes incomparable clocks", () => {
  const log = new InputTimingLog();
  for (let i = 1; i <= 65; i++) {
    log.record({ kind: "keydown", lane: 0, eventMs: i === 65 ? 1e12 : i, handlerMs: i + 5,
      sampledMs: i + 6, frameMs: null, frameMediaSec: null, chartSec: null, offsetSec: 0, recentMissSec: null });
  }
  const { count, p50, p95, csv } = log.report();
  assert.deepEqual([count, p50, p95], [63, 5, 5]);
  const [header, ...rows] = csv.split("\n");
  assert.equal(header.split(",").length, 11);
  assert.equal(rows.length, 64);
  assert.equal(rows[0].split(",")[2], "2");
  assert.equal(rows.at(-1).split(",")[4], "");
});
