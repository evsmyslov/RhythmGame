// Provider positions and elapsed wall time are seconds. Apply the same discontinuity
// tolerances to a frame and to input arriving between frames.
/**
 * @param {{state: string, time?: number, rate?: number}} sample
 * @param {number} previousTime
 * @param {number} elapsed
 */
export function streamAction(sample, previousTime, elapsed) {
  if (sample.state === "ended") return "finish";
  if (sample.state === "buffering" || sample.state === "stalled") return "wait";
  const time = sample.time;
  if (sample.state !== "playing" || typeof time !== "number" || !Number.isFinite(time)) return "pause";
  const advance = time - previousTime;
  if (advance < -.6 || advance > elapsed * (sample.rate || 1) + 1.2) return "pause";
  return "play";
}

/** A fresh timeline starts at a confirmed transport position after each start/resume. */
export class StreamClock {
  /** @param {number} time @param {number} nowMs */
  constructor(time, nowMs) {
    this.time = time;
    this.sampledAt = nowMs;
  }

  /** @param {{state: string, time?: number, rate?: number}} sample @param {number} nowMs */
  read(sample, nowMs) {
    const action = streamAction(sample, this.time, (nowMs - this.sampledAt) / 1000);
    this.sampledAt = nowMs;
    // Judge backward seeks against the furthest accepted position, including input between frames.
    if (action === "play" && sample.time !== undefined) this.time = Math.max(this.time, sample.time);
    if (action === "wait") return { action, time: this.time, reason: sample.state };
    return { action, time: this.time };
  }
}
