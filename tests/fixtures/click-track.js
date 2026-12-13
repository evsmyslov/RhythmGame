// A mono pulse every half second, with a downbeat accent every four pulses.
export const sampleRate = 16000;

export function clickTrack(seconds = 24) {
  const samples = new Float32Array(seconds * sampleRate);
  for (let beat = 0, start = sampleRate / 2; start < samples.length; beat++, start += sampleRate / 2) {
    const gain = beat % 4 === 0 ? .95 : .55;
    for (let i = 0; i < Math.min(800, samples.length - start); i++) {
      samples[start + i] = gain * Math.exp(-i / 120) * Math.sin(2 * Math.PI * 320 * i / sampleRate);
    }
  }
  return samples;
}

export function waveFile(seconds) {
  return encodeWave(clickTrack(seconds));
}

export function encodeWave(samples) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => wav.writeInt16LE(Math.round(value * 32767), 44 + i * 2));
  return wav;
}
