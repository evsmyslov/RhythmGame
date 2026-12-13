import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { attemptLedger } from "../../leaderboard/offline/attempts.js";

const { path, player, request, gate, ttlMs } = workerData;
const db = new DatabaseSync(path);
try {
  db.exec("PRAGMA busy_timeout = 10000");
  let firstRead = true;
  const ledger = attemptLedger(db, { ttlMs, now() {
    if (firstRead) {
      // Both connections must observe the unused ticket before either can write.
      firstRead = false;
      const ready = new Int32Array(gate);
      if (Atomics.add(ready, 0, 1) === 0) {
        if (Atomics.wait(ready, 0, 1, 10000) === "timed-out") throw Error("Missing second connection");
      } else Atomics.notify(ready, 0);
    }
    return 100;
  } });
  const reply = ledger.submit(player, request);
  const changes = db.prepare("SELECT total_changes() AS n").get().n;
  parentPort.postMessage({ reply, changes });
} finally {
  db.close();
}
