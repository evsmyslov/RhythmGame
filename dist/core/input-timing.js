// One bounded, opt-in trace per attempt. The rows contain clocks and lanes only.
/** @typedef {{kind:string, lane:number, eventMs:number, handlerMs:number, sampledMs:number,
 * frameMs:number|null, frameMediaSec:number|null, chartSec:number|null, offsetSec:number,
 * recentMissSec:number|null}} InputSample */
const capacity = 64;

export class InputTimingLog {
  /** @type {InputSample[]} */
  entries = [];
  next = 0;

  /** @param {InputSample} sample */
  record(sample) {
    this.entries[this.next] = sample;
    this.next = (this.next + 1) % capacity;
  }

  report() {
    const samples = this.entries.slice(this.next).concat(this.entries.slice(0, this.next));
    const lines = ["kind,lane,eventMs,handlerMs,dispatchMs,sampledMs,frameMs,frameMediaSec,chartSec,offsetSec,recentMissSec"];
    /** @type {number[]} */
    const delays = [];
    for (const s of samples) {
      const delay = s.eventMs > 0 && s.eventMs <= s.handlerMs ? s.handlerMs - s.eventMs : null;
      if (delay !== null) delays.push(delay);
      lines.push([s.kind, s.lane, s.eventMs, s.handlerMs, delay, s.sampledMs, s.frameMs,
        s.frameMediaSec, s.chartSec, s.offsetSec, s.recentMissSec].join(","));
    }
    delays.sort((a, b) => a - b);
    return { csv: lines.join("\n"), count: delays.length,
      p50: delays[Math.ceil(delays.length * .5) - 1], p95: delays[Math.ceil(delays.length * .95) - 1] };
  }
}
