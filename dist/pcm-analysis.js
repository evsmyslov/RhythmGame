// The worker reads these features for every difficulty. Times are seconds.
export function analyzeRecording(samples, sampleRate) {
  const step = Math.round(sampleRate / 100);
  const frameTime = step / sampleRate;
  const duration = samples.length / sampleRate;
  const frames = Math.floor(samples.length / step);
  const flux = new Float32Array(frames);
  const energy = new Float32Array(frames);
  const bodyEnergy = new Float32Array(frames);
  const bassRise = new Float32Array(frames);
  const lowAlpha = 1 - Math.exp(-2 * Math.PI * 145 / sampleRate);
  const midAlpha = 1 - Math.exp(-2 * Math.PI * 1350 / sampleRate);
  let low = 0;
  let mid = 0;
  let previousLow = 0;
  let previousMid = 0;
  let previousHigh = 0;
  let peakEnergy = 0;
  let peakBody = 0;
  let background = 0;
  let bassTotal = 0;
  let trebleTotal = 0;

  for (let frame = 0, i = 0; frame < frames; frame++) {
    let bass = 0;
    let body = 0;
    let treble = 0;
    for (const end = i + step; i < end; i++) {
      const sample = samples[i];
      low += lowAlpha * (sample - low);
      mid += midAlpha * (sample - mid);
      bass += low * low;
      body += (mid - low) ** 2;
      treble += (sample - mid) ** 2;
    }
    bassTotal += bass;
    trebleTotal += treble;
    energy[frame] = Math.sqrt((bass + body + treble) / step);
    peakEnergy = Math.max(peakEnergy, energy[frame]);

    bodyEnergy[frame] = Math.sqrt(body / step);
    peakBody = Math.max(peakBody, bodyEnergy[frame]);
    const lo = Math.log1p(110 * Math.sqrt(bass / step));
    const mi = Math.log1p(125 * Math.sqrt(body / step));
    const hi = Math.log1p(145 * Math.sqrt(treble / step));
    bassRise[frame] = 1.35 * Math.max(0, lo - previousLow);
    const change = bassRise[frame]
      + .9 * Math.max(0, mi - previousMid)
      + .7 * Math.max(0, hi - previousHigh);
    background += (change - background) * .033;
    flux[frame] = Math.max(0, change - background * .8);
    previousLow = lo;
    previousMid = mi;
    previousHigh = hi;
  }

  if (peakEnergy < .00015) return null;

  const peaks = [];
  let maxStrength = 0;
  const start = Math.max(3, Math.ceil(.22 / frameTime));
  const stop = Math.min(frames - 3, Math.floor((duration - .14) / frameTime));
  for (let i = start; i < stop; i++) {
    const strength = flux[i];
    if (energy[i] < peakEnergy * .012 || strength < .0005) continue;
    if (strength <= flux[i - 1] || strength <= flux[i - 2] || strength < flux[i + 1] || strength < flux[i + 2]) continue;
    const curvature = flux[i - 1] + flux[i + 1] - 2 * strength;
    const shift = curvature ? .5 * (flux[i - 1] - flux[i + 1]) / curvature : 0;
    const time = (i + .45 + shift) * frameTime;
    const bass = Math.max(bassRise[i - 1], bassRise[i], bassRise[i + 1]);
    const priority = strength + bass * .38;
    peaks.push({ time, strength, priority, bass });
    maxStrength = Math.max(maxStrength, strength);
  }

  return { duration, frameTime, energy, bodyEnergy, peakEnergy, peakBody, peaks, maxStrength, bassTotal, trebleTotal };
}

function relativeMeanEnergy({ energy, frameTime, peakEnergy }, start, end) {
  const firstFrame = Math.floor(start / frameTime);
  const lastFrame = Math.min(energy.length, Math.ceil(end / frameTime));
  let sum = 0;
  for (let i = firstFrame; i < lastFrame; i++) sum += energy[i];
  return sum / (Math.max(1, lastFrame - firstFrame) * peakEnergy);
}

// Each four-second section owns its candidate list but estimates the pulse
// with neighboring onsets. Sorting a section leaves the source peaks in time order.
export function* timingSections(analysis) {
  const { duration, peaks, frameTime } = analysis;
  const sectionLength = 4;
  let cursor = 0;
  let contextStart = 0;
  let contextEnd = 0;
  for (let section = 0; section < duration; section += sectionLength) {
    const end = Math.min(duration, section + sectionLength);
    const candidates = [];
    while (cursor < peaks.length && peaks[cursor].time < end) candidates.push(peaks[cursor++]);
    const intensity = relativeMeanEnergy(analysis, section, end);
    const skip = !candidates.length ? "no-peaks" : intensity < .015 ? "low-energy" : null;
    if (skip) {
      yield { start: section, end, candidates, intensity, grid: null, skip };
      continue;
    }
    while (contextStart < peaks.length && peaks[contextStart].time < section - 4) contextStart++;
    while (contextEnd < peaks.length && peaks[contextEnd].time < end + 4) contextEnd++;
    const grid = estimateBeatGrid(peaks.slice(contextStart, contextEnd), frameTime);
    yield { start: section, end, candidates, intensity, grid, skip: null };
  }
}

function estimateBeatGrid(onsets, step) {
  if (onsets.length < 8 || onsets.at(-1).time - onsets[0].time < 3) return null;
  const origin = onsets[0].time;
  const strongest = onsets.reduce((best, event) => Math.max(best, event.priority), 0);
  const end = Math.ceil((onsets.at(-1).time - origin) / step) + 2;
  const pulse = new Float32Array(end);
  const events = [];
  let norm = 0;
  let total = 0;
  for (const onset of onsets) {
    if (onset.priority < strongest * .14) continue;
    const offset = onset.time - origin;
    const frame = Math.round(offset / step);
    const weight = (onset.priority / strongest) ** .8 * (.62 + Math.min(.75, onset.bass / onset.strength));
    pulse[frame] = weight;
    const phaseWeight = weight ** 2;
    events.push({ frame, offset, weight, phaseWeight });
    norm += phaseWeight;
    total += phaseWeight;
  }
  if (events.length < 7) return null;

  const correlation = lag => {
    let sum = 0;
    for (const { frame, weight } of events) {
      const match = frame + lag;
      if (match >= end) break;
      const nearby = Math.max(pulse[match], (pulse[match - 1] || 0) * .78, (pulse[match + 1] || 0) * .78);
      sum += weight * nearby;
    }
    return sum / norm;
  };
  const candidates = [];
  for (let lag = Math.ceil(.31 / step); lag <= Math.floor(.86 / step); lag++) {
    const fit = correlation(lag);
    const second = Math.max(correlation(lag * 2), correlation(lag * 2 - 1), correlation(lag * 2 + 1));
    candidates.push({ lag, fit: fit * .69 + second * .31 });
  }
  candidates.sort((a, b) => b.fit - a.fit);
  const tested = [];
  let best = null;
  for (const { lag, fit } of candidates) {
    if (tested.length === 4 || fit < .16) break;
    if (tested.some(other => Math.abs(other - lag) < 3)) continue;
    tested.push(lag);
    for (let sample = -10; sample <= 10; sample++) {
      const period = (lag + sample * .125) * step;
      let sin = 0;
      let cos = 0;
      for (const { offset, phaseWeight } of events) {
        const phase = offset / period * Math.PI * 2;
        sin += Math.sin(phase) * phaseWeight;
        cos += Math.cos(phase) * phaseWeight;
      }
      const agreement = Math.hypot(sin, cos) / total;
      if (agreement < .41) continue;
      const score = agreement * .72 + fit * .28;
      if (!best || score > best.score) {
        best = { period, phase: origin + Math.atan2(sin, cos) * period / (Math.PI * 2), score };
      }
    }
  }
  return best;
}
