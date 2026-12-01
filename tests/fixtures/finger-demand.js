// Nominal chart time in seconds. A tap needs one contact at its head, and a
// slide keeps one contact until its tail. Report exact tail/head ties separately.
export function fingerDemandReport() {
  return { charts: 0, peak: 0, peakIncludingTails: 0, twoContactGroups: 0,
    firstOverload: null, firstBoundaryOverload: null,
    shortestByDistance: [null, null, null], forcedMoves: 0, shortestForced: null };
}

function recordTransition(report, chart, slide, heads, demand) {
  const end = slide.path.at(-1);
  const gap = heads[0].time - end.time;
  const lanes = heads.map(head => head.lane);
  const witness = distance => ({ ...chart, headSec: slide.time, tailSec: end.time,
    nextSec: heads[0].time, fromLane: end.lane, toLanes: lanes, distance, gap });
  let nearest = Infinity;
  for (const lane of lanes) {
    const distance = Math.abs(lane - end.lane);
    nearest = Math.min(nearest, distance);
    if (!distance) continue;
    const previous = report.shortestByDistance[distance - 1];
    if (!previous || gap < previous.gap) report.shortestByDistance[distance - 1] = witness(distance);
  }
  // With two fingers busy at the new group, the finger that just finished
  // this slide must serve a new head (assuming no handoff during the slide).
  if (demand === 2 && nearest > 0) {
    report.forcedMoves++;
    if (!report.shortestForced || gap < report.shortestForced.gap) report.shortestForced = witness(nearest);
  }
}

export function measureFingerDemand(notes, chart, report = fingerDemandReport()) {
  report.charts++;
  let held = [];
  for (let i = 0; i < notes.length;) {
    const time = notes[i].time;
    let j = i + 1;
    while (j < notes.length && notes[j].time === time) j++;
    const heads = notes.slice(i, j);
    const released = held.filter(slide => slide.path.at(-1).time <= time);
    held = held.filter(slide => slide.path.at(-1).time > time);
    const demand = held.length + heads.length;
    const tiedTails = released.filter(slide => slide.path.at(-1).time === time);
    const inclusive = demand + tiedTails.length;
    report.peak = Math.max(report.peak, demand);
    report.peakIncludingTails = Math.max(report.peakIncludingTails, inclusive);
    if (demand === 2) report.twoContactGroups++;
    if (demand > 2 || inclusive > 2) {
      const witness = { ...chart, time, heads: heads.map(n => n.lane),
        heldFrom: held.map(n => n.time), tiedFrom: tiedTails.map(n => n.time), demand, inclusive };
      if (demand > 2) report.firstOverload ??= witness;
      else report.firstBoundaryOverload ??= witness;
    }
    for (const slide of released) recordTransition(report, chart, slide, heads, demand);
    for (const head of heads) if (head.path) held.push(head);
    i = j;
  }
  return report;
}
