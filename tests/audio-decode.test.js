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

test("PW-051 byte streams and the compatibility reader preserve the same original and song key", async t => {
  const input = Uint8Array.from({ length: 131079 }, (_, i) => (i * 29) % 251);
  const url = new URL("https://audio.example/song");
  const previous = globalThis.window;
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  globalThis.window = { OfflineAudioContext: class {
    decodeAudioData(bytes) {
      assert.equal(bytes.resizable, false);
      assert.deepEqual(new Uint8Array(bytes.transfer()), input);
      return { duration: 10 };
    }
  } };
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  let key;
  for (const [type, size] of [[undefined], ["bytes", "17"], ["bytes"]]) {
    let offset = 0, supplied = 0;
    const headers = { "Content-Type": "audio/wav" };
    // An inaccurate length must not pad or truncate the decoded audio.
    if (size) headers["Content-Length"] = size;
    const body = new ReadableStream({ type, pull(controller) {
      const request = controller.byobRequest;
      const count = Math.min(input.length - offset, 31703, request?.view.byteLength ?? Infinity);
      const part = input.subarray(offset, offset + count);
      offset += count;
      if (request) {
        supplied++;
        request.view.set(part);
        request.respond(count);
      } else controller.enqueue(part.slice());
      if (offset === input.length) controller.close();
    } });
    response = new Response(body, { headers });
    const track = await decodeTrack({ url, keepAudio: true }, new AbortController().signal, () => {});
    assert.deepEqual(new Uint8Array(await track.originalAudio.arrayBuffer()), input);
    key ??= track.songId;
    assert.equal(track.songId, key);
    if (type) assert.ok(supplied > 1, "reuse a caller-supplied view for byte streams");
  }
});

test("PW-051 a misleading length cannot bypass the streaming size limit", async t => {
  let cancelled = false;
  const body = new ReadableStream({ type: "bytes", pull(controller) {
    controller.enqueue(new Uint8Array(65536));
  }, cancel() { cancelled = true; } });
  t.mock.method(globalThis, "fetch", async () => new Response(body, {
    headers: { "Content-Type": "audio/wav", "Content-Length": "1" }
  }));
  const url = new URL("https://audio.example/too-large");
  await assert.rejects(decodeTrack({ url }, new AbortController().signal, () => {}), /60/);
  assert.equal(cancelled, true);
});
