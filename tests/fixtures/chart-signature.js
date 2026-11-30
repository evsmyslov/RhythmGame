import { createHash } from "node:crypto";

// Compare playable events at millisecond precision across JS runtimes.
export function signature(notes) {
  const point = n => [Math.round(n.time * 1000), n.lane];
  const events = notes.map(n => [point(n), n.path?.map(point) ?? null]);
  return { count: events.length, slides: notes.filter(n => n.path).length,
    sha256: createHash("sha256").update(JSON.stringify(events)).digest("hex") };
}
