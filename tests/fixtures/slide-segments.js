// Single linear segments, expressed in the same (chart seconds, lane) space as notes.
function slide(start, fromLane, end, toLane) {
  const head = { time: start, lane: fromLane };
  return { ...head, path: [head, { time: end, lane: toLane }] };
}

// Endpoints occupy four different lanes; the centerlines meet at (2 s, lane 1.5).
export const crossing = [slide(1, 0, 3, 3), slide(1.5, 2, 2.5, 1)];

// Same overlap in time, but the second path stays to the right of the first.
export const separated = [slide(1, 0, 3, 1), slide(1.5, 2, 2.5, 3)];
