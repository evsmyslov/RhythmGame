import { providerResult } from "./core/import-result.js?v=1";
import { parseTrackLink, streamingReference } from "./track-links.js?v=22";

// Resolve share links without substituting a different recording. "preview" is always a clip.
const endpoint = "https://pulsewake-scores.royalhero8192.chatgpt.site/v1/media";

export function providerReference(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "archive.org" && parts[0] === "details" && /^[\w.-]+$/.test(parts[1] || "")) {
    return { provider: "Internet Archive", id: parts[1], url: url.href };
  }
  if (host === "music.apple.com" && /^[a-z]{2}$/i.test(parts[0] || "")) {
    const id = parts[1] === "album" ? url.searchParams.get("i") : parts[1] === "song" ? parts.at(-1) : null;
    if (/^\d+$/.test(id || "")) return { provider: "Apple Music", id, url: url.href, country: parts[0] };
  }
  return null;
}

export async function resolveProvider(reference, signal) {
  signal.throwIfAborted();
  if (reference.provider === "YouTube") return providerResult({ reference, status: "embed-only" });
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const reply = await lookup(reference, controller.signal);
    signal.throwIfAborted();
    if (controller.signal.aborted) return providerResult({ reference, status: "error", reason: "timeout" });
    if (reply.mediaUrl) {
      try { reply.mediaUrl = parseTrackLink(reply.mediaUrl).href; }
      catch { return providerResult({ reference, status: "invalid" }); }
    }
    return providerResult(reply);
  } catch (error) {
    signal.throwIfAborted();
    const reason = controller.signal.aborted ? "timeout" : error instanceof SyntaxError ? "invalid" : "network";
    return providerResult({ reference, status: "error", reason });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}

async function lookup(reference, signal) {
  if (reference.provider === "Internet Archive") return archiveTrack(reference, signal);
  if (reference.provider === "Apple Music") return appleTrack(reference, signal);
  const publicLink = new URL(reference.url);
  if (reference.provider === "SoundCloud" && (/\/s-[\w-]+\/?$/.test(publicLink.pathname) || publicLink.searchParams.has("secret_token"))) {
    return { reference, status: "embed-only", reason: "private" };
  }
  publicLink.search = "";
  publicLink.hash = "";
  const url = new URL(endpoint);
  url.searchParams.set("url", publicLink.href);
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) return { reference, status: "error", reason: "network" };
  const data = await response.json();
  if (!["downloadable", "preview", "embed-only", "blocked"].includes(data?.status)) {
    return { reference, status: "invalid" };
  }
  const canonical = data.canonicalUrl && streamingReference(data.canonicalUrl);
  return { ...data, reference: canonical?.provider === reference.provider ? canonical : reference };
}

async function archiveTrack(reference, signal) {
  const result = { reference, title: "", artist: "", status: "blocked" };
  const response = await fetch("https://archive.org/metadata/" + encodeURIComponent(reference.id), { signal, credentials: "omit" });
  if (response.status === 404) return { ...result, reason: "unavailable" };
  if (!response.ok) return { reference, status: "error", reason: "network" };
  const { metadata, files = [], is_dark } = await response.json() || {};
  if (String(is_dark) === "true" || String(metadata?.["access-restricted-item"]) === "true") return { ...result, reason: "restricted" };
  if (!metadata || !Array.isArray(files)) return { reference, status: "invalid" };
  result.title = String(metadata.title || "");
  result.artist = [metadata.creator || ""].flat().join(", ");
  const requested = new URL(reference.url).pathname.split("/").slice(3).map(decodeURIComponent).join("/");
  const byName = new Map(files.filter(file => typeof file?.name === "string").map(file => [file.name, file]));
  const groups = new Map();
  for (const file of byName.values()) {
    if (String(file.private) === "true" || file.name.startsWith("/") || file.name.split("/").includes("..")) continue;
    const ext = /\.(mp3|m4a|ogg|opus|wav|flac)$/i.exec(file.name)?.[1]?.toLowerCase();
    if (!ext || Number(file.size) > 60 * 1024 * 1024) continue;
    if (requested && requested !== file.name) continue;
    let root = file;
    for (let i = 0; i < 4 && root.original && byName.has(root.original); i++) root = byName.get(root.original);
    const key = root.name;
    if (!groups.has(key) || ext === "mp3") groups.set(key, file);
  }
  const media = file => "https://archive.org/download/" + encodeURIComponent(reference.id) + "/" + file.name.split("/").map(encodeURIComponent).join("/");
  if (groups.size > 1) return { ...result, reason: "choose-track", choices: Array.from(groups.values(), file => ({ title: file.title || file.name, url: media(file) })) };
  if (!groups.size) return { ...result, reason: "unavailable" };
  const [file] = groups.values();
  return { ...result, status: "downloadable", title: file.title || metadata.title || file.name, mediaUrl: media(file) };
}

async function appleTrack(reference, signal) {
  const result = { reference, title: "", artist: "", status: "blocked" };
  const url = new URL("https://itunes.apple.com/lookup");
  url.search = new URLSearchParams({ id: reference.id, country: reference.country }).toString();
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) return { reference, status: "error", reason: "network" };
  const { results } = await response.json() || {};
  if (!Array.isArray(results)) return { reference, status: "invalid" };
  const track = results.find(item => String(item?.trackId) === reference.id && item.kind === "song");
  if (!track) return { ...result, reason: "unavailable" };
  const common = { ...result, title: track.trackName || "", artist: track.artistName || "" };
  if (!track.previewUrl) return { ...common, reason: "restricted" };
  return { ...common, status: "preview", mediaUrl: track.previewUrl };
}
