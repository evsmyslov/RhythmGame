const currentCache = "ritm-v60";
const files = [
  "./", "./index.html", "./styles.css?v=53", "./pulsewake.css?v=60", "./assets/covers/neon-pulse.webp", "./app.js?v=60", "./audio.js?v=60", "./sound.js?v=52", "./game.js?v=60", "./core/run-state.js?v=2", "./core/stream-clock.js?v=3", "./core/input-timing.js?v=1", "./core/frame-intervals.js?v=1", "./core/audio-clock.js?v=1",
  "./practice.js?v=52", "./played-tracks.js?v=60", "./library-export.js?v=60", "./chart-spacing.js?v=46", "./settings.js?v=52", "./provider-import.js?v=53", "./core/import-result.js?v=1", "./source-choice.js?v=1", "./mp3-export.js?v=59", "./mp3-worker.js?v=55", "./vendor/lamejs/lame.min.js",
  "./beat-start.js?v=46", "./assets/video-timing.json", "./assets/barlow-condensed-extrabold-italic.ttf",
  "./i18n.js?v=51", "./library.js?v=60", "./catalog.js?v=22",
  ...["glass-ferry", "copper-wire", "night-market", "red-shift", "ion-storm"].flatMap(id => ["./assets/tracks/" + id + ".mp3", "./assets/covers/" + id + ".webp"]),
  "./stream-player.js?v=54", "./stream-level.js?v=60", "./track-links.js?v=22", "./palette.js?v=22", "./records.js?v=22", "./timing.js?v=51", "./game-field.js?v=50", "./lane-sprites.js?v=43", "./stage-effects.js?v=45", "./chart-worker.js?v=56", "./pcm-analysis.js?v=1", "./manifest.webmanifest?v=48",
  "./assets/aurora-stage.webp", "./assets/night-tide.svg", "./assets/spectral-bloom-alpha.webp", "./assets/bloom-low.webp", "./assets/neon-pulse.mp3", "./assets/night-circuit.mp3",
  "./assets/unbounded-latin.woff2", "./assets/unbounded-cyrillic.woff2",
  "./assets/manrope-latin.woff2", "./assets/manrope-cyrillic.woff2",
  "./assets/icon-192.png?v=48", "./assets/icon-512.png?v=48", "./assets/icon-maskable.png?v=48"
];
const local = new Set(files.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(currentCache).then(cache =>
    cache.addAll(files.map(path => new Request(path, { cache: "reload" })))
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("ritm-") && key !== currentCache).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

// Check only the current install's request keys, never player files or records.
self.addEventListener("message", event => {
  const reply = event.ports[0];
  if (event.data !== "pulsewake-offline" || !reply) return;
  event.waitUntil((async () => {
    try {
      if (!await caches.has(currentCache)) return reply.postMessage(false);
      const cache = await caches.open(currentCache);
      const keys = new Set((await cache.keys()).map(request => request.url));
      reply.postMessage([...local].every(url => keys.has(url)));
    } catch { reply.postMessage(false); }
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  // Reloading during a run keeps #play in the navigation URL, including offline.
  if (event.request.mode === "navigate" && local.has(event.request.url.split("#", 1)[0])) {
    event.respondWith(fetch(event.request).catch(() => caches.match("./index.html")));
  } else if (local.has(event.request.url)) {
    event.respondWith(cachedAsset(event.request));
  }
});

async function cachedAsset(request) {
  const cached = await caches.match(request);
  if (!cached) return fetch(request);
  if (!new URL(request.url).pathname.endsWith(".mp3") || !request.headers.has("Range")) return cached;

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range"));
  if (!range || (!range[1] && !range[2])) return fetch(request);
  const blob = await cached.blob();
  const size = blob.size;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const last = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (!Number.isSafeInteger(start) || last < start || start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  }
  return new Response(blob.slice(start, last + 1), {
    status: 206,
    headers: {
      "Content-Type": cached.headers.get("Content-Type") || "audio/mpeg",
      "Content-Range": "bytes " + start + "-" + last + "/" + size,
      "Content-Length": String(last - start + 1),
      "Accept-Ranges": "bytes"
    }
  });
}
