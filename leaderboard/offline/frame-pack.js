// Experimental local representation for already replayed synthetic attempts.
// Inputs keep their absolute time and order. A number stands for a frame only.
import { gzipSync, gunzipSync } from "node:zlib";
import { maxEvents, maxLogBytes, replayAttempt } from "./replay.js";

const codec = "frame-delta-v1";
export const maxPackedBytes = 2 * maxLogBytes;

export function packAttempt(json) {
  replayAttempt(json);
  const log = JSON.parse(json);
  let previous = 0;
  log.events = log.events.map(event => {
    if (event[0] !== "frame") return event;
    const time = event[1];
    const step = time - previous;
    // Subtracting and adding two doubles need not round-trip. In that case
    // keep this absolute frame as an anchor, even for sub-millisecond errors.
    const exact = previous + step === time;
    previous = time;
    return exact ? step : event;
  });
  log.codec = codec;
  // Jitter can make intervals less compressible than absolute timestamps.
  const packed = gzipSync(JSON.stringify(log));
  const original = gzipSync(json);
  return packed.length < original.length ? packed : original;
}

export function unpackAttempt(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxPackedBytes) throw Error("Packed size");
  const source = gunzipSync(bytes, { maxOutputLength: maxPackedBytes }).toString("utf8");
  const log = JSON.parse(source);
  if (log && !Object.hasOwn(log, "codec")) return { json: source, result: replayAttempt(source) };
  if (log?.codec !== codec || !Array.isArray(log.events) || log.events.length > maxEvents) throw Error("Frame format");
  delete log.codec;
  let previous = 0;
  log.events = log.events.map(event => {
    if (typeof event === "number") {
      if (!Number.isFinite(event) || event < 0) throw Error("Frame step");
      previous += event;
      return ["frame", previous];
    }
    if (!Array.isArray(event) || !Number.isFinite(event[1])) throw Error("Frame event");
    if (event[0] === "frame") previous = event[1];
    return event;
  });
  const json = JSON.stringify(log);
  return { json, result: replayAttempt(json) };
}
