// Inputs are sorted integer PCM frame indices. Earliest compatible matches maximize
// one-to-one cardinality for a fixed symmetric tolerance on an ordered timeline.
export function matchFrames(reference, detected, tolerance) {
  let hit = 0;
  let i = 0;
  let j = 0;
  while (i < reference.length && j < detected.length) {
    const delta = detected[j] - reference[i];
    if (delta < -tolerance) j++;
    else if (delta > tolerance) i++;
    else {
      hit++;
      i++;
      j++;
    }
  }
  const extra = detected.length - hit;
  const missed = reference.length - hit;
  return {
    hit, extra, missed,
    precision: detected.length ? hit / detected.length : null,
    recall: reference.length ? hit / reference.length : null,
    f1: reference.length + detected.length ? 2 * hit / (reference.length + detected.length) : null
  };
}
