import assert from "node:assert/strict";
import test from "node:test";
import { decodeTrack } from "../dist/audio.js";

// decodeAudioData cannot be interrupted by AbortController. Hold it until a
// retry has entered through the same API used by the game and MP3 dialog.
function fixture(t) {
  const previous = globalThis.window;
  t.after(() => {
    if (previous) globalThis.window = previous;
    else delete globalThis.window;
  });
  const started = Promise.withResolvers();
  const first = Promise.withResolvers();
  const reads = [], calls = [];
  globalThis.window = { OfflineAudioContext: class {
    decodeAudioData(bytes) {
      const tag = new Uint8Array(bytes)[0];
      calls.push(tag);
      if (calls.length === 1) {
        started.resolve();
        return first.promise;
      }
      return Promise.resolve({ duration: 10, tag });
    }
  } };
  function request(tag, controller = new AbortController()) {
    const file = { type: "audio/wav", size: 1, async arrayBuffer() {
      reads.push(tag);
      return Uint8Array.of(tag).buffer;
    } };
    return decodeTrack({ file }, controller.signal, () => {});
  }
  return { request, started: started.promise, first, reads, calls };
}

test("PW-051 cancelling a waiting import releases it before the active native decode completes", async t => {
  const { request, started, first, reads, calls } = fixture(t);
  const playing = new AbortController(), queued = new AbortController();
  const a = request(1, playing);
  await started;
  playing.abort();
  const b = request(2, queued);
  const c = request(3);
  queued.abort();
  await assert.rejects(b, { name: "AbortError" });
  assert.deepEqual(reads, [1]);
  first.resolve({ duration: 10 });
  await assert.rejects(a, { name: "AbortError" });
  assert.equal((await c).buffer.tag, 3);
  assert.deepEqual(reads, [1, 3]);
  assert.deepEqual(calls, [1, 3]);
});

test("PW-051 decoder failure hands off in order and a rejected read cannot block future tracks", async t => {
  const { request, started, first, reads, calls } = fixture(t);
  const a = request(1);
  await started;
  const tooBig = decodeTrack({ file: { type: "audio/wav", size: 70 * 1024 * 1024 } },
    new AbortController().signal, () => {});
  const rejected = assert.rejects(tooBig, /60/);
  const b = request(2), c = request(3);
  assert.deepEqual(reads, [1]);
  first.reject(new RangeError("Test memory"));
  await assert.rejects(a, RangeError);
  await rejected;
  assert.equal((await b).buffer.tag, 2);
  assert.equal((await c).buffer.tag, 3);
  assert.deepEqual(calls, [1, 2, 3]);
});

test("PW-051 rejected media headers cancel the unread stream before the next import", async t => {
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  const url = new URL("https://audio.example/song");
  for (const [status, type, length, reason] of [
    [200, "audio/mpeg", 80 * 1024 * 1024, /60/],
    [404, "audio/mpeg", 1024, /недоступно/],
    [200, "application/json", 1024, /веб-страницу/]
  ]) {
    let cancelled = false;
    response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      status, headers: { "Content-Type": type, "Content-Length": String(length) }
    });
    await assert.rejects(decodeTrack({ url }, new AbortController().signal, () => {}), reason);
    assert.equal(cancelled, true, String(status) + " " + type);
  }
});
