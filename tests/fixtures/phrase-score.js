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
      const pitch = notes[variation ? (slot + 1) % notes.length : slot];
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
