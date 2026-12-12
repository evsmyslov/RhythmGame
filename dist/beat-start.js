// All times except the millisecond offset in the bundled index are in seconds.
let indexRequest;
const validBpm = value => Number.isFinite(value) && value >= 40 && value <= 240;

// Video titles can arrive after onReady. Only treat an explicit, unambiguous
// label as a tempo. Years, track numbers and tempo ranges are not beats.
export function labeledBpm(title) {
  const tag = /(?:^|[^\p{L}\d.,-])(\d{2,3}(?:[.,]\d+)?)\s*(?:bpm|бпм)(?![\p{L}\d])|(?:^|[^\p{L}\d])(?:bpm|бпм)\s*[:=–-]?\s*(\d{2,3}(?:[.,]\d+)?)(?![\p{L}\d.,-])/giu;
  if (/\d\s*[-–—/]\s*\d/.test(title)) return null;
  const matches = new Set(Array.from(title.matchAll(tag), m => Number((m[1] || m[2]).replace(",", "."))));
  const [tempo] = matches;
  return matches.size === 1 && validBpm(tempo) ? tempo : null;
}

// For a different upload of a recording only infer tempo, never beat zero.
// A single exact name, artist and duration match is required. Edits, covers
// and ambiguous versions are left for the player to tap.
async function matchingRecording(title, duration, signal) {
  const parts = title.replace(/\s*[(\[](?:official )?(?:music )?(?:video|audio|lyric video|lyrics|visualizer)(?: HD)?[)\]]\s*$/i, "").split(/\s+[-–—]\s+/);
  if (parts.length !== 2 || /\b(live|cover|edit|remix|nightcore|slowed|sped up)\b/i.test(title)) return;
  const [artist, song] = parts.map(s => s.trim().toLowerCase());
  if (!artist || !song || /["\\]/.test(title) || title.length > 160) return;
  const url = new URL("https://musicbrainz.org/ws/2/recording");
  url.search = new URLSearchParams({ query: 'artist:"' + artist + '" AND recording:"' + song + '"', limit: 10, fmt: "json" });
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) return;
  const { recordings = [], count } = await response.json();
  if (count > recordings.length) return;
  const matches = recordings.filter(r => r.id && !r.video && !r.disambiguation &&
    r.title?.toLowerCase() === song && r["artist-credit"]?.length === 1 &&
    r["artist-credit"][0].name?.toLowerCase() === artist && Math.abs(r.length / 1000 - duration) < 1.2);
  return matches.length === 1 ? matches[0] : null;
}

async function remoteGrid(reference, duration, title, signal) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const url = new URL("https://musicbrainz.org/ws/2/url");
  url.search = new URLSearchParams({ resource: reference.url, inc: "recording-rels", fmt: "json" });
  const started = performance.now();
  const listing = await fetch(url, { signal, credentials: "omit" });
  if (!listing.ok && listing.status !== 404) return null;
  const { relations = [] } = listing.ok ? await listing.json() : {};
  const candidates = relations.map(r => r.recording).filter(r => r?.id && Math.abs(r.length / 1000 - duration) < 2)
    .sort((a, b) => Math.abs(a.length / 1000 - duration) - Math.abs(b.length / 1000 - duration));
  const estimate = !candidates.length;
  if (estimate && title && !labeledBpm(title) && /\s[-–—]\s/.test(title)) {
    // Respect the MusicBrainz one-request-per-second limit within this lookup.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 1050 - (performance.now() - started))));
    signal.throwIfAborted();
    const match = await matchingRecording(title, duration, signal);
    if (match) candidates.push(match);
  }
  for (const recording of candidates.slice(0, 2)) {
    const response = await fetch("https://acousticbrainz.org/api/v1/" + encodeURIComponent(recording.id) + "/low-level", { signal, credentials: "omit" });
    if (!response.ok) continue;
    const { metadata, rhythm } = await response.json();
    const beats = rhythm?.beats_position;
    const length = metadata?.audio_properties?.length;
    if (!Number.isFinite(length) || Math.abs(length - duration) > 1.2) continue;
    if (estimate && validBpm(rhythm?.bpm)) return { bpm: rhythm.bpm, phase: 0, estimate: true };
    if (!Array.isArray(beats) || beats.length < 8) continue;
    const intervals = beats.slice(1, 20).map((v, i) => v - beats[i]).sort((a, b) => a - b);
    const period = intervals[Math.floor(intervals.length / 2)];
    if (!validBpm(60 / period) || !beats.every((v, i) => Number.isFinite(v) && v >= 0 && (!i || v > beats[i - 1]))) continue;
    if (estimate) return { bpm: 60 / period, phase: 0, estimate: true };
    return { bpm: 60 / period, phase: beats[0] % period, beats };
  }
  return null;
}

export async function videoGrid(reference, player, signal) {
  if (reference.provider !== "YouTube") return null;
  if (!indexRequest) indexRequest = fetch(new URL("./assets/video-timing.json", import.meta.url))
    .then(r => { if (!r.ok) throw Error(); return r.json(); }).catch(() => { indexRequest = null; return {}; });
  const index = await indexRequest;
  signal.throwIfAborted();
  const row = index[reference.id];
  if (row) return { bpm: row[0], phase: row[1] / 1000 };
  let duration = player.read().duration;
  for (let i = 0; i < 8 && (!duration || !player.title?.()) && !labeledBpm(player.title?.() || ""); i++) {
    await new Promise(resolve => setTimeout(resolve, 110));
    signal.throwIfAborted();
    duration = player.read().duration;
  }
  const title = player.title?.() || "";
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 2800);
  try {
    const grid = await remoteGrid(reference, duration, title, abort.signal);
    if (grid) return grid;
  } catch { /* An unlisted video still has the tempo control. */ }
  finally { clearTimeout(timeout); signal.removeEventListener("abort", cancel); }
  signal.throwIfAborted();
  const tempo = labeledBpm(player.title?.() || title);
  return validBpm(tempo) ? { bpm: tempo, phase: 0, tempoOnly: true } : null;
}
