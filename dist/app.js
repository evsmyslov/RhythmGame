import { catalog } from "./catalog.js?v=22";
import { bindPlayedTracks, readPlayedAudio } from "./played-tracks.js?v=63";
import { bindLibrary, loadMap } from "./library.js?v=63";
import { initLanguage, t } from "./i18n.js?v=51";
import { difficulties, decodeTrack, chartTrack } from "./audio.js?v=63";
import { parseTrackLink, streamingReference } from "./track-links.js?v=22";
import { RhythmGame } from "./game.js?v=63";
import { LobbyMusic } from "./sound.js?v=52";
import { bindCalibration } from "./timing.js?v=51";

import { bindSettings } from "./settings.js?v=52";
import { providerReference, resolveProvider } from "./provider-import.js?v=53";
import { fullAudio, forIntent, playerOnly } from "./core/import-result.js?v=1";
import { showSourceChoice } from "./source-choice.js?v=1";
import { exportMp3, exportErrorMessage, transferLabel } from "./mp3-export.js?v=61";

initLanguage();

const item = id => document.getElementById(id);
const form = item("setup");
const trackURL = item("track-url");
const trackFile = item("track-file");
const startGeneration = item("generate-button");
const demoButton = item("demo-button");
const fileButton = item("file-button");
const fileTag = item("file-tag");
const replaceFile = item("replace-file");
const removeFile = item("remove-file");
const errorMessage = item("source-error");
const home = item("home");
const gameScreen = item("game");
const iphoneApp = location.origin === "http://127.0.0.1:48726" && navigator.userAgent.includes("Pulsewake-iOS/1");
const nativeApp = iphoneApp || location.hostname === "appassets.androidplatform.net";
document.documentElement.classList.toggle("native-app", nativeApp);
let nativePaused = false;
const game = new RhythmGame(() => {
  lobbyMusic.clearFilePreview();
  enterLandscape();
}, bindPlayedTracks(replaySaved));
const lobbyMusic = new LobbyMusic(item("lobby-music"), item("lobby-music-button"), item("map-preview"));
bindSettings(game, item("lobby-music"));
item("settings-button").addEventListener("click", () => lobbyMusic.stopPreview());
const fullscreenButton = item("fullscreen-button");
fullscreenButton.hidden = nativeApp || !document.fullscreenEnabled || !gameScreen.requestFullscreen;
let fullscreenNoticeTimer = null;
let landscapeRequest;

function enterLandscape() {
  if (nativeApp) return;
  if (!gameScreen.classList.contains("mobile-play") || !screen.orientation?.lock || landscapeRequest) return;
  landscapeRequest = lockLandscape().finally(() => { landscapeRequest = null; });
}

async function lockLandscape() {
  try {
    if (!standalone && !document.fullscreenElement && document.fullscreenEnabled && gameScreen.requestFullscreen) {
      await gameScreen.requestFullscreen();
    }
    if (!gameScreen.hidden) await screen.orientation.lock("landscape");
    if (gameScreen.hidden && document.fullscreenElement === gameScreen) await document.exitFullscreen();
  } catch { /* The game layout rotates when the browser keeps the screen in portrait. */ }
}

fullscreenButton.addEventListener("click", async () => {
  const notice = item("fullscreen-notice");
  notice.hidden = true;
  clearTimeout(fullscreenNoticeTimer);
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else {
      await gameScreen.requestFullscreen();
      enterLandscape();
    }
  } catch {
    notice.hidden = false;
    fullscreenNoticeTimer = setTimeout(() => { notice.hidden = true; }, 3600);
  }
});
document.addEventListener("fullscreenchange", () => {
  const fullscreen = document.fullscreenElement === gameScreen;
  const label = t(fullscreen ? "Выйти из полноэкранного режима" : "Во весь экран");
  fullscreenButton.setAttribute("aria-label", label);
  fullscreenButton.title = label;
  fullscreenButton.querySelector("use").setAttribute("href", fullscreen ? "#i-minimize" : "#i-fullscreen");
});
const homeHash = location.hash === "#play" ? "" : location.hash;
let job = null;
let file = null;
const referenceOf = value => streamingReference(value) || providerReference(value);
let returnFocus = startGeneration;

const difficultyHints = [
  "Размеренный ритм и короткие удержания.",
  "Чередование рук и переходы между дорожками.",
  "Переборы, двойные ноты и слайды с поворотом.",
  "Быстрые проходы по четырём дорожкам и двойные ноты.",
  "Смены рук, короткие окна попаданий и длинные маршруты слайдов."
];
const difficultyControl = form.elements.namedItem("difficulty");
function describeDifficulty() {
  item("difficulty-detail").textContent = t(difficultyHints[Number(difficultyControl.value) - 1]);
}
form.addEventListener("change", event => {
  if (event.target.name === "difficulty") describeDifficulty();
});
describeDifficulty();
document.addEventListener("languagechange", () => {
  describeDifficulty();
  updateStreamingSource();
  if (game.phase === "paused") game.showReady(true, false);
});

let calibrationLesson;
bindCalibration(button => {
  const fromLesson = button.id === "practice-calibrate";
  if (job) return false;
  if (fromLesson) {
    if (gameScreen.hidden || game.phase !== "finished" || !game.track?.practiceSource) return false;
  } else if (!gameScreen.hidden && game.phase !== "paused") return false;
  calibrationLesson = fromLesson ? game.track : null;
  item("timing-save").textContent = fromLesson ? t("Сохранить и продолжить", "Save and continue") : t("Сохранить");
  lobbyMusic.setInLobby(false);
}, (offset, saved) => {
  game.timingOffset = offset;
  if (saved && calibrationLesson && game.track === calibrationLesson && game.phase === "finished") {
    game.open(calibrationLesson.practiceSource);
  }
  calibrationLesson = null;
  if (gameScreen.hidden && !nativePaused) lobbyMusic.setInLobby(true);
});

if (location.hash === "#play") history.replaceState(null, "", location.pathname + location.search);

function setError(message = "", onLink = false) {
  errorMessage.textContent = t(message);
  errorMessage.hidden = !message;
  if (message && onLink) trackURL.setAttribute("aria-invalid", "true");
  else trackURL.removeAttribute("aria-invalid");
  if (message) errorMessage.scrollIntoView({ block: "nearest" });
}

function updateStreamingSource() {
  item("clear-url").hidden = !trackURL.value;
  const reference = referenceOf(trackURL.value.trim());
  item("streaming-source").hidden = !reference;
  if (!reference) return;
  const link = item("streaming-link");
  link.href = reference.url;
  link.querySelector("span").textContent = t("Открыть в ", "Open in ") + reference.provider;
  const hint = item("streaming-hint");
  hint.hidden = Boolean(file);
  hint.textContent = reference.provider === "YouTube" ? t("Игра проверит, есть ли для клипа разметка битов. Темп можно поправить вручную.")
    : t("Проверим, какое аудио доступно по этой ссылке. Для полной версии можно выбрать свой файл.",
        "We’ll check the audio available for this link. You can also choose your own full recording.");
}

function setFile(selected) {
  resetImport();
  file = selected;
  if (!selected) trackFile.value = "";
  if (selected && !referenceOf(trackURL.value.trim())) trackURL.value = "";
  fileTag.hidden = !selected;
  fileTag.removeAttribute("data-unavailable");
  replaceFile.removeAttribute("aria-describedby");
  fileButton.hidden = Boolean(selected);
  item("file-name").textContent = selected?.name ?? "";
  if (selected) lobbyMusic.previewFile(selected);
  else lobbyMusic.stopPreview();
  updateStreamingSource();
}

item("listen-file").onclick = () => { if (file) lobbyMusic.toggleFile(file); };
item("ready-listen").onclick = () => { if (file) lobbyMusic.toggleFile(file); };
for (const button of [fileButton, replaceFile]) {
  button.addEventListener("click", () => trackFile.click());
}
trackFile.addEventListener("change", () => {
  if (!trackFile.files.length) return;
  setError();
  // A first pick can supply audio for a streaming link. A replacement starts a new track.
  if (file && !fileTag.hasAttribute("data-unavailable")) trackURL.value = "";
  setFile(trackFile.files[0]);
});

removeFile.addEventListener("click", () => {
  setError();
  setFile(null);
  fileButton.focus();
});

function resetImport() {
  item("source-choice").close();
  item("import-result").textContent = "";
}
item("clear-url").onclick = () => {
  trackURL.value = "";
  trackURL.dispatchEvent(new Event("input"));
  trackURL.focus();
};
// Landscape keyboards can leave room for only the URL editor.
let editorHeight = 0;
function fitEditor() {
  const height = window.visualViewport?.height ?? innerHeight;
  document.body.classList.toggle("editing-url", document.activeElement === trackURL && editorHeight - height > 80);
}
trackURL.addEventListener("focus", () => { editorHeight = window.visualViewport?.height ?? innerHeight; fitEditor(); });
trackURL.addEventListener("blur", () => document.body.classList.remove("editing-url"));
window.visualViewport?.addEventListener("resize", fitEditor);
window.addEventListener("resize", fitEditor);
trackURL.addEventListener("keydown", event => {
  if (event.key === "Enter" && document.body.classList.contains("editing-url")) {
    event.preventDefault();
    trackURL.blur();
  }
});

trackURL.addEventListener("input", () => {
  resetImport();
  setError();
  updateStreamingSource();
});
trackURL.addEventListener("change", clearFileForDirectLink);

function clearFileForDirectLink() {
  const value = trackURL.value.trim();
  if (file && value && !referenceOf(value)) setFile(null);
}

item("paste-button").addEventListener("click", async () => {
  try {
    const value = await navigator.clipboard.readText();
    if (job) return;
    if (value.trim()) {
      trackURL.value = value.trim();
      resetImport();
      clearFileForDirectLink();
      updateStreamingSource();
      setError();
    } else {
      setError("В буфере обмена нет ссылки.");
    }
  } catch {
    if (!job && !trackURL.value) setError("Нажми и удерживай поле, чтобы вставить ссылку.");
  }
  if (!job) trackURL.focus();
});

form.addEventListener("submit", event => {
  event.preventDefault();
  generate(false);
});

demoButton.addEventListener("click", () => generate(true));

item("download-mp3").onclick = () => generate(false, "save");
updateStreamingSource();

function setBusy(busy) {
  const controls = [startGeneration, demoButton, item("paste-button"), item("clear-url"), item("menu-back"),
    item("download-mp3"), ...form.querySelectorAll("[data-tab]"), trackURL, trackFile, fileButton, replaceFile, removeFile, item("timing-button"), ...difficultyControl];
  controls.forEach(control => { control.disabled = busy; });
  item("generation-status").hidden = !busy;
  if (busy) item("cancel-generation").scrollIntoView({ block: "nearest" });
}
function cancelJob() {
  job?.abort();
  job = null;
  setBusy(false);
  returnFocus.focus();
}
item("cancel-generation").onclick = cancelJob;

async function importSource(demo, value, signal, update) {
  if (demo) return fullAudio("", "Neon Pulse");
  if (file) return fullAudio("", "");
  if (!value) throw new Error("Вставь ссылку на трек или выбери файл.");
  const reference = referenceOf(value);
  if (!reference) return fullAudio("Аудио", "", parseTrackLink(value).href);
  update(t("Проверяем ссылку…", "Checking link…"));
  return resolveProvider(reference, signal);
}

async function generate(demo, intent = "game", accepted = null) {
  if (job) return;
  resetImport();
  setError();
  const value = trackURL.value.trim();
  const difficulty = Number(difficultyControl.value);
  const controller = job = new AbortController();
  const { signal } = controller;
  returnFocus = demo ? demoButton : intent === "save" ? item("download-mp3") : startGeneration;
  const update = message => { if (!signal.aborted) item("status-text").textContent = t(message); };
  // Present a choice only after the form is unlocked so dismissing it restores focus.
  let pending = null;
  let retryFile = false;
  let failure = "";
  setBusy(true);
  try {
    const source = forIntent(accepted || await importSource(demo, value, signal, update), intent);
    signal.throwIfAborted();
    const { provider, title } = source;
    const preview = source.kind === "Preview";
    if (source.kind === "EmbedOnly" && (accepted || provider === "YouTube")) {
      const historyEntry = { provider, title, preview: source.preview };
      showGame({ reference: source.reference, title, historyEntry, difficulty });
      return;
    }
    if (source.kind !== "FullAudio" && !(preview && accepted)) {
      pending = source;
      return;
    }
    const url = source.mediaUrl ? parseTrackLink(source.mediaUrl) : null;
    let decoded = await decodeTrack({ file: demo ? null : file, url, demo, keepAudio: intent === "game" }, signal, update);
    signal.throwIfAborted();
    // Cross-origin playback can still work when the browser cannot decode the bytes.
    if (decoded.reference) {
      pending = forIntent(playerOnly(decoded.reference, source, preview), intent);
      return;
    }
    if (intent === "save") {
      const basename = file?.name || url?.pathname.split("/").pop() || "Pulsewake";
      const filename = (title || basename.replace(/\.[a-z0-9]{1,5}$/i, "")) + (preview ? " (preview)" : "");
      const saving = exportMp3(decoded.buffer, { filename, signal,
        onProgress: fraction => update(t("Подготовка MP3 · ", "Encoding MP3 · ") + Math.round(fraction * 100) + "%"),
        onTransfer: (fraction, retry) => {
          const button = item("retry-transfer");
          if (retry || button.onclick) {
            button.hidden = !retry;
            button.onclick = retry ?? null;
          }
          update(transferLabel(fraction, retry));
        }
      });
      decoded = null;
      await saving;
      signal.throwIfAborted();
      item("import-result").textContent = t("MP3 готов", "MP3 ready") + " · " + filename + ".mp3";
    } else {
      const track = await chartTrack(decoded, difficulty, signal, update);
      signal.throwIfAborted();
      const pathName = url?.pathname.split("/").filter(Boolean).pop();
      let fallback = file?.name || pathName || url?.hostname || "Pulsewake";
      try { fallback = decodeURIComponent(fallback); } catch { /* Keep the supplied filename. */ }
      const historyEntry = demo ? { kind: "demo", key: "demo", title: "Neon Pulse" }
        : { kind: "audio", key: "audio:" + track.paletteId, title: title || fallback,
            filename: file?.name || fallback, preview, provider };
      if (historyEntry.kind === "audio" && track.pulseChart) historyEntry.chartVersion = 3;
      showGame({ ...track, title: historyEntry.title, historyEntry }, Boolean(file && !demo));
    }
  } catch (error) {
    if (!signal.aborted && error.name !== "AbortError") {
      if (file && !demo && error.name === "NotReadableError") {
        // Keep the draft, but let the picker deliver a fresh File for the same path.
        trackFile.value = "";
        lobbyMusic.stopPreview();
        fileTag.setAttribute("data-unavailable", "");
        replaceFile.setAttribute("aria-describedby", "file-error");
        retryFile = true;
      } else {
        failure = intent === "save" || error.name === "RangeError" || error.name === "OutOfMemoryError"
          ? exportErrorMessage(error) : error.message || "Не удалось сгенерировать уровень.";
      }
    }
  } finally {
    if (job === controller) {
      job = null;
      setBusy(false);
      // Restore the action buttons before scrolling the error into view.
      if (failure) setError(failure, !!value && !file);
      if (retryFile) replaceFile.focus();
      if (item("import-result").textContent) item("import-result").scrollIntoView({ block: "nearest" });
      if (pending) {
        returnFocus.focus({ preventScroll: true });
        showSourceChoice(pending, intent, next => generate(false, intent, next));
      }
    }
  }
}

async function replaySaved(entry, signal, button) {
  let track;
  if (entry.kind === "map") {
    const map = catalog.find(map => map.id === entry.map);
    track = await loadMap(map, signal);
    if (map.difficulty !== entry.difficulty) {
      const { buffer, duration, paletteId } = track;
      track = await chartTrack({ buffer, duration, paletteId, songId: map.id + "-remix-v2" }, entry.difficulty, signal, () => {});
    }
  } else if (entry.kind === "stream") {
    track = { reference: entry.reference, difficulty: entry.difficulty };
  } else {
    const blob = entry.kind === "demo" ? null : await readPlayedAudio(entry.key);
    signal.throwIfAborted();
    if (!blob && entry.kind !== "demo") throw new Error("missing library audio");
    const file = blob && new File([blob], entry.filename || entry.title, { type: blob.type });
    const decoded = await decodeTrack({ file, demo: entry.kind === "demo" }, signal, () => {});
    track = await chartTrack(decoded, entry.difficulty, signal, () => {});
  }
  signal.throwIfAborted();
  returnFocus = button;
  showGame({ ...track, title: entry.title, historyEntry: entry });
}

function showGame(track, keepFilePreview = false) {
  item("result-board").dataset.map = track.id || "";
  item("result-board").hidden = !track.id;
  lobbyMusic.setInLobby(false, keepFilePreview);
  history.pushState({ rhythmGame: true }, "", "#play");
  document.body.classList.add("playing-view");
  home.hidden = true;
  const mobile = matchMedia("(pointer: coarse)").matches || navigator.userAgentData?.mobile ||
    (navigator.maxTouchPoints > 0 && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  gameScreen.classList.toggle("mobile-play", Boolean(mobile));
  gameScreen.hidden = false;
  window.scrollTo(0, 0);
  game.open(track);
}

function showHome() {
  if (gameScreen.hidden) return;
  game.close();
  item("fullscreen-notice").hidden = true;
  if (gameScreen.classList.contains("mobile-play")) {
    try { screen.orientation?.unlock?.(); } catch { /* Some browsers disallow unlocking. */ }
  }
  // Controls outside the fullscreen element remain inert until the exit completes.
  const exiting = document.fullscreenElement === gameScreen ? document.exitFullscreen().catch(() => {}) : null;
  gameScreen.hidden = true;
  home.hidden = false;
  document.dispatchEvent(new Event("pulsewake-menu"));
  document.body.classList.remove("playing-view");
  lobbyMusic.setInLobby(true);
  const focusOnReturn = () => {
    const retry = item("library-retry");
    if (retry.getClientRects().length) {
      retry.focus({ preventScroll: true });
      item("library-recovery").scrollIntoView({ block: "nearest" });
    } else returnFocus.focus();
  };
  if (!exiting) focusOnReturn();
  else exiting.then(() => requestAnimationFrame(() => {
    if (gameScreen.hidden && (document.activeElement === document.body || gameScreen.contains(document.activeElement))) {
      focusOnReturn();
    }
  }));
}

function exitGame() {
  showHome();
  if (history.state?.rhythmGame) history.back();
}

const exitDialog = item("exit-dialog");
function requestGameExit() {
  if (game.phase === "starting" || game.phase === "playing") {
    game.pause();
    // A pause at the end of the song can produce the result screen.
    if (game.phase === "finished" || game.phase === "failed") return;
  } else if (game.phase !== "paused") {
    exitGame();
    return;
  }
  exitDialog.showModal();
}

item("confirm-exit").onclick = () => {
  exitDialog.close();
  exitGame();
};
item("back-button").addEventListener("click", requestGameExit);
item("result-back").addEventListener("click", exitGame);
item("pause-exit").onclick = requestGameExit;
window.addEventListener("popstate", () => {
  if (location.hash === "#play" && gameScreen.hidden) {
    history.replaceState(null, "", location.pathname + location.search + homeHash);
  } else if (location.hash !== "#play" && !gameScreen.hidden) {
    // Back already traversed to the menu entry. Restore #play while the track is open.
    if (handleGameBack()) history.pushState({ rhythmGame: true }, "", "#play");
    else showHome();
  }
});

const guide = item("help-dialog");
const lessonButton = item("help-practice");
let lessonLoad;
guide.addEventListener("close", () => {
  lessonLoad?.abort();
  lessonLoad = null;
  lessonButton.disabled = false;
});
lessonButton.onclick = async () => {
  if (lessonLoad || job || !gameScreen.hidden) return;
  const controller = lessonLoad = new AbortController();
  lessonButton.disabled = true;
  item("help-error").hidden = true;
  try {
    const original = await loadMap(catalog.find(map => map.id === "glass-ferry"), controller.signal);
    if (!guide.open || document.hidden || nativePaused || !gameScreen.hidden) return;
    guide.close();
    returnFocus = item("help-button");
    showGame(original);
    game.startPractice();
  } catch {
    if (!controller.signal.aborted) item("help-error").hidden = false;
  } finally {
    if (lessonLoad === controller) {
      lessonLoad = null;
      lessonButton.disabled = false;
    }
  }
};

item("help-button").addEventListener("click", () => {
  item("help-error").hidden = true;
  lessonButton.hidden = Boolean(job) || document.body.dataset.menu !== "title";
  guide.querySelector("details").open = false;
  lobbyMusic.stopPreview();
  game.pause(false);
  guide.showModal();
  guide.scrollTop = 0;
});

const installButton = item("install-button");
const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
item("safari-steps").hidden = !appleMobile;
item("install-iphone").hidden = appleMobile || /Android/.test(navigator.userAgent);
item("install-android").hidden = appleMobile;
if (appleMobile) installButton.querySelector("use").setAttribute("href", "#i-add-home");
function labelInstall() {
  if (appleMobile) {
    installButton.querySelector("span").textContent = t("На экран Домой", "Add to Home Screen");
    item("install-title").textContent = t("Pulsewake в Safari", "Pulsewake in Safari");
  } else {
    installButton.setAttribute("aria-label", t("Установить приложение"));
  }
}
labelInstall();
document.addEventListener("languagechange", labelInstall);
const standalone = nativeApp || matchMedia("(display-mode: standalone)").matches || navigator.standalone;
let installPrompt = null;
installButton.hidden = Boolean(standalone);

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => {
  installButton.hidden = true;
  installPrompt = null;
});
installButton.addEventListener("click", async () => {
  game.pause(false);
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      if ((await prompt.userChoice).outcome === "accepted") installButton.hidden = true;
      return;
    } catch { /* The browser still supports installation through its menu. */ }
  }
  item("install-dialog").showModal();
  item("install-dialog").scrollTop = 0;
});

if (!nativeApp && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
  if (standalone) {
    // The Home Screen app can have its own storage. Ask its controlling worker
    // about this install only, without downloading or decoding any audio.
    const status = item("offline-status");
    let pending;
    function showOffline(ready) {
      status.dataset.ready = String(ready);
      status.textContent = ready ? t("Встроенные треки офлайн", "Built-in tracks offline")
        : t("Офлайн пока недоступен", "Offline not ready");
    }
    function checkOffline() {
      if (!item("settings-dialog").open) return;
      pending?.();
      status.hidden = false;
      const worker = navigator.serviceWorker.controller;
      if (!worker) return showOffline(false);
      status.textContent = t("Проверяем…", "Checking…");
      const channel = new MessageChannel();
      const timeout = setTimeout(() => finish(false), 2500);
      function finish(ready) {
        clearTimeout(timeout);
        channel.port1.close();
        pending = null;
        showOffline(ready);
      }
      pending = () => finish(false);
      channel.port1.onmessage = event => finish(event.data === true);
      try { worker.postMessage("pulsewake-offline", [channel.port2]); }
      catch { finish(false); }
    }
    for (const id of ["settings-button", "pause-settings"]) item(id).addEventListener("click", checkOffline);
    document.addEventListener("languagechange", checkOffline);
    navigator.serviceWorker.addEventListener("controllerchange", checkOffline);
  }
}


const libraryBack = bindLibrary(track => {
  returnFocus = item("play-map");
  showGame(track);
}, exitGame, lobbyMusic);

const levelDialog = item("defeat-level");
let rebuilding;
item("defeat-home").onclick = () => { exitGame(); libraryBack(); };
function chooseDifficulty() {
  if (!["failed", "ready"].includes(game.phase) || rebuilding) return;
  const track = game.track;
  const map = catalog.find(song => song.id === (track.id || track.historyEntry?.map));
  const ranking = item("level-ranking");
  ranking.hidden = !map;
  if (map) {
    ranking.textContent = t("Авторская карта и рейтинг только на ", "Original chart and leaderboard only on ") +
      map.difficulty + "★. " + t("Для других уровней игра создаст карту.", "Other levels use generated charts.");
  }
  item("new-difficulty").value = String(track.difficulty);
  item("retry-level").textContent = game.phase === "ready" ? t("Применить", "Apply") : t("Играть", "Play");
  item("defeat-level-status").textContent = "";
  levelDialog.showModal();
}
item("defeat-level-button").onclick = chooseDifficulty;
item("ready-level").onclick = chooseDifficulty;
levelDialog.addEventListener("close", () => { if (!levelDialog.open) rebuilding?.abort(); });
item("retry-level").onclick = async () => {
  if (!levelDialog.open || !["failed", "ready"].includes(game.phase) || rebuilding) return;
  const restart = game.phase === "failed";
  const controller = rebuilding = new AbortController();
  const { signal } = controller;
  const current = game.track;
  const level = Number(item("new-difficulty").value);
  const button = item("retry-level");
  button.disabled = true;
  item("new-difficulty").disabled = true;
  try {
    if (level !== current.difficulty) {
      if (current.reference) {
        current.difficulty = level;
        game.settings = difficulties[level];
        game.recordedPlay = false;
      } else {
        const map = catalog.find(map => map.id === (current.id || current.historyEntry?.map));
        const entry = map ? { key: "map:" + map.id, kind: "map", map: map.id, title: map.title } : current.historyEntry;
        const decoded = { buffer: current.buffer, duration: current.duration, paletteId: current.paletteId,
          originalAudio: current.originalAudio, songId: map ? map.id + "-remix-v2" : current.originalChart?.songId ?? current.songId };
        let next;
        if (map && level === map.difficulty) next = { ...map, buffer: current.buffer, duration: current.duration, paletteId: map.id, songId: map.id + "-v2" };
        else next = await chartTrack(decoded, level, signal, message => { item("defeat-level-status").textContent = t(message); });
        signal.throwIfAborted();
        if (current !== game.track || !levelDialog.open) return;
        game.close();
        item("result-board").dataset.map = next.id || "";
        game.open({ ...next, title: current.title, historyEntry: entry });
      }
    }
    if (current === game.track || game.phase === "ready") {
      rebuilding = null;
      levelDialog.close();
      if (restart) await game.start(true);
      else item("start-button").focus({ preventScroll: true });
    }
  } catch (error) {
    if (!signal.aborted) item("defeat-level-status").textContent = error instanceof RangeError ? exportErrorMessage(error)
      : t("Не удалось подготовить карту.", "Could not prepare the chart.");
  } finally {
    if (rebuilding === controller) rebuilding = null;
    item("new-difficulty").disabled = false;
    button.disabled = false;
  }
};

function handleGameBack() {
  const dialog = Array.from(document.querySelectorAll("dialog[open]")).pop();
  if (dialog) dialog.close();
  else if (game.phase === "starting" || game.phase === "playing") game.pause();
  else if (game.phase === "paused") requestGameExit();
  else return false;
  return true;
}

window.pulsewakeBack = () => {
  if (handleGameBack()) return true;
  if (!gameScreen.hidden) {
    exitGame();
    return true;
  }
  if (job) { cancelJob(); return true; }
  return libraryBack();
};

if (nativeApp) {
  window.addEventListener("pulsewake-pause", () => {
    nativePaused = true;
    game.pause(false);
    game.stream?.player?.pause();
    if (item("timing-dialog").open) item("timing-dialog").close();
    lobbyMusic.setInLobby(false);
  });
  window.addEventListener("pulsewake-resume", () => {
    nativePaused = false;
    if (gameScreen.hidden && !item("timing-dialog").open) lobbyMusic.setInLobby(true);
  });
}
