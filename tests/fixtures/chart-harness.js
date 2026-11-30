import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Invoke the same message handler as the Web Worker, without measuring thread startup/IPC.
export async function chartHandler() {
  let handler;
  let result;
  globalThis.self = {
    addEventListener(type, fn) { if (type === "message") handler = fn; },
    postMessage(chart) { result = chart; }
  };
  await import(pathToFileURL(resolve(process.env.PULSEWAKE_DIST || "dist", "chart-worker.js")));
  return (samples, sampleRate, difficulty) => {
    result = undefined;
    handler({ data: { samples, sampleRate, difficulty } });
    if (result?.error) throw new Error(result.error);
    return result;
  };
}
