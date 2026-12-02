// Scope: one idle chart worker's V8 heap and backing stores after a GC on desktop.
import { chromium } from "@playwright/test";

async function workerHeap(cdp, targetId) {
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: false });
  let nextId = 0;
  async function send(method) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      function receive(event) {
        if (event.sessionId !== sessionId) return;
        const reply = JSON.parse(event.message);
        if (reply.id !== id) return;
        cdp.off("Target.receivedMessageFromTarget", receive);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      }
      cdp.on("Target.receivedMessageFromTarget", receive);
      cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method }) })
        .catch(error => { cdp.off("Target.receivedMessageFromTarget", receive); reject(error); });
    });
  }
  try {
    await send("HeapProfiler.collectGarbage");
    return await send("Runtime.getHeapUsage");
  } finally {
    await cdp.send("Target.detachFromTarget", { sessionId });
  }
}

const base = new URL(process.argv[2] || "http://127.0.0.1:4173/");
const url = new URL("pw-memory-benchmark", base).href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: "<title>Worker memory</title>" }));
  await page.goto(url);
  const recording = await page.evaluate(async () => {
    const { chartTrack } = await import("./audio.js");
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: 32000 * 600, sampleRate: 32000 });
    for (let channel = 0; channel < 2; channel++) {
      const pcm = buffer.getChannelData(channel);
      for (let start = 16000; start < pcm.length; start += 16000) {
        for (let i = 0; i < 1600; i++) {
          pcm[start + i] = .6 * Math.exp(-i / 240) * Math.sin(2 * Math.PI * (320 + 80 * channel) * i / 32000);
        }
      }
    }
    window.measurementBuffer = buffer;
    const chart = await chartTrack({ buffer }, 3, new AbortController().signal, () => {});
    return { heads: chart.notes.length, decodedPcmBytes: buffer.length * 8, monoPcmBytes: buffer.length * 2 };
  });
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = await cdp.send("Target.getTargets");
  const worker = targetInfos.find(target => target.type === "worker" && new URL(target.url).pathname.endsWith("/chart-worker.js"));
  if (!worker) throw new Error("Expected one idle chart worker on the served revision");
  const heapBytes = await workerHeap(cdp, worker.targetId);
  const closed = page.workers()[0].waitForEvent("close", { timeout: 10000 });
  await page.evaluate(() => { dispatchEvent(new Event("pagehide")); window.measurementBuffer = null; });
  await closed;
  console.log(JSON.stringify({ chromium: browser.version(), ...recording, heapBytes, workersAfterHide: page.workers().length }, null, 2));
} finally {
  await browser.close();
}
