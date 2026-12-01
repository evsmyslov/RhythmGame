// Both comparisons use one PCM edge and the same wall time. The observer's
// stamp is collected after the game returns. The paired stamp was used by the game.
export function measureClockSample(marker, sample, metadata) {
  const { clock } = sample;
  const at = (sample.start + sample.end) / 2;
  const mid = (clock.start + clock.end) / 2;
  const project = (stamp, wall) => stamp.contextTime + (wall - stamp.performanceTime) / 1000;
  const renderSec = marker.renderFrame / metadata.sampleRate;
  const residual = stamp => (sample.chart - marker.second + renderSec - project(stamp, at)) * 1000 + metadata.offsetMs;

  const used = project(clock.usedStamp, mid);
  const validThroughout = clock.usedStamp.contextTime > 0 && [clock.start, clock.end].every(wall =>
    Math.abs(clock.usedCurrent - project(clock.usedStamp, wall)) < .3);
  return {
    edgeMs: sample.stamp.performanceTime + 1000 * (renderSec - sample.stamp.contextTime),
    residualMs: residual(sample.stamp), pairedMs: residual(clock.usedStamp),
    readWidthMs: clock.end - clock.start,
    capMs: validThroughout ? Math.min(0, clock.usedCurrent - used) * 1000 : null,
    pairDeltaMs: (used - project(sample.stamp, mid)) * 1000
  };
}
