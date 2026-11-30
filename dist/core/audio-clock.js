/**
 * Estimate the audible position in AudioContext seconds at a monotonic wall-clock
 * reading in milliseconds. Both playback and calibration use this conversion.
 * @param {{currentTime: number, outputLatency?: number, baseLatency?: number,
 *   getOutputTimestamp?: () => {contextTime?: number, performanceTime?: number}}} context
 * @param {number} nowMs
 */
export function estimateAudibleTime(context, nowMs) {
  const stamp = context.getOutputTimestamp?.();
  const current = context.currentTime;
  if (stamp?.contextTime !== undefined && stamp.contextTime > 0 && stamp.performanceTime !== undefined) {
    const projected = stamp.contextTime + (nowMs - stamp.performanceTime) / 1000;
    if (Math.abs(current - projected) < .3) return Math.min(projected, current);
  }
  const latency = context.outputLatency || context.baseLatency || 0;
  return current - Math.max(0, Math.min(.24, latency));
}
