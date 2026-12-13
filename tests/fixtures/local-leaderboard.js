import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../../leaderboard/worker/index.js";

const schema = readFileSync(new URL("../../leaderboard/drizzle/0000_scores.sql", import.meta.url), "utf8");

// Exercise the actual Worker and migration. No HTTP connection or durable state.
export function localLeaderboard() {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  const DB = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        bind(...args) {
          return {
            run: () => statement.run(...args),
            all: () => ({ results: statement.all(...args) })
          };
        }
      };
    }
  };
  const fetch = (path, options) => worker.fetch(new Request("https://test.invalid" + path, options), { DB });
  return { db, fetch };
}
