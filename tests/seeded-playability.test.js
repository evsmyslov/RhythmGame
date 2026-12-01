import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { tempoChart } from "../dist/stream-level.js";
import { inspectChart } from "./fixtures/chart-contacts.js";
import { chartHandler } from "./fixtures/chart-harness.js";
import { checkChart } from "./fixtures/chart-invariants.js";
import { sampleRate } from "./fixtures/click-track.js";
import { measureFingerDemand } from "./fixtures/finger-demand.js";
import { seededPassage } from "./fixtures/seeded-passage.js";

// Tail-to-head recovery in the same lane, as specified by the Core.1 placer.
const recoverySeconds = [.50, .45, .40, .36, .33];

test("PW-022 seeded PCM and variable-tempo charts satisfy note, path and two-contact invariants", async () => {
  const generate = await chartHandler();
  const seedCount = 1000;
  const requested = process.env.PW_CHART_SEED;
  const first = requested === undefined ? 1 : Number(requested);
  assert.ok(Number.isInteger(first) && first >= 1 && first <= seedCount, "PW_CHART_SEED must be 1..1000");
  const last = requested === undefined ? seedCount : first;
  const totals = { pcm: { heads: 0, paths: 0 }, stream: { heads: 0, paths: 0 } };
  for (let seed = first; seed <= last; seed++) {
    const { duration, bpm, secondBpm, phase, beats, samples } = seededPassage(seed);
    const difficulty = 1 + (seed - 1) % 5;
    for (const source of ["pcm", "stream"]) {
      const input = { seed, source, difficulty, duration, bpm, secondBpm, phase };
      let notes;
      try {
        const reference = { provider: "Аудио", url: "https://example.org/seed/" + seed };
        notes = source === "pcm" ? generate(samples, sampleRate, difficulty).notes
          : tempoChart(reference, difficulty, duration, bpm, phase, beats).notes;
        assert.ok(notes.length > 0);
        checkChart(notes, duration);
        const geometry = inspectChart(notes);
        assert.deepEqual(geometry.contacts, []);
        assert.equal(geometry.simultaneousPaths, 0);
        if (geometry.minRecovery) {
          assert.ok(geometry.minRecovery.seconds + 1e-6 >= recoverySeconds[difficulty - 1],
            "Insufficient tail-to-head recovery: " + JSON.stringify(geometry.minRecovery));
        }
        const fingers = measureFingerDemand(notes, input);
        assert.equal(fingers.firstOverload, null);
        assert.equal(fingers.firstBoundaryOverload, null);
        totals[source].heads += notes.length;
        totals[source].paths += geometry.paths;
      } catch (cause) {
        const file = `test-results/pw022-${source}-${seed}.json`;
        await mkdir("test-results", { recursive: true });
        await writeFile(file, JSON.stringify({ ...input, beats, notes, error: cause.message }, null, 2));
        throw new Error(`${source} ${difficulty}★ seed ${seed}. Reproduce with PW_CHART_SEED=${seed} node --test tests/seeded-playability.test.js. Chart: ${file}`, { cause });
      }
    }
  }
  if (requested === undefined) {
    for (const total of Object.values(totals)) assert.ok(total.paths > 0);
  }
  console.log("PW-022 seeds", first, "to", last, totals);
});
