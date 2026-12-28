import assert from "node:assert/strict";
import { annotatedRecordings } from "./rhythm-inspection.js";

// Decode packaged tracks or a local directory of public mixes through the lab.
export async function* recordings(directory, { mp3, pinned }) {
  if (!mp3) return yield* annotatedRecordings(directory);
  const { chromium } = await import("playwright");
  const { startLab } = await import("../../scripts/phrase-lab/server.js");
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const files = (await readdir(directory)).filter(f => f.endsWith(".mp3")).sort();
  assert.ok(files.length, "No MP3 files");
  if (pinned) {
    const { createHash } = await import("node:crypto");
    const manifest = new URL("../fixtures/incompetech-phrases.csv", import.meta.url);
    const rows = (await readFile(manifest, "utf8")).trim().split(/\r?\n/).slice(1);
    const hashes = new Map(rows.map(row => row.split(",")));
    assert.deepEqual(files, [...hashes.keys()].sort());
    for (const file of files) {
      const bytes = await readFile(join(directory, file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), hashes.get(file), file);
    }
  }
  const browser = await chromium.launch();
  try {
    const server = await startLab();
    try {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:" + server.address().port);
      for (const id of files) {
        await page.setInputFiles("#recording", join(directory, id));
        const data = await page.evaluate(async () => {
          const { decodeTrack } = await import("/audio.js");
          const file = document.getElementById("recording").files[0];
          const { buffer } = await decodeTrack({ file }, new AbortController().signal, () => {});
          const { inspectPCM } = await import("/tests/fixtures/inspect-signal.js");
          const pcm = inspectPCM(buffer);
          return new Uint8Array(pcm.buffer).toBase64();
        });
        const bytes = Buffer.from(data, "base64");
        yield { id, samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4) };
      }
    } finally {
      server.close();
    }
  } finally {
    await browser.close();
  }
}
