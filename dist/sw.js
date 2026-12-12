const currentCache = "ritm-v45";
const files = [
  "./", "./index.html", "./styles.css?v=45", "./pulsewake.css?v=45", "./assets/covers/neon-pulse.webp", "./app.js?v=45", "./audio.js?v=29", "./sound.js?v=43", "./game.js?v=45", "./core/run-state.js?v=1", "./core/stream-clock.js?v=2", "./core/input-timing.js?v=1", "./core/frame-intervals.js?v=1", "./core/audio-clock.js?v=1",
  "./practice.js?v=38", "./played-tracks.js?v=43", "./chart-spacing.js?v=22", "./settings.js?v=22", "./provider-import.js?v=22", "./mp3-export.js?v=38", "./mp3-worker.js?v=22", "./vendor/lamejs/lame.min.js",
  "./beat-start.js?v=22", "./assets/video-timing.json", "./assets/barlow-condensed-extrabold-italic.ttf",
  "./i18n.js?v=38", "./library.js?v=45", "./catalog.js?v=22",
  ...["glass-ferry", "copper-wire", "night-market", "red-shift", "ion-storm"].flatMap(id => ["./assets/tracks/" + id + ".mp3", "./assets/covers/" + id + ".webp"]),
  "./stream-player.js?v=22", "./stream-level.js?v=38", "./track-links.js?v=22", "./palette.js?v=22", "./records.js?v=22", "./timing.js?v=38", "./game-field.js?v=45", "./lane-sprites.js?v=43", "./stage-effects.js?v=45", "./chart-worker.js?v=29", "./pcm-analysis.js?v=1", "./manifest.webmanifest?v=22",
  "./assets/aurora-stage.webp", "./assets/night-tide.svg", "./assets/spectral-bloom-alpha.webp", "./assets/bloom-low.webp", "./assets/neon-pulse.mp3", "./assets/night-circuit.mp3",
  "./assets/unbounded-latin.woff2", "./assets/unbounded-cyrillic.woff2",
  "./assets/manrope-latin.woff2", "./assets/manrope-cyrillic.woff2",
  "./assets/icon-192.png?v=22", "./assets/icon-512.png?v=22", "./assets/icon-maskable.png?v=22"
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

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  if (event.request.mode === "navigate" && local.has(event.request.url)) {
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
