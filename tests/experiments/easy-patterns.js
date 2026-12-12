// Compare interpretations of the same heads after the released generator has placed them.
export function easyPatternVariants(notes, bodyRms, sectionRms) {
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
  if (sectionRms) {
    if (sectionRms.length !== paths.length || sectionRms.some(value => !Number.isFinite(value) || value < 0)) {
      throw new Error("Expected one section RMS measurement per long gesture");
    }
    const limit = Math.max(1, Math.floor(notes.length / 10));
    variants.local = paths.length <= limit ? notes : convert(selectLocal(paths, bodyRms, sectionRms, limit));
  }
  return variants;
}

// Allocate slots by gesture kind, then compare sustain relative to the surrounding
// four seconds in consecutive groups. A louder part of a song cannot win by gain alone.
function selectLocal(paths, bodyRms, sectionRms, limit) {
  const slides = [], holds = [];
  for (const [i, { note, index }] of paths.entries()) {
    const group = note.path.some(point => point.lane !== note.lane) ? slides : holds;
    group.push({ index, weight: sectionRms[i] > 0 ? bodyRms[i] / sectionRms[i] : 0 });
  }
  let slideSlots = Math.round(limit * slides.length / paths.length);
  if (holds.length && slides.length && limit >= 2) {
    slideSlots = Math.max(1, Math.min(limit - 1, slideSlots));
  }
  const kept = new Set();
  for (const [group, count] of [[slides, slideSlots], [holds, limit - slideSlots]]) {
    for (let slot = 0; slot < count; slot++) {
      const start = Math.floor(slot * group.length / count);
      const end = Math.floor((slot + 1) * group.length / count);
      let best = group[start];
      for (let i = start + 1; i < end; i++) {
        if (group[i].weight > best.weight) best = group[i];
      }
      kept.add(best.index);
    }
  }
  return kept;
}
