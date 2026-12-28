import { spectrum, similarity, upperConflict, upperTail, changedLine, fits } from "./phrase-memory.js";

const slots = [0, 1, 2, 3];

function average(samples, rate, time, end, offsets, required) {
  const sum = new Float32Array(64);
  let count = 0;
  for (const offset of offsets) {
    if (time + offset + .040 >= end) break;
    const frame = spectrum(samples, rate, time + offset);
    if (!frame) continue;
    for (let k = 0; k < frame.length; k++) sum[k] += frame[k];
    count++;
  }
  const norm = Math.hypot(...sum);
  return count >= required && norm ? sum.map(v => v / norm) : null;
}

// Work in seconds on the recording, before each level applies its spacing budget.
// Retain a single strong onset per transient, then average the first 104 ms.
function anchors(samples, rate, attacks) {
  const peaks = [];
  for (const peak of attacks) {
    const previous = peaks.at(-1);
    if (previous && peak.time - previous.time < .115) {
      if (previous.priority >= peak.priority) continue;
      peaks.pop();
    }
    peaks.push(peak);
  }
  return peaks.map(({ time }, i) => {
    const end = peaks[i + 1]?.time ?? samples.length / rate;
    const bands = average(samples, rate, time, end, [0, .032, .064], 1);
    // A quiet line can start after the drum transient but before the long
    // sustain window. Never borrow evidence from the next attack.
    let delayed;
    function body() {
      if (delayed === undefined) delayed = average(samples, rate, time, end, [.096, .128, .160], 2);
      return delayed;
    }
    return { time, bands, body, upper: upperTail(samples, rate, time, end, true) };
  });
}

// Repeated percussion can hide a different line. Look for two distinct
// upper notes that fit other positions better, in either direction.
function displaced(left, right) {
  const better = [];
  for (const k of slots) {
    if (!left[k] || !right[k]) continue;
    const direct = similarity(left[k], right[k]);
    for (const h of slots) {
      if (h === k || !right[h]) continue;
      const score = similarity(left[k], right[h]);
      if (score < .85 || score < direct + .05) continue;
      if (better.some(p => p.k !== k && p.h !== h)) return true;
      better.push({ k, h });
    }
  }
  return false;
}

function upperNotes(points, start) {
  return slots.map(k => {
    const high = points[start + k].body()?.subarray(12);
    const norm = high ? Math.hypot(...high) : 0;
    return norm >= .08 ? high.map(v => v / norm) : null;
  });
}

// Compare only the first 20 ms, before the delayed voice enters. Compensate
// for up to 10 ms of detector jitter in PCM frames, never in the chart.
function sameAttack(samples, rate, a, b) {
  const left = Math.round(a * rate), right = Math.round(b * rate);
  const length = Math.round(.020 * rate), slack = Math.round(.010 * rate);
  if (left + length > samples.length) return false;
  let xx = 0;
  for (let k = 0; k < length; k++) xx += samples[left + k] ** 2;
  if (xx < 1e-8) return false;
  function matches(start) {
    if (start < 0 || start + length > samples.length) return false;
    let yy = 0, xy = 0;
    for (let k = 0; k < length; k++) {
      const y = samples[start + k];
      yy += y * y;
      xy += samples[left + k] * y;
    }
    return yy > 1e-8 && xy >= .995 * Math.sqrt(xx * yy);
  }
  if (matches(right)) return true;
  for (let d = 1; d <= slack; d++) {
    if (matches(right - d) || matches(right + d)) return true;
  }
  return false;
}

function changedOverBacking(points, i, j, samples, rate) {
  const left = upperNotes(points, i), right = upperNotes(points, j);
  if (!displaced(left, right) && !displaced(right, left)) return false;
  let shared = 0;
  for (const k of slots) {
    if (sameAttack(samples, rate, points[i + k].time, points[j + k].time)) shared++;
    if (shared === 3) return true;
  }
  return false;
}

function compare(points, i, j, checkBody, checkBacking) {
  const shift = points[j].time - points[i].time;
  for (let k = 3; k > 0; k--) {
    const a = points[i + k], b = points[j + k];
    if (Math.abs(b.time - a.time - shift) > .055 ||
      a.time - points[i + k - 1].time > .85 || b.time - points[j + k - 1].time > .85) return 0;
  }
  let total = 0, weakest = 1, contrast = false;
  for (const k of slots) {
    const a = points[i + k], b = points[j + k];
    const score = similarity(a.bands, b.bands);
    if (score < .88 || upperConflict(a.bands, b.bands)) return 0;
    if (similarity(points[i].bands, a.bands) < .78) contrast = true;
    weakest = Math.min(weakest, score);
    total += score;
  }
  if (!contrast || total < .93 * slots.length || changedLine(points, i, j, "order")) return 0;
  if (!checkBody) return weakest;
  let conflicts = 0, doubtful = 0;
  for (const k of slots) {
    const a = points[i + k].body(), b = points[j + k].body();
    if (!a || !b) continue;
    if (upperConflict(a, b) && ++conflicts === 2) return 0;
    if (checkBacking && upperConflict(a, b, .90)) doubtful++;
  }
  if (doubtful >= 2 && checkBacking(i, j)) return 0;
  return weakest;
}

export function sparsePlan(samples, rate, attacks, { checkBody = true, checkBacking = true } = {}) {
  const points = anchors(samples, rate, attacks);
  const veto = checkBacking && ((i, j) => changedOverBacking(points, i, j, samples, rate));
  const pairs = [];
  for (let j = 4; j + 4 <= points.length; j++) {
    let best = 0, source;
    for (let i = j - 4; i >= 0 && points[j].time - points[i].time <= 90; i--) {
      const score = compare(points, i, j, checkBody, veto);
      if (score > best) { best = score; source = i; }
    }
    if (best) pairs.push({ i: source, j, score: best });
  }
  return { times: points.map(p => p.time), pairs };
}

// Keep both ends of figures already recognised on the chart intact.
function protectedPositions(notes, phrases, clean) {
  const fixed = new Set(), blockedLanes = new Map();
  const heads = notes.map((_, h) => h).filter(h => notes[h].time !== notes[h - 1]?.time);
  const index = new Map(heads.map((h, i) => [notes[h].time, i]));
  for (const { source, start, blocked } of phrases) {
    for (const k of slots) {
      const from = heads[index.get(source) + k], to = heads[index.get(start) + k];
      fixed.add(from);
      fixed.add(to);
      // If the spacer vetoed a return, another return may already agree
      // with it. Protect those lanes even in overlapping four-attack windows.
      if (!blocked || !clean[from] || !clean[to]) continue;
      if (!blockedLanes.has(from)) blockedLanes.set(from, new Set());
      blockedLanes.get(from).add(notes[to].lane);
    }
  }
  return { fixed, blockedLanes };
}

export function preserveSparse(previous, level, { times, pairs }) {
  if (!pairs.length) return previous;
  let { notes, changed } = previous;
  const clean = [];
  let tail = -Infinity, cursor = 0;
  for (const [h, note] of notes.entries()) {
    tail = Math.max(tail, note.path?.at(-1).time ?? -Infinity);
    clean[h] = note.time > tail && note.time !== notes[h - 1]?.time && note.time !== notes[h + 1]?.time;
  }
  const { fixed, blockedLanes } = protectedPositions(notes, previous.phrases, clean);
  // Beat alignment can move a head by up to 34 ms. Keep its original slot,
  // even when the two repetitions lost different attacks.
  const heads = times.map(time => {
    while (cursor < notes.length && notes[cursor].time < time - .035) cursor++;
    return notes[cursor]?.time <= time + .035 ? cursor : -1;
  });
  const phrases = [...previous.phrases];
  let busy = -1;
  for (const { i, j, score } of pairs) {
    if (j <= busy || slots.every(k => heads[i + k] >= 0 && heads[j + k] >= 0)) continue;
    const shared = slots.filter(k => clean[heads[i + k]] && clean[heads[j + k]]);
    if (shared.length < 2 || shared.some(k => fixed.has(heads[j + k]))) continue;
    if (shared.some(k => {
      const from = heads[i + k], to = notes[heads[j + k]];
      return notes[from].lane !== to.lane && blockedLanes.get(from)?.has(to.lane);
    })) continue;
    const proposed = notes.slice();
    let count = 0;
    for (const k of shared) {
      const h = heads[j + k], lane = notes[heads[i + k]].lane;
      if (lane === notes[h].lane) continue;
      proposed[h] = { ...notes[h], lane };
      count++;
    }
    if (!count || !fits(proposed, level)) continue;
    notes = proposed;
    changed += count;
    busy = j + 3;
    phrases.push({ source: times[i], start: times[j], end: times[busy],
      similarity: score, changed: count, shared: shared.length });
  }
  return { notes, changed, phrases: phrases.sort((a, b) => a.start - b.start) };
}
