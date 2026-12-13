import { catalog } from "./catalog.js?v=22";
import { difficulties } from "./audio.js?v=60";
import { parseTrackLink, streamingReference } from "./track-links.js?v=22";
import { exportErrorMessage } from "./mp3-export.js?v=59";
import { bindLibraryExport } from "./library-export.js?v=60";
import { t, formatNumber } from "./i18n.js?v=51";

const item = id => document.getElementById(id);
let connection;

function linkTitle(reference) {
  const url = new URL(reference.url);
  let label = url.pathname.split("/").filter(Boolean).pop() || url.hostname;
  try { label = decodeURIComponent(label); } catch { /* Keep the original filename. */ }
  return reference.provider === "YouTube" ? "YouTube · " + reference.id : label;
}

function previousTracks() {
  const entries = new Map();
  // Earlier score records retained catalog IDs and player links, but no local audio bytes.
  for (let i = 0; i < localStorage.length; i++) {
    const match = /^ritm-best-v1:(.+):([1-5])$/.exec(localStorage.key(i));
    if (!match) continue;
    const [, songId, level] = match;
    const difficulty = Number(level);
    const map = catalog.find(m => m.id === songId || m.id + "-v2" === songId);
    let entry;
    if (map) entry = { key: "map:" + map.id, kind: "map", map: map.id, title: map.title, difficulty: map.difficulty };
    else if (songId === "neon-pulse" || songId === "neon-pulse-v2") {
      entry = { key: "demo", kind: "demo", title: "Neon Pulse", difficulty };
    } else {
      const clock = /^(?:v2\|)?(https:\/\/.+)\|([\d.]+)\|([\d.]+)\|\d+$/.exec(songId);
      if (!clock) continue;
      let url;
      try { url = parseTrackLink(clock[1]); } catch { continue; }
      const reference = streamingReference(url.href) || { provider: "Аудио", url: url.href };
      entry = { key: "stream:" + reference.url, kind: "stream", reference, difficulty,
        title: linkTitle(reference), bpm: Number(clock[2]), phase: Number(clock[3]) };
    }
    entries.set(entry.key, { ...entry, lastPlayed: 0 });
  }
  return entries.values();
}

function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open("pulsewake-played", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const entries = db.createObjectStore("entries", { keyPath: "key" });
      db.createObjectStore("audio");
      try { for (const entry of previousTracks()) entries.put(entry); } catch { /* Previous records are optional. */ }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { connection = null; };
      db.onversionchange = () => { db.close(); connection = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { connection = null; throw error; });
  return connection;
}

async function read(store, key) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const table = db.transaction(store).objectStore(store);
    const request = key === undefined ? table.getAll() : table.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function write(change) {
  const db = await database();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(["entries", "audio"], "readwrite");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("library transaction aborted"));
    try { change(tx.objectStore("entries"), tx.objectStore("audio")); }
    catch (error) { tx.abort(); reject(error); }
  });
}

export const readPlayedAudio = key => read("audio", key);

function sizeLabel(bytes) {
  if (!bytes) return "";
  return bytes < 1048576 ? formatNumber(Math.ceil(bytes / 1024)) + t(" КБ", " KB")
    : formatNumber(Math.round(bytes / 1048576 * 10) / 10) + t(" МБ", " MB");
}

function storeTrack(record, blob) {
  return write((entries, audio) => {
    if (blob) audio.put(blob, record.key);
    if (record.kind === "audio" && !blob) {
      // A replay may outlive a deletion in another tab. Don't recreate a broken entry.
      const exists = audio.getKey(record.key);
      exists.onsuccess = () => { if (exists.result !== undefined) entries.put(record); };
    } else entries.put(record);
  });
}

export function bindPlayedTracks(openTrack) {
  const list = item("played-list");
  const status = item("played-status");
  const recent = item("recent-track");
  const recentPlay = item("recent-play");
  const search = item("played-query");
  const sourceFilter = item("played-source");
  const exportTrack = bindLibraryExport(readPlayedAudio);
  const sort = item("played-sort");
  const retry = item("library-retry");
  const dismiss = item("library-dismiss");
  let pending = null;
  let lastTrack = null;
  let generation = 0;
  let opening = null;
  let saveFailed = false;

  function recovery() {
    item("library-recovery").hidden = !pending;
    if (!pending) {
      item("recovery-track").textContent = "";
      return;
    }
    const { record, quota, saving } = pending;
    item("recovery-title").textContent = quota ? t("Не хватило места", "Storage full")
      : t("Трек не сохранён", "Track not saved");
    item("recovery-track").textContent = sizeLabel(record.audioBytes) + " · " + record.title;
    item("recovery-detail").textContent = quota
      ? t("Освободи место и повтори до выхода из игры.", "Free up space and retry before leaving the game.")
      : t("Попробуй ещё раз до выхода из игры.", "Try again before leaving the game.");
    dismiss.setAttribute("aria-label", t("Отказаться от повтора сохранения", "Discard unsaved copy"));
    retry.textContent = saving ? t("Сохраняем…", "Saving…") : t("Сохранить снова", "Retry save");
    retry.disabled = dismiss.disabled = Boolean(saving);
  }
  dismiss.onclick = () => { pending = null; recovery(); };
  retry.onclick = async () => {
    if (!pending || pending.saving) return;
    const attempt = pending;
    attempt.saving = true;
    recovery();
    try {
      await storeTrack(attempt.record, attempt.blob);
      if (pending === attempt) pending = null;
      await refresh();
    } catch (error) {
      attempt.quota = error.name === "QuotaExceededError";
    } finally {
      attempt.saving = false;
      recovery();
    }
  };

  function sortRows() {
    const oldestFirst = sort.getAttribute("aria-pressed") === "true";
    // Score-only imports have no last-play date. Always keep them below dated plays.
    const rows = Array.from(list.children);
    rows.sort((a, b) => {
      const left = Number(a.dataset.played);
      const right = Number(b.dataset.played);
      if (!left || !right) return Number(Boolean(right)) - Number(Boolean(left));
      return oldestFirst ? left - right : right - left;
    });
    for (const row of rows) list.append(row);
  }
  sort.onclick = () => {
    sort.setAttribute("aria-pressed", String(sort.getAttribute("aria-pressed") !== "true"));
    sortRows();
  };

  function sourceLabel(entry) {
    if (entry.kind === "map") return t("Карта", "Built-in");
    if (entry.kind === "demo") return t("Демо", "Demo");
    if (entry.reference) return t(entry.provider || entry.reference.provider);
    return entry.provider ? t(entry.provider) : t("На устройстве", "On device");
  }

  async function openEntry(entry, button, message, select) {
    opening?.abort();
    const controller = opening = new AbortController();
    button.disabled = true;
    if (select) select.disabled = true;
    message.textContent = t("Загрузка…", "Loading…");
    try {
      await openTrack(entry, controller.signal, button);
      if (!controller.signal.aborted) message.textContent = "";
    } catch (error) {
      if (!controller.signal.aborted) message.textContent = error instanceof RangeError || error.name === "OutOfMemoryError"
        ? exportErrorMessage(error) : t("Не удалось открыть трек. Попробуй ещё раз.", "Could not open the track. Try again.");
    } finally {
      if (opening === controller) opening = null;
      button.disabled = false;
      if (select) select.disabled = false;
    }
  }

  function filterLibrary() {
    const query = search.value.trim().toLocaleLowerCase();
    let matched = false;
    for (const row of list.children) {
      row.hidden = (sourceFilter.value && row.dataset.source !== sourceFilter.value)
        || !row.dataset.search.includes(query);
      if (!row.hidden) matched = true;
    }
    item("played-no-match").hidden = (!query && !sourceFilter.value) || matched;
  }
  sourceFilter.onchange = filterLibrary;
  search.oninput = filterLibrary;
  recentPlay.onclick = () => { if (lastTrack) openEntry(lastTrack, recentPlay, item("recent-status")); };

  function showRecent(entry) {
    lastTrack = entry;
    recent.hidden = !entry;
    if (!entry) return;
    item("recent-title").textContent = entry.title;
    const difficulty = difficulties[entry.difficulty];
    item("recent-detail").textContent = [sourceLabel(entry), entry.preview ? t("Фрагмент", "Preview") : "",
      difficulty && difficulty.stars + " · " + t(difficulty.name)].filter(Boolean).join(" · ");
    const map = entry.kind === "map" && catalog.find(track => track.id === entry.map);
    const cover = item("recent-cover");
    cover.hidden = !map;
    if (map) cover.src = "./assets/covers/" + map.id + ".webp";
  }

  async function refresh() {
    const current = ++generation;
    const menu = document.body.dataset.menu;
    if ((menu !== "title" && menu !== "history") || !item("game").hidden) return;
    try {
      // A fresh main menu has no last play. Let the usual first write or library
      // visit create IndexedDB and import scores from older versions.
      if (menu === "title" && !connection && indexedDB.databases) {
        const databases = await indexedDB.databases().catch(() => null);
        if (databases && !databases.some(db => db.name === "pulsewake-played")) {
          if (current === generation) showRecent(null);
          return;
        }
      }
      const entries = await read("entries");
      if (current !== generation || !item("game").hidden) return;
      entries.sort((a, b) => b.lastPlayed - a.lastPlayed || a.title.localeCompare(b.title));
      if (menu === "title") {
        // Migrated score-only entries have no chronological play information.
        showRecent(entries.find(entry => Number.isFinite(entry.lastPlayed) && entry.lastPlayed > 0) || null);
        return;
      }
      const levels = new Map(Array.from(list.children, row => [row.dataset.key, row.querySelector("select").value]));
      const content = document.createDocumentFragment();
      for (const entry of entries) {
        const row = document.createElement("li");
        row.dataset.key = entry.key;
        row.dataset.played = entry.lastPlayed;
        const play = document.createElement("button");
        play.type = "button";
        play.className = "history-play";
        const name = document.createElement("strong");
        name.textContent = entry.title;
        const detail = document.createElement("small");
        const describe = () => {
          detail.textContent = [entry.preview ? t("Фрагмент", "Preview") : "", sizeLabel(entry.audioBytes),
            sourceLabel(entry), entry.bpm ? entry.bpm + " BPM" : ""].filter(Boolean).join(" · ");
        };
        describe();
        if (entry.kind === "audio" && !entry.audioBytes) {
          // Legacy blobs expose their size without decoding audio or rewriting the database.
          readPlayedAudio(entry.key).then(blob => {
            if (generation === current && blob) {
              entry.audioBytes = blob.size;
              describe();
            }
          }).catch(() => {});
        }
        const map = entry.kind === "map" && catalog.find(track => track.id === entry.map);
        const cover = document.createElement("img");
        cover.alt = "";
        cover.loading = "lazy";
        cover.src = "./assets/covers/" + (map ? map.id : "neon-pulse") + ".webp";
        play.append(cover, name, detail);
        row.dataset.source = entry.kind === "map" || entry.kind === "demo" ? "built-in"
          : entry.kind === "audio" && !entry.provider ? "file" : "link";
        const level = document.createElement("label");
        level.className = "history-level";
        const caption = document.createElement("span");
        caption.textContent = t("Сложность");
        const select = document.createElement("select");
        select.setAttribute("aria-label", caption.textContent + " · " + entry.title);
        for (const [value, difficulty] of Object.entries(difficulties)) {
          select.add(new Option(value + "★ · " + t(difficulty.name), value));
        }
        select.value = levels.get(entry.key) || String(entry.difficulty);
        level.append(caption, select);
        row.dataset.search = (entry.title + " " + detail.textContent).toLocaleLowerCase();
        play.onclick = () => openEntry({ ...entry, difficulty: Number(select.value) }, play, status, select);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "history-remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", t("Удалить из библиотеки", "Remove from library") + " · " + entry.title);
        remove.onclick = async () => {
          const track = [entry.title, sizeLabel(entry.audioBytes)].filter(Boolean).join(" · ");
          if (!window.confirm(track + "\n" + t("Удалить из библиотеки? Рекорды останутся.", "Remove from library? Your scores will stay."))) return;
          opening?.abort();
          try {
            await write((entries, audio) => { entries.delete(entry.key); audio.delete(entry.key); });
            if (pending?.record.key === entry.key) { pending = null; recovery(); }
            await refresh();
          } catch { status.textContent = t("Не удалось удалить трек.", "Could not remove the track."); }
        };
        row.append(play, level);
        if (entry.kind === "audio") {
          const download = document.createElement("button");
          download.type = "button";
          download.className = "history-export";
          download.title = entry.preview ? t("Скачать фрагмент MP3", "Save MP3 preview") : t("Скачать MP3", "Save MP3");
          download.setAttribute("aria-label", download.title + " · " + entry.title);
          download.innerHTML = '<svg aria-hidden="true"><use href="#i-download"/></svg>';
          download.onclick = () => exportTrack(entry);
          row.append(download);
        }
        row.append(remove);
        content.append(row);
      }
      list.replaceChildren(content);
      if (sort.getAttribute("aria-pressed") === "true") sortRows();
      item("played-search").hidden = entries.length < 2;
      item("played-empty").hidden = entries.length !== 0 || saveFailed;
      if (entries.length < 2) search.value = sourceFilter.value = "";
      filterLibrary();
      status.textContent = saveFailed ? t("Не удалось сохранить последний трек. Проверь свободное место.", "Could not save the last track. Check your free storage.")
        : entries.length ? "" : t("Здесь появятся треки, в которые ты сыграешь.", "Tracks you play will appear here.");
    } catch {
      if (current !== generation) return;
      if (menu === "title") showRecent(null);
      else status.textContent = t("Хранилище библиотеки недоступно.", "Library storage is unavailable.");
    }
  }

  document.addEventListener("pulsewake-menu", () => {
    opening?.abort();
    item("recent-status").textContent = "";
    if (document.body.dataset.menu !== "title") showRecent(null);
    search.value = sourceFilter.value = "";
    list.replaceChildren();
    refresh();
  });
  document.addEventListener("languagechange", () => { recovery(); refresh(); });
  return async (track, stream) => {
    try {
      const reference = track.reference;
      const source = track.historyEntry;
      let entry;
      if (track.id) entry = { key: "map:" + track.id, kind: "map", map: track.id, title: track.title };
      else if (reference) {
        entry = { key: "stream:" + reference.url, kind: "stream", reference,
          title: stream?.player?.title?.() || source?.title || track.title || linkTitle(reference),
          preview: Boolean(source?.preview), provider: source?.provider || reference.provider,
          bpm: stream.tempo.valueAsNumber, phase: stream.phase, timingSource: stream.timingSource };
      } else entry = source;
      if (!entry) return;
      const record = { ...entry, difficulty: track.difficulty, lastPlayed: Date.now() };
      // Another attempt in the same game no longer owns originalAudio.
      // Reuse the failed write so a replay cannot silently clear the pending copy.
      const blob = track.originalAudio || (pending?.record.key === record.key && pending.blob);
      if (blob) record.audioBytes = blob.size;
      try {
        await storeTrack(record, blob);
        if (pending?.record.key === record.key) pending = null;
        saveFailed = false;
      } catch (error) {
        if (!blob) throw error;
        // Keep at most one unsaved original, never a decoded buffer or a game session.
        pending = { record, blob, quota: error.name === "QuotaExceededError" };
      } finally {
        track.originalAudio = null;
        recovery();
      }
    } catch { saveFailed = true; }
    refresh();
  };
}
