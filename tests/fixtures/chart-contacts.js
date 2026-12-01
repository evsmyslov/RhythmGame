import { laneAt } from "../../dist/game-field.js";

// Within a common time interval the difference of the lane coordinates is linear
// between consecutive checkpoints of either path. No frame-rate sampling is needed.
function contactsOnInterval(a, b, start, end) {
  const times = new Set([start, end]);
  for (const point of [...a, ...b]) {
    if (point.time > start && point.time < end) times.add(point.time);
  }
  const stamps = [...times].sort((x, y) => x - y);
  const gaps = stamps.map(t => {
    const gap = laneAt(a, t) - laneAt(b, t);
    return Math.abs(gap) < 1e-9 ? 0 : gap;
  });
  const result = [];
  for (let i = 0; i < stamps.length; i++) {
    if (gaps[i] === 0) {
      const first = i;
      while (i + 1 < stamps.length && gaps[i + 1] === 0) i++;
      const time = stamps[first];
      if (first < i) {
        result.push({ kind: "coincident", time, end: stamps[i] });
      } else {
        const changesSide = first > 0 && i + 1 < stamps.length && gaps[first - 1] * gaps[i + 1] < 0;
        result.push({ kind: changesSide ? "cross" : "touch", time });
      }
    } else if (i + 1 < stamps.length && gaps[i] * gaps[i + 1] < 0) {
      const fraction = gaps[i] / (gaps[i] - gaps[i + 1]);
      result.push({ kind: "cross", time: stamps[i] + fraction * (stamps[i + 1] - stamps[i]) });
    }
  }
  return result;
}

// The generator and authored catalog emit notes in chronological order.
// Recovery here measures only a tail and the next head in that same lane.
export function inspectChart(notes) {
  let paths = 0, simultaneousPaths = 0, minRecovery = null;
  const contacts = [];
  for (const [i, note] of notes.entries()) {
    const tail = note.path?.at(-1) ?? note;
    if (note.path) {
      paths++;
      for (let j = i + 1; j < notes.length; j++) {
        const next = notes[j];
        if (next.time < tail.time || next.lane !== tail.lane) continue;
        const seconds = next.time - tail.time;
        if (minRecovery === null || seconds < minRecovery.seconds) minRecovery = { seconds, first: i, second: j };
        break;
      }
    }
    for (let j = i + 1; j < notes.length && notes[j].time <= tail.time; j++) {
      const next = notes[j];
      if (!note.path && !next.path) continue;
      const end = Math.min(tail.time, next.path?.at(-1)?.time ?? next.time);
      if (note.path && next.path && next.time < end) simultaneousPaths++;
      for (const hit of contactsOnInterval(note.path ?? [note], next.path ?? [next], next.time, end)) {
        contacts.push({ first: i, second: j, ...hit });
      }
    }
  }
  return { heads: notes.length, paths, simultaneousPaths, minRecovery, contacts };
}
