import { spaceGestures } from "../../dist/chart-spacing.js";

// 32 ms of 16 kHz PCM. Contiguous DFT bins avoid gaps between upper pitches.
// Centre the Hann window 24 ms after the attack, then normalise for gain.
function spectrum(samples, rate, time) {
  const n = Math.round(.032 * rate);
  const start = Math.round((time + .008) * rate);
  const window = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    window[i] = (samples[start + i] || 0) * (.5 - .5 * Math.cos(2 * Math.PI * i / n));
  }
  const bands = new Float32Array(64);
  for (let k = 0; k < bands.length; k++) {
    const factor = 2 * Math.cos(2 * Math.PI * (k + 1) / n);
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      const next = window[i] + factor * a - b;
      b = a;
      a = next;
    }
    bands[k] = Math.sqrt(Math.max(0, a * a + b * b - factor * a * b));
  }
  const norm = Math.hypot(...bands);
  if (norm < 1e-5) return null;
  for (let i = 0; i < bands.length; i++) bands[i] /= norm;
  return bands;
}

function similarity(a, b) {
  if (!a || !b) return 0;
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += a[k] * b[k];
  return Math.min(1, sum);
}

// A dominant bass ostinato can conceal a changed upper part in the full-band score.
// Ignore very weak upper bins rather than amplifying them into a false veto.
function upperConflict(a, b) {
  let aa = 0, bb = 0, ab = 0;
  for (let k = 12; k < a.length; k++) { // 406.25 Hz and up
    aa += a[k] ** 2;
    bb += b[k] ** 2;
    ab += a[k] * b[k];
  }
  return Math.max(aa, bb) >= .08 ** 2 && ab < .75 * Math.sqrt(aa * bb);
}

// A selected bass head can be followed by an unselected melody attack.
// Only compare such peaks in pairs, and only after the four heads matched.
function laterAttack(samples, rate, attack, peaks, index, nextHead) {
  const time = peaks[index] / rate;
  const delay = time - attack;
  // A second candidate in the first half of this interval makes the pairing ambiguous.
  const end = attack + Math.min(.9, nextHead - attack) / 2;
  if (!Number.isFinite(time) || delay < .040 || time >= end || peaks[index + 1] < end * rate) return null;
  let bands;
  return { time, delay, read() {
    if (bands === undefined) bands = spectrum(samples, rate, time);
    return bands;
  } };
}

const width = 4;
const tolerance = .045;
// Look past the initial transient without relying on an extra detected onset.
// Cache at most five 32 ms windows per event. Stop before the next chart head.
function upperTail(samples, rate, attack, nextHead) {
  let result;
  return () => {
    if (result !== undefined) return result;
    const sum = new Float32Array(64);
    let count = 0;
    for (let i = 0; i < 5; i++) {
      const time = attack + .160 + i * .032;
      if (time + .064 >= nextHead) break;
      const frame = spectrum(samples, rate, time);
      if (!frame) continue;
      for (let k = 0; k < sum.length; k++) sum[k] += frame[k];
      count++;
    }
    const norm = Math.hypot(...sum);
    result = count < 2 ? null : sum.map(v => v / norm);
    return result;
  };
}

function changedLine(events, i, j) {
  let conflicts = 0;
  for (let k = 0; k < width; k++) {
    const a = events[i + k].upper(), b = events[j + k].upper();
    if (a && b && upperConflict(a, b) && ++conflicts === 2) return true;
  }
  return false;
}

function match(events, i, j, { rhythmOnly, wideUpper, onWidePair }) {
  let worst = 1, contrast = false;
  for (let k = 0; k < width; k++) {
    const a = events[i + k], b = events[j + k];
    if (k && (a.time - events[i + k - 1].time > .9 || b.time - events[j + k - 1].time > .9)) return 0;
    if (Math.abs((a.time - events[i].time) - (b.time - events[j].time)) > tolerance) return 0;
    if (!rhythmOnly) {
      worst = Math.min(worst, similarity(a.bands, b.bands));
      if (worst < .9 || upperConflict(a.bands, b.bands)) return 0;
      if (similarity(a.bands, events[i].bands) < .78) contrast = true;
    }
  }
  if (rhythmOnly) return worst;
  if (!contrast) return 0;
  for (let k = 0; k < width; k++) {
    const a = events[i + k].later, b = events[j + k].later;
    if (!a || !b) continue;
    if (Math.abs(a.delay - b.delay) > tolerance) {
      // Benchmark control only. Compare isolated peaks even at different delays.
      if (wideUpper === "raw") {
        const x = a.read(), y = b.read();
        if (!x || !y) continue;
        const conflict = upperConflict(x, y);
        onWidePair?.(a.time, b.time, conflict);
        if (conflict) return 0;
      }
      continue;
    }
    const x = a.read(), y = b.read();
    if (x && y && (similarity(x, y) < .9 || upperConflict(x, y))) return 0;
  }
  if (wideUpper === "tail" && changedLine(events, i, j)) return 0;
  return worst;
}

// Reject the entire proposed figure if the production spacer would have to
// drop a head, move a lane or reflect a path. Never edit taps under slides.
function fits(notes, level) {
  const spaced = spaceGestures(notes, level);
  return spaced.length === notes.length && spaced.every((note, i) =>
    note.lane === notes[i].lane && (!note.path || note.path.every((p, k) => p.lane === notes[i].path[k].lane)));
}

export function rememberPhrases(base, samples, rate, level, options = {}) {
  const { rhythmOnly = false, peaks = [], follow = true, wideUpper } = options;
  const events = [];
  let tail = -Infinity, cursor = 0;
  for (let i = 0; i < base.length;) {
    const first = i, time = base[i].time;
    do {
      tail = Math.max(tail, base[i].path?.at(-1).time ?? -Infinity);
      i++;
    } while (base[i]?.time === time);
    // alignBeat can move a head by 34 ms. Only move the analysis window back
    // when the inspector found exactly one possible onset in that interval.
    const limit = (time + .035) * rate;
    while (cursor < peaks.length && peaks[cursor] < (time - .035) * rate) cursor++;
    const isolated = peaks[cursor] <= limit && !(peaks[cursor + 1] <= limit);
    const attack = isolated ? peaks[cursor] / rate : time;
    const end = base[i]?.time ?? samples.length / rate;
    events.push({ time, first, tap: i === first + 1 && time > tail,
      later: follow && isolated && !rhythmOnly
        ? laterAttack(samples, rate, attack, peaks, cursor + 1, end) : null,
      upper: wideUpper === "tail" && !rhythmOnly ? upperTail(samples, rate, attack, end) : null,
      bands: rhythmOnly ? null : spectrum(samples, rate, attack) });
  }

  const phrases = [];
  let notes = base, changed = 0;
  for (let j = width; j + width <= events.length; j++) {
    let best = 0, source;
    for (let i = 0; i <= j - width; i++) {
      const score = match(events, i, j, options);
      if (score > best + 1e-6) { best = score; source = i; }
    }
    if (!best) continue;
    const proposed = notes.slice();
    let eligible = 0, count = 0;
    for (let k = 0; k < width; k++) {
      const from = events[source + k], to = events[j + k];
      if (!from.tap || !to.tap) continue;
      eligible++;
      const lane = notes[from.first].lane;
      if (lane !== notes[to.first].lane) {
        proposed[to.first] = { ...notes[to.first], lane };
        count++;
      }
    }
    const safe = eligible >= 2 && count > 0 && fits(proposed, level);
    phrases.push({ source: events[source].time, start: events[j].time, end: events[j + width - 1].time,
      similarity: best, changed: safe ? count : 0, blocked: count > 0 && !safe });
    if (safe) {
      notes = proposed;
      changed += count;
    }
    j += width - 1;
  }
  return { notes, changed, phrases };
}
