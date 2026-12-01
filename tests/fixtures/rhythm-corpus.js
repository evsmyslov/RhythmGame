import { sampleRate } from "./click-track.js";

// Four groups of four sixteenths in each 4/4 bar. Uppercase K is a scored accent.
const pulse = "K... x... x... x...";
const silent = ".... .... .... ....";
const syncopated = "K..t ..x. .t.. ..x.";
const section = (bpm, bars) => ({ bpm, bars });
const fourBars = bar => Array(4).fill(bar);

export const rhythmScores = [
  { id: "straight-76", sections: [section(76, fourBars(pulse))] },
  { id: "straight-196", sections: [section(196, fourBars(pulse))] },
  { id: "syncopated-120", sections: [section(120, fourBars(syncopated))] },
  { id: "rests-102", sections: [section(102, [pulse, silent, syncopated, silent, pulse])] },
  { id: "tempo-96-160", sections: [section(96, fourBars(pulse)), section(160, fourBars(pulse))] },
  { id: "half-time-160", sections: [section(160, fourBars("K... .... x... ...."))] },
  { id: "double-time-80", sections: [section(80, fourBars("K.x. x.x. K.x. x.x."))] },
  { id: "silence", sections: [section(120, fourBars(silent))] }
];

const voices = {
  K: { gain: .85, frequency: 110 },
  x: { gain: .50, frequency: 320 },
  t: { gain: .32, frequency: 1800 }
};

// Notation is the reference. Frame indices refer to the first sample of each attack.
export function renderRhythmScore(score) {
  const onsets = [];
  const beats = [];
  const sections = [];
  let origin = .375;
  for (const { bpm, bars } of score.sections) {
    const beatSeconds = 60 / bpm;
    const frame = beat => Math.round((origin + beat * beatSeconds) * sampleRate);
    sections.push({ start: frame(0), end: frame(4 * bars.length), bpm });
    for (const [index, bar] of bars.entries()) {
      const steps = bar.replaceAll(" ", "");
      if (!/^[Kxt.]{16}$/.test(steps)) throw new Error("Invalid 4/4 bar in " + score.id);
      for (let beat = 0; beat < 4; beat++) beats.push(frame(index * 4 + beat));
      for (let i = 0; i < steps.length; i++) {
        if (steps[i] !== ".") onsets.push({ frame: frame(index * 4 + i / 4), voice: steps[i] });
      }
    }
    origin += bars.length * 4 * beatSeconds;
  }

  const samples = new Float32Array(Math.ceil((origin + .25) * sampleRate));
  for (const { frame, voice } of onsets) {
    const { gain, frequency } = voices[voice];
    for (let i = 0; i < sampleRate * .05; i++) {
      samples[frame + i] += gain * Math.exp(-i / 125) * Math.cos(2 * Math.PI * frequency * i / sampleRate);
    }
  }
  return { samples, beats, onsets, sections };
}
