// Check the requests actually registered at install time, including their query strings.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { catalog } from "../dist/catalog.js";

const scope = "https://pulsewake.invalid/game/";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();

async function installedManifest(source) {
  let install, revision, requests, completion;
  runInNewContext(source, {
    self: { registration: { scope }, addEventListener(type, listener) { if (type === "install") install = listener; } },
    URL, Request: class extends Request {
      constructor(path, options) { super(new URL(path, scope), options); }
    },
    caches: { async open(name) {
      revision = name;
      return { async addAll(items) { requests = Array.from(items, item => new URL(item.url || item, scope).href); } };
    } }
  });
  install({ waitUntil(promise) { completion = promise; } });
  await completion;
  assert.ok(revision && requests?.length, "Service worker did not precache any resources");
  assert.equal(new Set(requests).size, requests.length, "Duplicate precache URL");
  return { revision, urls: new Set(requests) };
}

function diskPath(href) {
  assert.ok(href.startsWith(scope), `Unexpected URL outside the app: ${href}`);
  const path = decodeURIComponent(new URL(href).pathname.slice(new URL(scope).pathname.length));
  return "dist/" + (path || "index.html");
}
const manifest = await installedManifest(readFileSync("dist/sw.js", "utf8"));
function requireUrl(path, parent) {
  const target = new URL(path, parent);
  if (target.origin !== new URL(scope).origin || path.startsWith("#")) return;
  target.hash = "";
  assert.ok(manifest.urls.has(target.href), `Missing precache URL ${target.href} required by ${parent}`);
}

for (const href of manifest.urls) {
  const file = diskPath(href);
  assert.ok(statSync(file).isFile(), `Expected a file at ${file}`);
  if (!/\.(html|css|js|webmanifest)$/.test(file) || file.endsWith(".min.js")) continue;
  const source = readFileSync(file, "utf8");
  let references = [];
  if (file.endsWith(".js")) {
    references = ts.preProcessFile(source).importedFiles.map(ref => ref.fileName);
    for (const match of source.matchAll(/\b(?:new URL|importScripts)\(\s*["']([^"']+)["']/g)) references.push(match[1]);
  } else if (file.endsWith(".css")) {
    references = Array.from(source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g), match => match[1]);
  } else if (file.endsWith(".html")) {
    references = Array.from(source.matchAll(/\b(?:src|href)="([^"]+)"/g), match => match[1]);
  } else {
    references = JSON.parse(source).icons.map(icon => icon.src);
  }
  for (const reference of references) requireUrl(reference, href);
}
requireUrl("./", scope);
requireUrl("./index.html", scope);
for (const map of catalog) {
  requireUrl(map.url, scope);
  requireUrl(`./assets/covers/${map.id}.webp`, scope);
}

let base = process.env.PW_PWA_BASE || "HEAD";
if (/^0+$/.test(base)) base = "HEAD^";
const previous = await installedManifest(git("show", base + ":dist/sw.js"));
const paths = new Set([...manifest.urls, ...previous.urls].map(diskPath));
const changed = git("diff", "--name-only", base, "--", "dist").split("\n");
const untracked = git("ls-files", "--others", "--exclude-standard", "--", "dist").split("\n");
const affected = [...changed, ...untracked].filter(path => paths.has(path));
const listChanged = [...manifest.urls].some(url => !previous.urls.has(url)) || manifest.urls.size !== previous.urls.size;
if (affected.length || listChanged) {
  assert.notEqual(manifest.revision, previous.revision,
    `Precache changed since ${base} but the revision is still ${manifest.revision}. ${affected.join(", ")}`);
}
console.log(`PWA ${manifest.revision}: ${manifest.urls.size} install requests checked against ${base}.`);
