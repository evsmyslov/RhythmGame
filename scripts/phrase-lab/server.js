import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("../../", import.meta.url);
const files = new Set(["scripts/phrase-lab/lab.js", "scripts/phrase-lab/lab.css",
  "tests/experiments/phrase-memory.js", "tests/experiments/sparse-phrases.js", "tests/fixtures/phrase-score.js",
  "tests/fixtures/inspect-signal.js", "tests/fixtures/click-track.js",
  "tests/fixtures/chart-contacts.js", "tests/fixtures/finger-demand.js"]);
const types = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };

async function page() {
  const html = await readFile(new URL("dist/index.html", root), "utf8");
  const panel = await readFile(new URL("./panel.html", import.meta.url), "utf8");
  const header = html.indexOf('<header class="site-header">');
  const game = html.indexOf('<main class="game" id="game"');
  const template = html.slice(0, header) + panel + html.slice(game);
  const clean = template.replace(/<script type="module" src="app\.js\?v=\d+"><\/script>/, "")
    .replace(/<link rel="manifest"[^>]*>/, "");
  if (header < 0 || game < header || /<script\b/i.test(clean)) throw Error("Review changed game shell");
  return clean.replace('data-menu="title"', 'data-menu="lab"')
    .replace(/<title>.*?<\/title>/, "<title>Pulsewake · Память фраз</title>")
    .replace("</head>", '<link rel="stylesheet" href="/scripts/phrase-lab/lab.css"><script type="module" src="/scripts/phrase-lab/lab.js"></script></head>');
}

// No upload route, service worker or regular app bootstrap on the lab origin.
export async function startLab(port = 0) {
  const html = await page();
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
    const path = req.url.split("?")[0].slice(1);
    if (req.method !== "GET" || req.headers.host !== "127.0.0.1:" + server.address().port) {
      res.writeHead(403).end();
      return;
    }
    if (path === "" || path === "index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
      return;
    }
    const asset = path.replace(/^dist\//, "");
    const type = asset === "assets/tracks/copper-wire.mp3" ? "audio/mpeg" : types[extname(asset)];
    const client = /^(?:(?:assets|core|vendor)\/)?[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.[a-z0-9.]+$/.test(asset)
      && !["app.js", "sw.js"].includes(asset.toLowerCase());
    try {
      if (type && (files.has(path) || client)) {
        const bytes = await readFile(new URL(files.has(path) ? path : "dist/" + asset, root));
        res.writeHead(200, { "Content-Type": type }).end(bytes);
        return;
      }
    } catch { /* Unknown resource */ }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = await startLab(4186);
  console.log("Pulsewake · http://127.0.0.1:" + server.address().port + "/  ·  Ctrl+C");
}
