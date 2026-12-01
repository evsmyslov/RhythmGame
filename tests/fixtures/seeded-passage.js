import { createHash } from "node:crypto";
import { sampleRate } from "./click-track.js";

// The same seed describes a mono recording and an irregularly spaced beat list.
// The production generators receive only the input normally available to each.
export function seededPassage(seed) {
  const pattern = createHash("sha256").update("pw022-v1/" + seed).digest();
  const duration = 12 + pattern[0] % 9;
  const bpm = 76 + pattern[1] % 121;
  const secondBpm = 76 + pattern[2] % 121;
  const phase = pattern[3] / 1000;
  const samples = new Float32Array(duration * sampleRate);
  const beats = [];
  for (let time = phase, i = 0; time < duration; i++) {
    beats.push(time);
    const period = 60 / (time < duration / 2 ? bpm : secondBpm);
    const accent = pattern[4 + i % 28];
    // Downbeats anchor the passage. Other beats may rest, sustain, or play off-beat.
    const downbeat = i % 4 === 0;
    if (downbeat || accent % 7 !== 0) {
      const onset = time + (!downbeat && accent % 3 === 0 ? period / 2 : 0);
      const start = Math.round(onset * sampleRate);
      const length = Math.round(period * (accent % 4 === 0 ? .9 : .2) * sampleRate);
      const frequency = 100 + accent * 3;
      for (let j = 0; j < length && start + j < samples.length; j++) {
        const envelope = (1 - j / length) ** 2;
        samples[start + j] += (downbeat ? .55 : .32) * envelope * Math.sin(2 * Math.PI * frequency * j / sampleRate);
      }
    }
    time += period;
  }
  // A sustained layer under the second section exercises the worker's slide
  // detector as well as the sparse passages above. Fade its outer edges.
  if (pattern[4] % 2 === 0) {
    const start = Math.floor(samples.length / 2);
    const frequency = 90 + pattern[5] % 50;
    for (let j = start; j < samples.length; j++) {
      const gain = Math.min(1, (j - start) / 800, (samples.length - j) / 800);
      samples[j] += .2 * gain * Math.sin(2 * Math.PI * frequency * (j - start) / sampleRate);
    }
  }
  return { duration, bpm, secondBpm, phase, beats, samples };
}
