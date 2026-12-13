import assert from "node:assert/strict";
import test from "node:test";
import { forIntent, providerResult } from "../dist/core/import-result.js";
import { resolveProvider } from "../dist/provider-import.js";

const reference = { provider: "Spotify", url: "https://open.spotify.com/track/ABCDEFGHIJKLMNOPQRSTUV" };
const mediaUrl = "https://audio.example/track.mp3";

test("only an explicit downloadable or preview reply with media can provide audio", () => {
  const result = status => providerResult({ reference, status, mediaUrl, artist: "A", title: "B" });
  assert.deepEqual(result("downloadable"), { kind: "FullAudio", provider: "Spotify", title: "A — B", mediaUrl });
  assert.equal(result("preview").kind, "Preview");
  assert.equal(result("other").kind, "Error");
  assert.equal(providerResult({ reference, status: "preview" }).reason, "invalid");
  assert.equal(result("embed-only").kind, "EmbedOnly");
  assert.equal(forIntent(result("embed-only"), "save").reason, "export");
  assert.equal(forIntent(result("preview"), "save").kind, "Preview");
});

test("a transport error is distinct from a blocked track, even when a player is available", () => {
  const error = providerResult({ reference, status: "embed-only", reason: "network" });
  assert.equal(error.kind, "Error");
  assert.equal(error.fallback.reference, reference);
  assert.equal(forIntent(error, "save").fallback, undefined);
  const blocked = providerResult({ reference, status: "blocked", reason: "restricted", mediaUrl });
  assert.equal(blocked.kind, "Unsupported");
  assert.equal(blocked.fallback, undefined);
  const archive = { provider: "Internet Archive", url: "https://archive.org/details/test" };
  const choices = [{ title: "Recording", url: mediaUrl }];
  const choose = reference => providerResult({ reference, status: "blocked", reason: "choose-track", choices });
  assert.equal(choose(archive).kind, "Collection");
  assert.equal(choose(reference).kind, "Unsupported");
});

test("private SoundCloud links stay local and provider media must be a credential-free HTTPS URL", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    status: "preview", mediaUrl: "https://name:password@audio.example/track.mp3"
  }));
  const signal = new AbortController().signal;
  const link = { provider: "SoundCloud", url: "https://soundcloud.com/example/track?secret_token=private" };
  assert.equal((await resolveProvider(link, signal)).kind, "EmbedOnly");
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await resolveProvider(reference, signal)).reason, "invalid");
});

test("lookup timeout allows retry while explicit cancellation propagates AbortError", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const controller = new AbortController();
  const lookup = resolveProvider(reference, controller.signal);
  const archive = resolveProvider({ provider: "Internet Archive", id: "test", url: "https://archive.org/details/test" },
    controller.signal);
  t.mock.timers.tick(15000);
  const [stream, file] = await Promise.all([lookup, archive]);
  assert.equal(stream.reason, "timeout");
  assert.equal(stream.fallback.reference, reference);
  assert.equal(file.kind, "Error");
  assert.equal(file.reason, "timeout");
  assert.equal(file.fallback, undefined);
  assert.equal(controller.signal.aborted, false);
  const retry = resolveProvider(reference, controller.signal);
  controller.abort();
  await assert.rejects(retry, { name: "AbortError" });
});
