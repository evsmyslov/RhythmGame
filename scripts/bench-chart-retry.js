// Use an isolated Chromium context and the chartTrack entry point of the served revision.
import { chromium } from "@playwright/test";

const base = new URL(process.argv[2] || "http://127.0.0.1:4173/");
const pageUrl = new URL("pw-chart-benchmark", base).href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.route(pageUrl, route => route.fulfill({ contentType: "text/html", body: "<title>Chart benchmark</title>" }));
  await page.goto(pageUrl);
  const series = await page.evaluate(async () => {
    const { chartTrack } = await import("./audio.js");
    const results = [];
    let pcmBytes;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(message, ...extra) {
        pcmBytes = message.samples?.byteLength || 0;
        super.postMessage(message, ...extra);
      }
    };
    for (const seconds of [120, 600]) {
      for (let trial = 0; trial < 5; trial++) {
        const buffer = new AudioBuffer({ length: 32000 * seconds, sampleRate: 32000, numberOfChannels: 1 });
        const pcm = buffer.getChannelData(0);
        for (let beat = 0, frame = 16000; frame < pcm.length; beat++, frame += 16000) {
          const gain = beat % 4 === 0 ? .95 : .55;
          for (let j = 0; j < 1600; j++) pcm[frame + j] = gain * Math.exp(-j / 240) * Math.sin(2 * Math.PI * 320 * j / 32000);
        }
        for (const difficulty of [1, 3, 5, 2, 4]) {
          pcmBytes = null;
          const start = performance.now();
          const chart = await chartTrack({ buffer }, difficulty, new AbortController().signal, () => {});
          const ms = performance.now() - start;
          const comparable = [chart.notes, chart.bpm, chart.beatPhase, chart.accents, chart.climaxes, chart.brightness];
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(comparable)));
          const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
          results.push({ seconds, trial, difficulty, ms, pcmBytes, hash });
        }
      }
    }
    return results;
  });
  console.log(JSON.stringify({ chromium: browser.version(), series }, null, 2));
} finally {
  await browser.close();
}
