import assert from "node:assert/strict";
import test from "node:test";
import worker from "../leaderboard/worker/index.js";

const trackId = "ABCDEFGHIJKLMNOPQRSTUV";
const spotify = "https://open.spotify.com/track/" + trackId;
const soundCloud = "https://soundcloud.com/band/example";
const preview = "https://p.scdn.co/mp3-preview/fixture";
const feed = "https://feeds.soundcloud.com/users/soundcloud:users:7/sounds.rss";
const enclosure = "https://feeds.soundcloud.com/stream/123-example.mp3";
const audio = "https://cf-media.sndcdn.com/fixture.mp3";
const request = (url, options) => new Request("https://test.invalid/v1/media?url=" + encodeURIComponent(url), options);
const resolve = (url, options) => worker.fetch(request(url, options), {});
const html = body => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
const redirect = location => new Response(null, { status: 302, headers: { Location: location } });
const player = data => html('<script id="__NEXT_DATA__">' + JSON.stringify({
  props: { pageProps: { state: { data: { entity: { uri: "spotify:track:" + trackId, ...data } } } } }
}) + "</script>");
const sound = data => html("<script>window.__sc_hydration = " + JSON.stringify([{
  hydratable: "sound", data: { sharing: "public", id: 123, user_id: 7, permalink_url: soundCloud, ...data }
}]) + ";</script>");
const rss = (id, href) => new Response('<item><guid>tag:soundcloud,2010:tracks/' + id +
  '</guid><enclosure url="' + href + '"/></item>', { headers: { "Content-Type": "application/rss+xml" } });

function fixture(t, replies) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: String(url), options });
    const reply = replies.shift();
    if (typeof reply === "function") return reply(options);
    if (reply) return reply;
    throw new Error("Unexpected provider request");
  });
  return calls;
}

test("media accepts public HTTPS providers only and leaves private links in the player", async t => {
  const calls = fixture(t, []);
  for (const input of ["file:///song", "http://soundcloud.com/a/b", "https://127.0.0.1/song",
    "https://[::1]/song", "https://localhost/song", "https://open.spotify.com:8080/track/x",
    "https://user@open.spotify.com/track/x", "https://unlisted.invalid/track", spotify + "?x=" + "a".repeat(1500)]) {
    assert.equal((await resolve(input)).status, 400);
  }
  assert.equal((await resolve(spotify, { method: "POST" })).status, 405);
  for (const url of [soundCloud + "?secret_token=private", soundCloud + "/s-private"]) {
    assert.deepEqual(await (await resolve(url)).json(), { status: "embed-only", reason: "private" });
  }
  assert.equal(calls.length, 0);
});

test("Spotify strips tracking, resolves short links and returns only the matching provider preview", async t => {
  const calls = fixture(t, [
    Response.json({ html: '<iframe src="https://open.spotify.com/embed/track/' + trackId + '"></iframe>' }),
    player({ title: "Night", artists: [{ name: "Band" }], audioPreview: { url: preview } }),
    player({ uri: "spotify:track:another", audioPreview: { url: preview } }),
    player({ audioPreview: { url: "https://unlisted.invalid/mp3-preview/demo" } })
  ]);
  const response = await resolve("https://spotify.link/example?tracking=omitted#fragment", { headers: { Authorization: "fixture" } });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { status: "preview", id: trackId, canonicalUrl: spotify, title: "Night", artist: "Band", mediaUrl: preview });
  assert.equal(new URL(calls[0].url).searchParams.get("url"), "https://spotify.link/example");
  for (let i = 0; i < 2; i++) assert.equal((await (await resolve(spotify)).json()).status, "embed-only");
  assert.equal(calls.length, 4);
  for (const { options } of calls) {
    assert.equal(options.redirect, "manual");
    assert.equal(new Headers(options.headers).has("authorization"), false);
  }
});

test("SoundCloud matches a public RSS item and cancels the range probe before returning a CDN URL", async t => {
  let cancelled = false;
  const probe = new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 302, headers: { Location: audio } });
  const calls = fixture(t, [sound({}), rss(123, enclosure), probe, sound({}), rss(124, enclosure),
    sound({}), rss(123, enclosure), redirect("https://unlisted.invalid/song"), sound({ policy: "BLOCK" })]);
  const result = await (await resolve(soundCloud + "?tracking=omitted")).json();
  assert.equal(result.status, "downloadable");
  assert.equal(result.mediaUrl, audio);
  assert.equal(cancelled, true);
  assert.deepEqual(calls.map(c => c.url), [soundCloud, feed, enclosure]);
  assert.equal(calls.at(-1).options.headers.Range, "bytes=0-0");
  for (const expected of ["embed-only", "embed-only", "blocked"]) {
    const result = await (await resolve(soundCloud)).json();
    assert.equal(result.status, expected);
    assert.equal(result.mediaUrl, undefined);
  }
  assert.equal(calls.length, 9);
});

test("a private redirect or unknown sharing state cannot trigger a feed lookup", async t => {
  const calls = fixture(t, [redirect(soundCloud + "/s-private"), sound({ sharing: undefined }), sound({ sharing: "private", title: "Private title" })]);
  for (const url of ["https://on.soundcloud.com/short", soundCloud, soundCloud]) {
    const result = await (await resolve(url)).json();
    assert.deepEqual(result, { status: "embed-only", reason: "private" });
  }
  assert.deepEqual(calls.map(c => c.url), ["https://on.soundcloud.com/short", soundCloud, soundCloud]);
});

test("each redirect is rechecked and the chain stops after four hops", async t => {
  const calls = fixture(t, [redirect("https://unlisted.invalid/track"), ...Array.from({ length: 5 }, () => redirect(spotify))]);
  for (const size of [1, 6]) {
    assert.deepEqual(await (await resolve(spotify)).json(), { status: "blocked", reason: "unavailable" });
    assert.equal(calls.length, size);
    assert.ok(calls.every(c => new URL(c.url).hostname === "open.spotify.com"));
  }
});

test("metadata enforces type and both declared and streamed limits, including RSS", async t => {
  const MiB = 1024 * 1024;
  let cancelled = 0;
  function body(size, type, declared = null) {
    const headers = new Headers({ "Content-Type": type });
    if (declared) headers.set("Content-Length", declared);
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(size)); },
      cancel() { cancelled++; }
    }), { headers });
  }
  const calls = fixture(t, [body(0, "text/html", 2 * MiB + 1), body(2 * MiB + 1, "text/html"),
    new Response(await player({ audioPreview: { url: preview } }).text(), { headers: { "Content-Type": "audio/mpeg" } }),
    sound({}), body(6 * MiB + 1, "text/xml")]);
  for (let i = 0; i < 3; i++) assert.equal((await (await resolve(spotify)).json()).status, "blocked");
  assert.equal((await (await resolve(soundCloud)).json()).status, "embed-only");
  assert.equal(calls.length, 5);
  assert.equal(cancelled, 3);
});

test("timeouts, client cancellation and temporary provider errors do not leak raw error messages", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waiting = ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const calls = fixture(t, [waiting, waiting, () => { throw new Error("private provider detail"); }, new Response(null, { status: 404 })]);
  const pending = resolve(spotify);
  t.mock.timers.tick(12000);
  assert.deepEqual(await (await pending).json(), { status: "embed-only", reason: "network" });
  const controller = new AbortController();
  const second = resolve(spotify, { signal: controller.signal });
  controller.abort();
  assert.equal(calls.at(-1).options.signal.aborted, true);
  await second;
  assert.deepEqual(await (await resolve(spotify)).json(), { status: "embed-only", reason: "network" });
  assert.deepEqual(await (await resolve(spotify)).json(), { status: "blocked", reason: "unavailable" });
});

test("a busy media isolate backs off before fetch and recovers without persisting identifiers", async t => {
  // Separate module state so the limits are independent of earlier examples.
  const { resolveMediaRequest } = await import("../leaderboard/worker/media.js?fresh");
  t.mock.timers.enable({ apis: ["Date"], now: 120000 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    await gate;
    return html("");
  });
  const lookup = () => resolveMediaRequest(request(spotify));
  const pending = Array.from({ length: 8 }, lookup);
  const busy = await lookup();
  assert.equal(busy.status, 429);
  assert.equal(busy.headers.get("Retry-After"), "1");
  assert.equal(calls, 8);
  release();
  await Promise.all(pending);
  for (let i = 8; i < 120; i++) assert.equal((await lookup()).status, 200);
  const limited = await lookup();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(calls, 120);
  t.mock.timers.tick(60000);
  assert.equal((await lookup()).status, 200);
});
