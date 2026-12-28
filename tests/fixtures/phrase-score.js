// Original short plucked phrases. The second figure keeps the rhythm but changes pitch order.
export function phraseScore({ rate = 16000, beat = .5, notes = [147, 220, 330, 196],
  order = [0, 1, 0], gain = 1, positions = [0, 1, 2, 3] } = {}) {
  const span = beat * 5;
  const starts = order.map((_, i) => .55 + i * span);
  const samples = new Float32Array(Math.ceil((span * order.length + .5) * rate));
  const attacks = [];
  for (const [index, variation] of order.entries()) {
    const phrase = [];
    for (const [slot, position] of positions.entries()) {
      const time = starts[index] + beat * position;
      const from = Math.round(time * rate);
      phrase.push(time);
      const pitch = notes[(slot + Number(Boolean(variation))) % notes.length];
      const volume = (.54 - slot * .035) * (index === order.length - 1 ? gain : 1);
      for (let i = 0; i < rate * .28; i++) {
        const t = i / rate;
        const phase = 2 * Math.PI * pitch * t;
        samples[from + i] += volume * Math.min(1, t * 500) * Math.exp(-17 * t) *
          (Math.sin(phase) + .46 * Math.sin(phase * 2) + .18 * Math.sin(phase * 3));
      }
    }
    attacks.push(phrase);
  }
  return { samples, attacks, rate };
}

export function layeredScore(volume, { backing = [110, 246, 110, 246], line = [440, 554, 659, 392],
  order = [0, 1], beat = .5, delay = 0, rate = 16000 } = {}) {
  const mix = phraseScore({ notes: backing, order: order.map(() => 0), beat, rate });
  const lead = phraseScore({ notes: line, order, beat, rate });
  const offset = Math.round(delay * rate);
  mix.samples = mix.samples.map((v, i) => .70 * v + volume * (i < offset ? 0 : lead.samples[i - offset]));
  return mix;
}

// A two-tone figure over each bass hit. The middle phrase rotates the line.
// The last phrase restores it, still 122 ms earlier and quieter than the first.
export function shiftedLine(rate = 16000, alternating = false) {
  const mix = phraseScore({ rate, order: [0, 0, 0], beat: .52, notes: [98, 123, 147, 165] });
  const line = [659, 880, 523, 740];
  for (const [phrase, times] of mix.attacks.entries()) {
    const gain = .13 * (phrase ? .72 : 1);
    for (const [slot, time] of times.entries()) {
      const start = Math.round(rate * (time + (phrase ? .079 : .201)));
      for (let j = 0; j < rate * .27; j++) {
        const t = j / rate;
        const turn = alternating ? .16 : .12;
        const changes = !alternating || slot % 2 === 1;
        const index = (slot + Number(phrase === 1) + Number(changes && t >= turn)) % line.length;
        const fade = Math.min(1, t * 200, Math.abs(t - turn) * 200, (.27 - t) * 200);
        mix.samples[start + j] += gain * fade * Math.sin(2 * Math.PI * line[index] * t);
      }
    }
  }
  return mix;
}

// The same sustained tone masks a swap of the two final pitches.
export function swappedEnding(rate = 16000) {
  const mix = phraseScore({ rate, beat: .52, notes: [98, 123, 147, 165], order: [0, 0, 0] });
  const line = [659, 880, 523, 740];
  for (const [phrase, times] of mix.attacks.entries()) {
    for (const [slot, time] of times.entries()) {
      const start = Math.round(rate * (time + .085));
      const pitch = line[phrase === 1 && slot >= 2 ? 5 - slot : slot];
      for (let j = 0; j < rate * .31; j++) {
        const t = j / rate;
        const fade = Math.min(1, t * 200, (.31 - t) * 100);
        const phase = 2 * Math.PI * t;
        mix.samples[start + j] += .12 * fade * (Math.sin(phase * 466) + .48 * Math.sin(phase * pitch));
      }
    }
  }
  return mix;
}

// A shared overtone makes the rotated line look similar to the first one.
// The third phrase restores the original order under the same backing.
export function hiddenLine(rate = 16000) {
  const beat = .24, delay = .06;
  const mix = layeredScore(.06, { rate, delay, beat, order: [0, 1, 0],
    backing: [98, 123, 147, 165], line: [440, 554, 659, 740] });
  const tone = phraseScore({ rate, beat, notes: [980], order: [0, 0, 0] });
  const lag = Math.round(delay * rate);
  for (let i = lag; i < mix.samples.length; i++) mix.samples[i] += .12 * tone.samples[i - lag];
  return mix;
}
