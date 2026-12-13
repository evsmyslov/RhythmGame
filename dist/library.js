import { catalog } from "./catalog.js?v=22";
import { difficulties } from "./audio.js?v=56";
import { t, formatNumber } from "./i18n.js?v=51";
import { readBest } from "./records.js?v=22";

const item = id => document.getElementById(id);
const api = "https://pulsewake-scores.royalhero8192.chatgpt.site/v1/maps/";
const mapKey = map => ({ songId: map.id + "-v2", difficulty: map.difficulty });

export async function loadMap(map, signal) {
  const response = await fetch(map.url, { signal });
  if (!response.ok) throw new Error("map unavailable");
  const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const buffer = await new Decoder(1, 1, 32000).decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  return { ...map, ...mapKey(map), paletteId: map.id, buffer, duration: buffer.duration };
}

function playerKey() {
  let token = localStorage.getItem("pulsewake-ranking-key");
  if (!/^[0-9a-f]{64}$/.test(token || "")) {
    const random = crypto.getRandomValues(new Uint8Array(32));
    token = Array.from(random, byte => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("pulsewake-ranking-key", token);
  }
  return token;
}

export function bindLibrary(play, exitGame, lobbyMusic) {
  let selected = catalog[0];
  let tab = "title";
  let opening;
  let request;
  let sending = false;
  const select = item("score-map");
  const list = item("map-list");
  const name = item("player-name");
  try { name.value = localStorage.getItem("pulsewake-player-name") || ""; } catch { /* Optional preference. */ }
  for (const map of catalog) select.add(new Option(map.title, map.id));

  function renderMaps() {
    if (!list.childElementCount) {
      for (const map of catalog) {
        const row = document.createElement("button");
        row.className = "map-row";
        row.type = "button";
        const art = new Image(240, 240);
        art.src = "./assets/covers/" + map.id + ".webp";
        art.alt = "";
        const title = document.createElement("b");
        title.textContent = map.title;
        const detail = document.createElement("small");
        const rating = document.createElement("span");
        rating.className = "map-stars";
        rating.setAttribute("aria-hidden", "true");
        rating.textContent = difficulties[map.difficulty].stars;
        row.append(art, title, detail, rating);
        row.onclick = () => chooseMap(map);
        list.append(row);
      }
    }
    for (const [index, row] of Array.from(list.children).entries()) {
      const map = catalog[index];
      row.setAttribute("aria-pressed", String(map === selected));
      row.querySelector("small").textContent = t(difficulties[map.difficulty].name) + " · " + map.bpm + " BPM";
    }
    item("previous-map").disabled = selected === catalog[0];
    item("next-map").disabled = selected === catalog.at(-1);
    const cover = item("map-cover");
    const path = "./assets/covers/" + selected.id + ".webp";
    if (cover.getAttribute("src") !== path) {
      cover.src = path;
      if (!item("maps-pane").hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
          item("effects-mode").value !== "low") {
        cover.animate([{ transform: "translateX(-8%) rotate(-9deg)" }, { transform: "rotate(-5deg)" }],
          { duration: 220, easing: "cubic-bezier(.17,.9,.3,1.35)" });
      }
    }
    item("map-title").textContent = selected.title;
    const seconds = Math.round(selected.duration);
    item("map-info").textContent = t(difficulties[selected.difficulty].name) + " · " + selected.bpm + " BPM · " +
      Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }

  function chooseMap(map) {
    if (!map) return;
    opening?.abort();
    if (map !== selected) lobbyMusic.stopPreview();
    selected = map;
    select.value = map.id;
    renderMaps();
    const card = list.children[catalog.indexOf(map)];
    card.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  item("previous-map").onclick = () => chooseMap(catalog[catalog.indexOf(selected) - 1]);
  item("next-map").onclick = () => chooseMap(catalog[catalog.indexOf(selected) + 1]);

  async function leaderboard(post = false) {
    const map = catalog.find(map => map.id === select.value);
    const best = readBest(mapKey(map));
    const status = item("board-status");
    const detail = item("board-detail");
    // The saved best can disappear while the form is open. Refresh the board
    // without creating a player identity or sending the old value.
    if (!best) post = false;
    const controller = new AbortController();
    const options = { signal: controller.signal, credentials: "omit" };
    if (post) {
      const nickname = name.value.trim();
      if (!/^[\p{L}\p{N} _.-]{1,22}$/u.test(nickname)) {
        detail.textContent = t("Введи ник до 22 символов.", "Enter a nickname of up to 22 characters.");
        return;
      }
      let key;
      try {
        key = playerKey();
      } catch (error) {
        detail.textContent = error.name === "QuotaExceededError"
          ? t("Хранилище заполнено. Освободи место.", "Storage full. Free up space to retry.")
          : t("Хранилище недоступно. Разреши запись.", "Storage unavailable. Allow data storage.");
        return;
      }
      options.method = "POST";
      options.headers = { "Content-Type": "application/json", Authorization: "Bearer " + key };
      options.body = JSON.stringify({ name: nickname, score: best.score });
      try { localStorage.setItem("pulsewake-player-name", nickname); } catch { /* Optional preference. */ }
    }
    request?.abort();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    const rows = item("board-rows");
    item("board-cover").src = "./assets/covers/" + map.id + ".webp";
    item("board-best").textContent = best ? formatNumber(best.score) : "—";
    const level = difficulties[map.difficulty];
    item("board-level").textContent = level.stars + " · " + t(level.name) + " · " + map.bpm + " BPM";
    item("board-play").hidden = Boolean(best);
    item("board-retry").hidden = true;
    item("submit-score").hidden = !best;
    item("send-score").disabled = post;
    rows.replaceChildren();
    status.textContent = t("Загрузка…", "Loading…");
    detail.textContent = "";
    try {
      const response = await fetch(api + mapKey(map).songId + "/scores", options);
      if (!response.ok) throw new Error("network");
      const { scores } = await response.json();
      if (request !== controller) return;
      status.textContent = scores.length ? t("Лучшие игроки", "Top players") : t("Пока нет результатов", "No scores yet");
      if (post) detail.textContent = t("Рекорд опубликован", "Best score published") + " · " + formatNumber(best.score);
      for (const row of scores) {
        const li = document.createElement("li");
        const points = document.createElement("strong");
        points.textContent = formatNumber(row.score);
        const nickname = document.createElement("span");
        nickname.textContent = row.name;
        li.append(nickname, points);
        rows.append(li);
      }
    } catch {
      if (request !== controller) return;
      item("board-retry").hidden = false;
      status.textContent = t("Нет связи с рейтингом.", "Leaderboard is unavailable.");
    } finally {
      clearTimeout(timeout);
      if (request === controller) item("send-score").disabled = false;
    }
  }

  function showTab(next) {
    tab = next;
    opening?.abort();
    lobbyMusic.stopPreview();
    for (const button of document.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
    document.body.dataset.menu = tab;
    item("title-pane").hidden = tab !== "title";
    item("menu-back").hidden = tab === "title";
    item("maps-pane").hidden = tab !== "maps";
    item("setup").hidden = tab !== "custom";
    item("scores-pane").hidden = tab !== "scores";
    item("played-pane").hidden = tab !== "history";
    document.dispatchEvent(new Event("pulsewake-menu"));
    if (tab === "scores") leaderboard();
    else { request?.abort(); request = null; }
  }

  document.querySelectorAll("[data-tab]").forEach(button => button.onclick = () => showTab(button.dataset.tab));
  item("menu-back").onclick = () => showTab("title");
  select.onchange = () => leaderboard();
  item("board-retry").onclick = () => leaderboard();
  item("board-play").onclick = () => {
    showTab("maps");
    chooseMap(catalog.find(map => map.id === select.value));
    item("play-map").focus();
  };
  item("submit-score").onsubmit = async event => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    try { await leaderboard(true); } finally { sending = false; }
  };
  item("result-board").onclick = () => { exitGame(); select.value = item("result-board").dataset.map; showTab("scores"); };
  item("map-preview").onclick = () => lobbyMusic.togglePreview(selected);
  item("play-map").onclick = async () => {
    const map = selected;
    const controller = opening = new AbortController();
    const button = item("play-map");
    button.disabled = true;
    lobbyMusic.setMapLoading(true);
    const done = () => {
      if (opening !== controller) return;
      opening = null;
      button.disabled = false;
      lobbyMusic.setMapLoading(false);
    };
    controller.signal.addEventListener("abort", done, { once: true });
    item("map-error").hidden = true;
    try {
      const track = await loadMap(map, controller.signal);
      if (!controller.signal.aborted) play(track);
    } catch {
      if (!controller.signal.aborted) {
        item("map-error").textContent = t("Не удалось открыть карту. Попробуй ещё раз.", "Could not open the map. Try again.");
        item("map-error").hidden = false;
      }
    } finally {
      done();
    }
  };
  document.addEventListener("languagechange", () => { renderMaps(); if (tab === "scores") leaderboard(); });
  renderMaps();
  showTab("title");
  return () => {
    if (tab === "title") return false;
    showTab("title");
    return true;
  };
}
