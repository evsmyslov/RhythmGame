// All times except the millisecond offset in the bundled index are in seconds.
let indexRequest;
const validBpm = value => Number.isFinite(value) && value >= 40 && value <= 240;

export function countIn(bpm, phase, offset, beats) {
  const period = 60 / (validBpm(bpm) ? bpm : 120);
  const next = phase + Math.ceil((offset - phase) / period - 1e-8) * period;
  return { period, next, length: offset - next + beats * period };
}

async function remoteGrid(reference, duration, signal) {
  if (!duration) return null;
  const url = new URL("https://musicbrainz.org/ws/2/url");
  url.search = new URLSearchParams({ resource: reference.url, inc: "recording-rels", fmt: "json" });
  const listing = await fetch(url, { signal, credentials: "omit" });
  if (!listing.ok) return null;
  const { relations = [] } = await listing.json();
  const candidates = relations.map(r => r.recording).filter(r => r?.id && Math.abs(r.length / 1000 - duration) < 2)
    .sort((a, b) => Math.abs(a.length / 1000 - duration) - Math.abs(b.length / 1000 - duration));
  for (const recording of candidates.slice(0, 2)) {
    const response = await fetch("https://acousticbrainz.org/api/v1/" + encodeURIComponent(recording.id) + "/low-level", { signal, credentials: "omit" });
    if (!response.ok) continue;
    const { metadata, rhythm } = await response.json();
    const beats = rhythm?.beats_position;
    const length = metadata?.audio_properties?.length;
    if (!Number.isFinite(length) || Math.abs(length - duration) > 1.2 || !Array.isArray(beats) || beats.length < 8) continue;
    const intervals = beats.slice(1, 20).map((v, i) => v - beats[i]).sort((a, b) => a - b);
    const period = intervals[Math.floor(intervals.length / 2)];
    if (!validBpm(60 / period) || !beats.every((v, i) => Number.isFinite(v) && v >= 0 && (!i || v > beats[i - 1]))) continue;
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
  const label = /\b(\d{2,3}(?:[.,]\d+)?)\s*bpm\b/i.exec(player.title?.() || "");
  const tempo = Number(label?.[1]?.replace(",", "."));
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 2800);
  try {
    const grid = await remoteGrid(reference, player.read().duration, abort.signal);
    if (grid) return grid;
  } catch { /* An unlisted video still has the tempo control. */ }
  finally { clearTimeout(timeout); signal.removeEventListener("abort", cancel); }
  signal.throwIfAborted();
  return validBpm(tempo) ? { bpm: tempo, phase: 0, tempoOnly: true } : null;
}
