// Compare interpretations of the same heads after the released generator has placed them.
export function easyPatternVariants(notes, bodyRms) {
  const paths = notes.map((note, index) => ({ note, index })).filter(({ note }) => note.path);
  function convert(kept) {
    return notes.map((note, index) => {
      if (!note.path || kept.has(index)) return note;
      return { time: note.time, lane: note.lane };
    });
  }

  const spaced = new Set();
  let nextHead = -Infinity;
  for (const { note, index } of paths) {
    if (note.time < nextHead) continue;
    spaced.add(index);
    nextHead = note.path.at(-1).time + 7.2;
  }
  const variants = { spaced: convert(spaced) };
  if (!bodyRms) return variants;
  if (bodyRms.length !== paths.length || bodyRms.some(value => !Number.isFinite(value) || value < 0)) {
    throw new Error("Expected one nonnegative RMS measurement per long gesture");
  }

  const paired = new Set();
  const pending = new Map();
  for (const [position, { note, index }] of paths.entries()) {
    const kind = note.path.some(point => point.lane !== note.lane) ? "slide" : "hold";
    const first = pending.get(kind);
    if (first === undefined) {
      pending.set(kind, position);
      continue;
    }
    paired.add(bodyRms[position] > bodyRms[first] ? index : paths[first].index);
    pending.delete(kind);
  }
  for (const position of pending.values()) paired.add(paths[position].index);
  variants.paired = convert(paired);
  return variants;
}
