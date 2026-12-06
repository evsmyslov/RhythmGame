// A short unranked chart over the opening bars of the already decoded Glass Ferry.
export function gesturePractice(original) {
  const beat = 60 / original.bpm;
  const point = (n, lane) => ({ time: n * beat, lane });
  const hold = [point(9, 2), point(11, 2)];
  const slide = [point(14, 1), point(16, 2)];
  return {
    buffer: original.buffer, bpm: original.bpm, difficulty: original.difficulty, paletteId: original.paletteId,
    duration: 22 * beat, practiceSource: original,
    notes: [point(4, 0), point(6, 1), { ...hold[0], path: hold }, { ...slide[0], path: slide }, point(20, 0), point(20, 3)],
    practiceCues: [
      { until: 7 * beat, ru: "Нажми, когда нота дойдёт до кольца", en: "Tap when the note reaches the ring" },
      { until: 12 * beat, ru: "Удерживай третью дорожку до конца ленты", en: "Hold lane three until the ribbon ends" },
      { until: 17 * beat, ru: "Веди палец по ленте со второй дорожки на третью", en: "Follow the ribbon from lane two to lane three" },
      { until: Infinity, ru: "Нажми обе крайние дорожки вместе", en: "Tap the two outer lanes together" }
    ]
  };
}
