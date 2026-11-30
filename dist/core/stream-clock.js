// Provider positions and elapsed wall time are seconds. Apply the same discontinuity
// tolerances to a frame and to input arriving between frames.
/**
 * @param {{state: string, time?: number, rate?: number}} sample
 * @param {number} previousTime
 * @param {number} elapsed
 */
export function streamAction(sample, previousTime, elapsed) {
  if (sample.state === "ended") return "finish";
  if (sample.state === "buffering") return "wait";
  const time = sample.time;
  if (sample.state !== "playing" || typeof time !== "number" || !Number.isFinite(time)) return "pause";
  const advance = time - previousTime;
  if (advance < -.6 || advance > elapsed * (sample.rate || 1) + 1.2) return "pause";
  return "play";
}
