// Intervals between successive animation callbacks, in milliseconds.
export class FrameIntervals {
  count = 0;
  total = 0;
  longest = 0;
  above12_5ms = 0;
  above33ms = 0;
  /** @type {Map<number, number>} Counts by interval rounded to tenths of a millisecond. */
  frequencies = new Map();

  /** @param {number} ms */
  add(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.count++;
    this.total += ms;
    this.longest = Math.max(this.longest, ms);
    if (ms > 12.5) this.above12_5ms++;
    if (ms > 33) this.above33ms++;
    const tenth = Math.round(ms * 10);
    this.frequencies.set(tenth, (this.frequencies.get(tenth) ?? 0) + 1);
  }

  report() {
    if (!this.count) return null;
    // Sort once when the player opens the report, outside the render loop.
    const buckets = [...this.frequencies].sort(([a], [b]) => a - b);
    const rank95 = Math.ceil(this.count * .95);
    const rank99 = Math.ceil(this.count * .99);
    let seen = 0, p95 = 0, p99 = 0;
    for (const [tenth, count] of buckets) {
      const after = seen + count;
      if (seen < rank95 && rank95 <= after) p95 = tenth / 10;
      if (rank99 <= after) { p99 = tenth / 10; break; }
      seen = after;
    }
    return {
      count: this.count, mean: this.total / this.count, p95, p99, max: this.longest,
      above12_5ms: this.above12_5ms, above33ms: this.above33ms
    };
  }
}
