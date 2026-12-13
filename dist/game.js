import { FrameIntervals } from "./core/frame-intervals.js?v=1";
import { InputTimingLog } from "./core/input-timing.js?v=1";
import { StreamClock } from "./core/stream-clock.js?v=3";
import { RunState } from "./core/run-state.js?v=2";
import { preferences } from "./settings.js?v=52";
import { formatNumber, t } from "./i18n.js?v=51";
import { StreamLevel, tempoChart } from "./stream-level.js?v=63";
import { catalog } from "./catalog.js?v=22";
import { difficulties, maxDuration } from "./audio.js?v=63";
import { gesturePractice, reviewPractice } from "./practice.js?v=52";
import { GameField, laneAt } from "./game-field.js?v=50";
import { HitSounds } from "./sound.js?v=52";
import { audibleTime, timingOffset } from "./timing.js?v=51";
import { finishRecord, readBest } from "./records.js?v=22";
const releaseLead = .055;
const slideTick = .18;
const slideLaneTolerance = .59;
const feedbackDuration = 560;
const keyLanes = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 };
// Match the millisecond precision shown on the field for both signs.
const hitOffsetMs = deltaSec => Math.sign(deltaSec) * Math.round(Math.abs(deltaSec) * 1000);
const percent = value => Math.round(value * 100) + "%";
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const item = id => document.getElementById(id);
const comboTiers = [null,
  { scale: .08, color: "#c8ffed", duration: 270 },
  { scale: .12, color: "#b7f9ff", duration: 370 },
  { scale: .16, color: "#ffde9e", duration: 520 },
  { scale: .20, color: "#ffdcff", duration: 720 }
];

function comboTier(combo) {
  if (!combo) return 0;
  if (combo % 100 === 0) return 4;
  if (combo % 50 === 0) return 3;
  if (combo % 25 === 0) return 2;
  return combo % 10 === 0 ? 1 : 0;
}

function formatDuration(duration) {
  const seconds = Math.round(duration);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

// The library keeps one audio blob. Old entries and their best scores always
// open on the original chart. The selection is saved only when play starts.
function selectAudioChart(track) {
  if (!track.pulseChart || track.historyEntry?.kind !== "audio") return track;
  const original = track.originalChart ?? { notes: track.notes, songId: track.songId };
  const usePulse = track.historyEntry.chartVersion === 3;
  return {
    ...track,
    originalChart: original,
    notes: usePulse ? track.pulseChart.notes : original.notes,
    songId: usePulse ? track.paletteId + "-pulse-v3" : original.songId
  };
}

function showChartIntro(track, level) {
  const entry = track.historyEntry;
  const map = catalog.find(song => song.id === (track.id || entry?.map));
  const cover = item("ready-cover");
  cover.hidden = false;
  cover.src = "./assets/covers/" + (map?.id || "neon-pulse") + ".webp";

  let source = entry?.provider ? t(entry.provider) : t("Аудиофайл", "Audio file");
  if (map) source = track.id ? t("Авторская карта", "Original chart") : t("Автокарта", "Generated chart");
  else if (entry?.kind === "demo") source = t("Демо", "Demo");
  if (entry?.preview) source += t(" · Фрагмент", " · Preview");
  const duration = formatDuration(track.duration);
  const pulse = track.originalChart && entry.chartVersion === 3;
  const tempo = map ? map.bpm + " BPM" : pulse && track.pulseChart.bpm ? "≈" + track.pulseChart.bpm + " BPM" : "";
  if (track.originalChart) {
    item("chart-variant").textContent = pulse ? t("Прежняя карта", "Original chart") : t("По ударам", "Follow the beat");
  }
  item("ready-source").textContent = [source, tempo, duration].filter(Boolean).join("  ·  ");
  item("ready-title").textContent = track.title || entry?.title || t("Уровень готов");
  item("ready-title").title = item("ready-title").textContent;
  const button = item("ready-level");
  button.textContent = level;
  button.setAttribute("aria-label", t("Изменить сложность", "Change difficulty") + " · " + level);
  item("ready-description").textContent = t("Ноты", "Notes") + " " + formatNumber(track.notes.length);

  let holds = 0, slides = 0, chords = 0;
  for (const [i, note] of track.notes.entries()) {
    if (note.time === track.notes[i - 1]?.time) chords++;
    if (!note.path) continue;
    if (note.path.some(point => point.lane !== note.lane)) slides++;
    else holds++;
  }
  item("ready-holds").textContent = formatNumber(holds);
  item("ready-slides").textContent = formatNumber(slides);
  item("ready-chords").textContent = formatNumber(chords);
}

export class RhythmGame {
  constructor(onStart, onPlayed) {
    this.onPlayed = onPlayed;
    this.onStart = onStart;
    this.timingOffset = timingOffset();
    this.phase = "idle";
    this.stage = item("stage");
    this.streamWait = item("stream-wait");
    this.waitSince = null;
    this.practiceHint = item("practice-hint");
    this.practiceFinger = item("practice-finger");
    this.progressBar = item("game-progress");
    this.healthMeter = item("health-meter");
    this.healthFill = item("health-fill");
    this.field = new GameField(item("chart-canvas"), this.stage);
    this.pointers = new Map();
    this.keys = new Set();
    this.buttons = Array.from(document.querySelectorAll(".lane-control"));
    this.context = null;
    this.source = null;
    this.animation = 0;
    this.tick = this.tick.bind(this);
    this.resize = this.resize.bind(this);

    new ResizeObserver(this.resize).observe(this.stage);
    window.addEventListener("resize", this.resize);
    item("start-button").addEventListener("click", () => this.start());
    item("replay-button").addEventListener("click", () => this.start());
    item("restart-button").addEventListener("click", () => { if (this.phase === "paused") this.start(true); });
    item("chart-variant").addEventListener("click", () => {
      if (this.phase !== "ready" || !this.track.originalChart) return;
      const entry = this.track.historyEntry;
      this.open({ ...this.track, historyEntry: { ...entry, chartVersion: entry.chartVersion === 3 ? 2 : 3 } });
      item("chart-variant").focus({ preventScroll: true });
    });
    item("practice-button").addEventListener("click", () => {
      if ((this.phase === "paused" || this.phase === "ready") && this.track.practiceSource) this.open(this.track.practiceSource);
      else this.startPractice();
    });
    item("practice-track").addEventListener("click", () => {
      if (this.track?.practiceSource && this.phase === "finished") this.open(this.track.practiceSource);
    });
    item("pause-button").addEventListener("click", () => this.pause());
    const frameDialog = item("frame-report-dialog");
    for (const id of ["ready-frames", "result-frames"]) {
      item(id).onclick = () => {
        item("frame-report-data").value = this.frameReportText();
        item("frame-copy-status").textContent = "";
        frameDialog.showModal();
      };
    }
    item("copy-frame-report").onclick = async () => {
      const data = item("frame-report-data");
      try {
        await navigator.clipboard.writeText(data.value);
        item("frame-copy-status").textContent = t("Скопировано", "Copied");
      } catch {
        if (!frameDialog.open) return;
        data.focus();
        data.select();
        item("frame-copy-status").textContent = t("Выделенный отчёт можно скопировать вручную.", "Copy the selected report manually.");
      }
    };
    frameDialog.addEventListener("close", () => {
      item("frame-report-data").value = "";
      item("frame-copy-status").textContent = "";
    });
    const diagnostics = item("input-timing-dialog");
    for (const id of ["ready-frames-input", "result-frames-input"]) {
      item(id).addEventListener("click", () => {
        const report = this.inputTiming?.report();
        if (!report) return;
        item("input-timing-data").value = report.csv;
        item("input-timing-summary").textContent = report.count
          ? t("Событие → обработчик", "Event → handler") + " (n=" + report.count + ") · P50 " +
            report.p50.toFixed(1) + " / P95 " + report.p95.toFixed(1) + t(" мс", " ms")
          : t("Нет сопоставимых временных меток.", "No comparable event timestamps.");
        diagnostics.showModal();
      });
    }
    diagnostics.addEventListener("close", () => { item("input-timing-data").value = ""; });
    const controls = item("lane-controls");
    controls.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.listeningForInput()) return;
      const handlerMs = preferences.frameStats ? performance.now() : null;
      event.preventDefault();
      const position = this.field.lanePosition(event.clientX, event.clientY);
      const lane = clamp(Math.round(position), 0, 3);
      this.pointers.set(event.pointerId, position);
      try { controls.setPointerCapture(event.pointerId); } catch { /* Input is also tracked on the document. */ }
      this.lightPads();
      this.press(lane, true, event, handlerMs);
    });
    document.addEventListener("pointermove", event => {
      if (!this.pointers.has(event.pointerId)) return;
      if (event.pointerType === "mouse" && !(event.buttons & 1)) {
        this.releasePointer(event, true);
        return;
      }
      this.pointers.set(event.pointerId, this.field.lanePosition(event.clientX, event.clientY));
      this.lightPads();
      const time = this.slide ? this.inputChartTime() : null;
      if (time !== null) this.updateSlide(time);
    });
    document.addEventListener("pointerup", event => this.releasePointer(event, false));
    document.addEventListener("pointercancel", event => this.releasePointer(event, true));
    this.buttons.forEach((button, lane) => button.addEventListener("click", event => {
      if (event.detail === 0 && this.listeningForInput()) this.press(lane, false, event, preferences.frameStats ? performance.now() : null);
    }));

    document.addEventListener("keydown", event => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === "Escape" && ["starting", "playing"].includes(this.phase)) {
        event.preventDefault();
        this.pause();
      }
      if (event.code in keyLanes && this.listeningForInput()) {
        const handlerMs = preferences.frameStats ? performance.now() : null;
        event.preventDefault();
        const lane = keyLanes[event.code];
        this.keys.add(lane);
        this.lightPads();
        this.press(lane, true, event, handlerMs);
      }
    });
    document.addEventListener("keyup", event => {
      const lane = keyLanes[event.code];
      if (!this.keys.has(lane)) return;
      const time = this.slide ? this.inputChartTime() : null;
      if (time !== null) this.releaseSlideInput(time, lane);
      this.keys.delete(lane);
      if (time !== null) this.updateSlide(time);
      this.lightPads();
    });
    window.addEventListener("blur", () => {
      setTimeout(() => {
        if (!document.hasFocus() && !item("player-host").contains(document.activeElement)) this.pause(false);
      }, 0);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pause(false);
    });
  }

  startPractice() {
    if (this.phase !== "ready" || this.track.id !== "glass-ferry") return;
    this.open(gesturePractice(this.track));
    this.start();
  }

  listeningForInput() {
    return this.phase === "playing";
  }

  open(track) {
    track = selectAudioChart(track);
    this.stage.parentElement.classList.remove("run-failed");
    this.recordedPlay = false;
    document.querySelector(".game-layout").classList.toggle("with-player", Boolean(track.reference));
    if (track.reference) Object.assign(track, { notes: [], duration: 0, paletteId: track.reference.url });
    this.track = track;
    this.settings = difficulties[track.difficulty];
    this.field.setTrack(track);
    item("game").style.setProperty("--track-accent", this.field.palette.accent);
    item("game").style.setProperty("--track-secondary", this.field.palette.lanes[2]);
    this.slideCount = track.notes.filter(note => note.path).length;
    this.reset();
    this.showReady(false);
    this.resize();
    if (track.reference) this.connectStream();
    else item("start-button").focus({ preventScroll: true });
  }

  async connectStream() {
    const track = this.track;
    this.stream?.close();
    const stream = this.stream = new StreamLevel(track.reference, track.historyEntry);
    const button = item("start-button");
    button.disabled = true;
    item("play-error").hidden = true;
    item("ready-title").textContent = t(track.reference.provider);
    item("ready-description").textContent = t("Подключаем плеер…");
    try {
      await stream.connect();
      this.applyPreferences();
      if (this.stream !== stream) return;
      this.showReady(false);
    } catch (error) {
      if (this.stream !== stream) return;
      stream.close();
      this.stream = null;
      item("ready-description").textContent = t("Не удалось открыть трек");
      item("play-error").textContent = t(error.message || "Проверь ссылку на трек.");
      item("play-error").hidden = false;
      button.querySelector("span").textContent = t("Попробовать ещё раз");
    } finally {
      if (track === this.track) button.disabled = false;
    }
  }

  close() {
    this.pendingStart?.controller.abort();
    this.pendingStart = null;
    this.stopAudio();
    this.stream?.close();
    this.stream = null;
    this.phase = "idle";
    item("start-button").disabled = false;
    item("replay-button").disabled = false;
    this.comboAnimation?.cancel();
    this.clearInputs();
    this.setVideoBackdrop(false);
    this.track = null;
    this.notes = [];
  }

  reset() {
    this.notes = this.track.notes.map(note => ({ ...note, judged: false }));
    this.missCursor = 0;
    this.recentMisses = [-Infinity, -Infinity, -Infinity, -Infinity];
    this.lateTapUsed = [false, false, false, false];
    this.displayProgress = -1;
    this.run = new RunState(this.notes, this.track.difficulty);
    this.earlyHits = 0;
    this.lateHits = 0;
    this.frameSamples = [];
    this.bufferCount = 0;
    this.bufferMs = 0;
    this.stallCount = 0;
    this.stallMs = 0;
    this.interruption = null;
    this.lastSample = null;
    this.inputTiming = null;
    this.healthMeter.classList.add("reset-health");
    this.renderHealth();
    this.offset = 0;
    this.feedbackUntil = 0;
    this.clearInputs();
    this.field.reset();
    this.clearFeedback();
    this.updateScores();
    this.updateProgress(0);
  }

  // Indexed videos can be ready to play before the iframe reports a length.
  // Refresh only the label. Never delay Start or poll while playing.
  showPlayerDuration(stream, label, delay = 150) {
    if (stream !== this.stream || this.phase !== "ready") return;
    const duration = stream.player.read().duration;
    const known = Number.isFinite(duration) && duration > 0;
    item("ready-source").textContent = label + " · " + (known ? formatDuration(duration)
      : t("Длительность пока неизвестна", "Duration not yet known"));
    if (!known && delay <= 2400) {
      setTimeout(() => this.showPlayerDuration(stream, label, delay * 2), delay);
    }
  }

  showReady(paused, focus = true) {
    this.stage.parentElement.classList.remove("run-failed");
    this.phase = paused ? "paused" : "ready";
    this.setVideoBackdrop(false);
    item("pause-actions").hidden = !paused;
    item("pause-button").disabled = true;
    item("countdown").hidden = true;
    item("stage-overlay").hidden = false;
    item("combo").hidden = true;
    item("results-screen").hidden = true;
    item("ready-screen").hidden = false;
    item("play-error").hidden = true;
    item("ready-title").removeAttribute("title");
    item("ready-title").textContent = t(paused ? "Пауза" : "Уровень готов");
    const intro = !paused && !this.track.reference && !this.track.practiceSource;
    item("ready-screen").classList.toggle("chart-intro", intro);
    for (const id of ["ready-art", "ready-source", "ready-gestures", "ready-level"]) item(id).hidden = !intro;
    const level = this.settings.stars + " · " + t(this.settings.name);
    if (intro) showChartIntro(this.track, level);
    else if (this.track.reference && !paused) {
      const provider = this.track.reference.provider;
      const title = this.stream?.player?.title?.() || this.track.title || this.track.historyEntry?.title;
      const display = provider === "YouTube" && title
        ? title.replace(/\s*[(\[]official (?:music )?(?:video|audio|lyric video|visualizer)(?: HD)?[)\]]\s*$/i, "").trim() : title;
      item("ready-title").textContent = display || title || t(provider);
      if (title) item("ready-title").title = title;
      const entry = this.track.historyEntry;
      const source = entry?.provider || provider;
      const label = [title || source !== provider ? t(source) : "",
        entry?.preview ? t("Фрагмент", "Preview") : t("Плеер", "Player")].filter(Boolean).join(" · ");
      item("ready-description").textContent = level;
      item("ready-source").hidden = !this.stream?.player;
      if (this.stream?.player) this.showPlayerDuration(this.stream, label);
    } else {
      item("ready-description").textContent = level + " · " + t("Ноты", "Notes") + " " + formatNumber(this.notes.length);
    }
    if (paused && this.interruption) {
      item("ready-title").textContent = this.interruption === "stalled"
        ? t("Видео остановилось", "Video stalled") : t("Долгая загрузка", "Still buffering");
      item("ready-description").textContent = t("Пауза", "Paused") + " · " + t(this.track.reference.provider) + " · " + formatDuration(Math.floor(this.offset));
    }
    item("tempo-controls").hidden = paused;
    item("ready-hint").hidden = paused || !this.slideCount;
    item("resume-hint").hidden = !paused || !this.slide;
    item("practice-options").hidden = !this.track.practiceSource;
    this.currentPracticeCue = null;
    this.practiceHint.hidden = true;
    if (this.track.practiceSource) item(paused ? "ready-description" : "ready-title").textContent = t("Тренировка жестов", "Gesture practice");
    item("chart-variant").hidden = !intro || !this.track.originalChart;
    const practiceButton = item("practice-button");
    practiceButton.hidden = !this.track.practiceSource && (paused || this.track.id !== "glass-ferry");
    practiceButton.textContent = this.track.practiceSource ? t("К треку Glass Ferry", "Back to Glass Ferry") : t("Пройти тренировку", "Practice gestures");
    item("start-button").querySelector("span").textContent = t(paused ? "Продолжить" : "Начать игру");
    const best = paused || !this.track.songId ? null : readBest(this.track);
    const record = item("ready-record");
    record.hidden = !best;
    record.textContent = best ? t("Твой рекорд ", "Personal best ") + formatNumber(best.score) : "";
    this.showFrameStats("ready-frames", paused);
    if (focus) item("start-button").focus({ preventScroll: true });
  }

  makeContext() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    this.context = new Audio();
    this.musicGain = this.context.createGain();
    this.musicGain.connect(this.context.destination);
    this.hitSounds = new HitSounds(this.context);
    this.applyPreferences();
    this.context.addEventListener("statechange", () => {
      if (this.context.state === "interrupted" || this.context.state === "suspended") this.pause(false);
    });
    return this.context;
  }

  applyPreferences() {
    if (this.musicGain) this.musicGain.gain.value = preferences.music / 100;
    if (this.hitSounds) this.hitSounds.output.gain.value = preferences.hits / 100;
    this.stream?.player?.setVolume?.(preferences.music / 100);
    this.field.setEffectsMode(preferences.effects);
    if (!preferences.frameStats) {
      this.inputTiming = null;
      this.lastSample = null;
    }
    if (this.phase === "paused") this.showFrameStats("ready-frames", true);
  }

  setVideoBackdrop(active) {
    const enabled = Boolean(active && this.track?.reference?.provider === "YouTube");
    this.stage.parentElement.classList.toggle("video-backdrop", enabled);
    const panel = item("player-panel");
    if (enabled) this.field.fitVideoBackdrop();
    panel.inert = enabled;
    if (enabled) panel.setAttribute("aria-hidden", "true");
    else panel.removeAttribute("aria-hidden");
  }

  async start(restart = false) {
    const previous = this.phase;
    if (!["ready", "paused", "finished", "failed"].includes(previous)) return;
    if (this.track.reference && !this.stream?.player) {
      if (!item("start-button").disabled) await this.connectStream();
      return;
    }
    const controller = new AbortController();
    const resuming = previous === "paused" && !restart;
    this.pendingStart = { controller, resuming };
    this.phase = "starting";
    this.stage.parentElement.classList.remove("run-failed");
    const track = this.track;
    item("start-button").disabled = true;
    item("replay-button").disabled = true;
    item("play-error").hidden = true;
    try {
      if (!resuming) this.reset();
      const bpm = this.stream ? this.stream.tempo.valueAsNumber : track.bpm;
      if (this.stream && !this.stream.tempo.checkValidity()) throw Error("Введи темп от 40 до 240 BPM.");
      this.stream?.player.pause();
      const ctx = this.context || this.makeContext();
      const audioReady = ctx.resume();
      this.onStart?.();
      item("pause-actions").hidden = true;
      await audioReady;
      controller.signal.throwIfAborted();
      this.setVideoBackdrop(true);
      item("stage-overlay").hidden = true;
      item("results-screen").hidden = true;
      item("pause-button").disabled = false;
      item("combo").hidden = true;
      this.draw(resuming ? this.offset : 0);
      // Build while the clip is paused. Some players only report the real
      // length after play(), so the first live sample still has the final say.
      const duration = !resuming && track.reference?.provider === "YouTube" ? this.stream.player.read().duration : 0;
      const phase = this.stream?.phase;
      const beats = this.stream?.beats;
      const prepared = duration >= 2 && duration <= maxDuration
        ? tempoChart(track.reference, track.difficulty, duration, bpm, phase, beats) : null;
      await this.countBeforePlay(ctx, bpm, resuming ? 2 : 4, controller.signal);
      controller.signal.throwIfAborted();
      if (this.stream) {
        item("stage-overlay").hidden = false;
        item("tempo-controls").hidden = true;
        item("ready-screen").hidden = false;
        item("ready-description").textContent = t("Запускаем трек…", "Starting track…");
        const clock = await this.stream.play(resuming ? this.offset : 0, resuming, controller.signal);
        if (controller.signal.aborted) return;
        if (!resuming) {
          Object.assign(track, prepared?.duration === clock.duration ? prepared
            : tempoChart(track.reference, track.difficulty, clock.duration, bpm, phase, beats));
          this.field.setTrack(track);
          this.slideCount = track.notes.filter(note => note.path).length;
          this.reset();
        }
        this.streamClock = new StreamClock(Math.max(this.offset, clock.time), performance.now());
        this.phase = "playing";
        this.setVideoBackdrop(true);
        item("tempo-controls").hidden = true;
        item("combo").hidden = !this.run.combo;
      } else {
        this.sourceStart = ctx.currentTime;
        this.source = ctx.createBufferSource();
        this.source.buffer = track.buffer;
        this.source.connect(this.musicGain);
        this.source.start(this.sourceStart, this.offset);
        this.phase = "playing";
        item("combo").hidden = !this.run.combo;
      }
      item("stage-overlay").hidden = true;
      item("pause-button").disabled = false;
      item("pause-button").focus({ preventScroll: true });
      if (document.hidden) this.pause(false);
      else { this.lastSample = null; this.tick(); }
    } catch (cause) {
      if (!controller.signal.aborted) {
        this.stopAudio();
        this.showReady(resuming, false);
        const error = item("play-error");
        error.textContent = t(this.stream && cause.message ? cause.message : "Звук не запустился. Нажми кнопку ещё раз или открой игру в браузере.");
        error.hidden = false;
      }
    } finally {
      if (!controller.signal.aborted) {
        this.pendingStart = null;
        item("start-button").disabled = false;
        item("replay-button").disabled = false;
      }
    }
  }

  countBeforePlay(context, bpm, beats, signal) {
    const label = item("countdown");
    const period = 60000 / (bpm >= 40 && bpm <= 240 ? bpm : 120);
    label.hidden = false;
    return new Promise((resolve, reject) => {
      let frame, deadline = 0, cue;
      const finish = () => {
        cancelAnimationFrame(frame);
        label.hidden = true;
        signal.removeEventListener("abort", abort);
      };
      const abort = () => {
        finish();
        cue?.stop();
        reject(signal.reason);
      };
      const step = now => {
        if (now >= deadline) {
          if (!beats) { finish(); resolve(); return; }
          label.textContent = String(beats--);
          cue = this.hitSounds.countBeat(context.currentTime, !deadline);
          deadline = now + period;
        }
        frame = requestAnimationFrame(step);
      };
      signal.addEventListener("abort", abort, { once: true });
      frame = requestAnimationFrame(step);
    });
  }

  endStreamWait() {
    if (this.waitSince === null) return;
    if (preferences.frameStats) {
      const elapsed = Math.max(0, performance.now() - this.waitSince);
      if (this.waitKind === "stalled") {
        this.stallMs += elapsed;
        this.stallCount++;
      } else {
        this.bufferMs += elapsed;
        this.bufferCount++;
      }
    }
    this.waitSince = null;
    this.streamWait.hidden = true;
  }

  stopAudio() {
    this.endStreamWait();
    if (this.animation) cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.stream?.player?.pause();
    if (!this.source) return;
    try { this.source.stop(); } catch { /* The buffer may already have ended. */ }
    this.source.disconnect();
    this.source = null;
  }

  readStreamClock() {
    return this.streamClock.read(this.stream.player.read(), performance.now());
  }

  inputChartTime() {
    if (this.phase !== "playing") return null;
    if (!this.stream) return this.playedTime() - this.timingOffset;
    const clock = this.readStreamClock();
    if (clock.action === "play") return clock.time - this.timingOffset;
    this.run?.clearEmptyTaps();
    return null;
  }

  playedTime() {
    if (this.stream) return this.readStreamClock().time;
    return this.offset + audibleTime(this.context) - this.sourceStart;
  }

  pause(focus = true, time, interruption = null) {
    if (this.phase === "starting") {
      const { controller, resuming } = this.pendingStart;
      controller.abort();
      this.pendingStart = null;
      this.stopAudio();
      this.showReady(resuming, focus);
      item("start-button").disabled = false;
      item("replay-button").disabled = false;
      return;
    }
    if (this.phase !== "playing") {
      this.stream?.player?.pause();
      return;
    }
    if (this.stream && time === undefined) {
      const clock = this.readStreamClock();
      if (clock.action === "finish") { this.finish(); return; }
      time = clock.time;
    }
    time ??= this.playedTime();
    if (time >= this.track.duration + Math.max(0, this.timingOffset)) {
      this.finish();
      return;
    }
    this.interruption = interruption;
    this.offset = clamp(time, this.offset, Math.max(0, this.track.duration - .01));
    if (this.slide) {
      this.slide.holding = false;
      this.slide.resumeUntil = this.offset - this.timingOffset + .28;
      this.slide.offPathSince = null;
      this.slide.supportLanes = 0;
    }
    this.run.clearEmptyTaps();
    this.clearInputs(true);
    this.field.reset();
    this.stopAudio();
    this.clearFeedback();
    this.showReady(true, focus);
    this.draw(this.offset);
  }

  tick(frameTime) {
    if (this.phase !== "playing") return;
    let time;
    if (this.stream) {
      const clock = this.readStreamClock();
      if (clock.action === "finish") { this.finish(); return; }
      if (clock.action === "pause") {
        this.pause(false, clock.time);
        return;
      }
      if (clock.action === "wait") {
        // Do not label brief provider state changes as a visible interruption.
        const now = performance.now();
        if (this.waitSince === null) {
          this.run.clearEmptyTaps();
          this.waitSince = now;
          this.waitKind = clock.reason;
        }
        const elapsed = now - this.waitSince;
        // After a long gap give the player the normal two-beat resume instead
        // of dropping them into a live chart when the connection recovers.
        if (elapsed >= 3000) {
          this.pause(true, clock.time, this.waitKind);
          return;
        }
        if (this.streamWait.hidden && elapsed >= 250) {
          this.streamWait.textContent = this.waitKind === "stalled"
            ? t("Ждём видео…", "Waiting for video…") : t("Буферизация…", "Buffering…");
          this.streamWait.hidden = false;
        }
        this.lastSample = null;
        this.animation = requestAnimationFrame(this.tick);
        return;
      }
      this.endStreamWait();
      time = clock.time;
    } else {
      time = this.playedTime();
    }
    if (preferences.frameStats && Number.isFinite(frameTime)) this.sampleFrame(time, frameTime);
    if (!this.recordedPlay) {
      this.recordedPlay = true;
      if (!this.track.practiceSource) this.onPlayed?.(this.track, this.stream);
    }
    const chartTime = time - this.timingOffset;
    this.updateSlide(chartTime);
    this.markMisses(chartTime);
    if (this.phase === "playing") this.drainHealth(chartTime);
    if (this.phase !== "playing") return;
    this.updateProgress(time);
    if (time >= this.track.duration + Math.max(0, this.timingOffset)) {
      this.finish();
      return;
    }
    if (this.feedbackUntil && performance.now() > this.feedbackUntil) {
      this.clearFeedback();
      this.feedbackUntil = 0;
    }
    this.draw(time);
    this.animation = requestAnimationFrame(this.tick);
  }

  clearInputs(keepSlide = false) {
    this.pointers.clear();
    this.keys.clear();
    if (!keepSlide) this.slide = null;
    this.lightPads();
  }

  lightPads() {
    let pressed = 0;
    for (const lane of this.keys) pressed |= 1 << lane;
    for (const position of this.pointers.values()) pressed |= 1 << clamp(Math.round(position), 0, 3);
    if (this.field.pressedLanes === pressed) return;
    this.field.pressedLanes = pressed;
    this.buttons.forEach((button, lane) => button.classList.toggle("pressed", Boolean(pressed & (1 << lane))));
  }

  press(lane, canHold, event, handlerMs) {
    const time = this.inputChartTime();
    if (event && handlerMs != null) {
      this.inputTiming ??= new InputTimingLog();
      this.inputTiming.record({
        kind: event.type, lane, eventMs: event.timeStamp, handlerMs, sampledMs: performance.now(),
        frameMs: this.lastSample, frameMediaSec: this.lastSample === null ? null : this.frameMediaTime,
        chartSec: time, offsetSec: this.timingOffset,
        recentMissSec: Number.isFinite(this.recentMisses[lane]) ? this.recentMisses[lane] : null
      });
    }
    if (time === null) return;
    const previousSlide = this.slide;
    this.updateSlide(time);
    this.markMisses(time);
    if (this.phase !== "playing") return;
    this.field.illuminate(lane);

    const hitWindow = this.settings.window;
    const feedbackWindow = hitWindow + .13;
    let closest;
    let otherLane = false;
    let delta = feedbackWindow;
    for (let i = this.missCursor; i < this.notes.length; i++) {
      const note = this.notes[i];
      const difference = time - note.time;
      if (difference < -feedbackWindow) break;
      if (note.judged || note === this.slide?.note) continue;
      if (note.lane !== lane && Math.abs(difference) <= hitWindow) otherLane = true;
      if (note.lane === lane && (!closest || Math.abs(difference) < Math.abs(delta)) && Math.abs(difference) <= feedbackWindow) {
        closest = note;
        delta = difference;
      }
    }
    if (!closest || Math.abs(delta) > hitWindow) {
      this.hitSounds.play();
      // A key-down may have just completed the tail or resolved a broken slide.
      if (previousSlide && !this.slide) return;
      if (this.slide && this.slideContact(lane)) return;
      const late = time - this.recentMisses[lane];
      // A late delivery can follow an automatic miss. Charge that note once.
      if (late >= 0 && late < feedbackWindow && !this.lateTapUsed[lane]) {
        this.lateTapUsed[lane] = true;
      } else if (!this.track.practiceSource && this.run.emptyTap(time)) {
        if (!this.checkHealth(time)) this.showMiss();
        return;
      }
      if (this.slide) return;
      if (late < Math.abs(delta)) delta = late;
      if (closest || late < feedbackWindow) {
        this.feedback(delta < 0 ? "Рано" : "Поздно", "#ffceb9", this.timingText(hitOffsetMs(delta), false));
      } else if (otherLane) this.feedback("Не та дорожка", "#ffceb9");
      return;
    }

    const perfect = Math.abs(delta) <= this.settings.perfectWindow;
    if (closest.path) {
      if (this.slide) return;
      if (!canHold) {
        this.feedback("Удерживай клавишу", "#e1c2ff");
        return;
      }
      this.hitSounds.play(true);
      this.slide = {
        note: closest, perfect, delta, checkpoint: 1, time, holding: true, supportLanes: 0,
        nextTick: closest.time + slideTick, offPathSince: null, resumeUntil: -Infinity
      };
      this.field.illuminate(lane, 8);
      this.feedback("Удерживай", "#e1c2ff");
    } else {
      this.hit(closest, perfect, lane, delta);
    }
  }

  // Allow a key change or a second finger on each lane of the current segment.
  // Repeated re-taps of a hold cannot substitute for keeping a finger down.
  slideContact(lane) {
    const slide = this.slide;
    const bit = 1 << lane;
    if (lane < slide.minLane || lane > slide.maxLane || (slide.supportLanes & bit)) return false;
    slide.supportLanes |= bit;
    return true;
  }

  slideTouches(min, max) {
    for (const position of this.keys) {
      if (position >= min && position <= max) return true;
    }
    for (const position of this.pointers.values()) {
      if (position >= min && position <= max) return true;
    }
    return false;
  }

  updateSlide(time) {
    const slide = this.slide;
    if (!slide) return;
    time = slide.time = Math.max(time, slide.time);
    const path = slide.note.path;
    const end = path.at(-1);
    const grace = this.settings.slideGrace;
    if (slide.offPathSince !== null && time > Math.max(slide.offPathSince + grace, slide.resumeUntil)) {
      this.failSlide(time, this.slideFailure("Вне ленты"));
      return;
    }
    const checkpoint = path[slide.checkpoint];
    if (checkpoint) {
      const previous = path[slide.checkpoint - 1];
      const lead = Math.min(.13, (checkpoint.time - previous.time) * .42);
      const deadline = Math.max(checkpoint.time + grace, slide.resumeUntil);
      if (time > deadline) {
        this.failSlide(time, this.slideFailure(checkpoint === end ? "Мимо финиша" : "Мимо поворота"));
        return;
      }
      if (time >= checkpoint.time - lead && this.slideTouches(checkpoint.lane - slideLaneTolerance, checkpoint.lane + slideLaneTolerance)) {
        slide.checkpoint++;
        slide.supportLanes = 0;
        if (checkpoint !== end) this.field.illuminate(checkpoint.lane, 10);
      }
    }

    const from = path[slide.checkpoint - 1];
    const to = path[slide.checkpoint] ?? from;
    const incoming = time <= from.time + .08 ? (path[slide.checkpoint - 2] ?? from) : from;
    const wasHolding = slide.holding;
    slide.minLane = Math.min(incoming.lane, from.lane, to.lane) - slideLaneTolerance;
    slide.maxLane = Math.max(incoming.lane, from.lane, to.lane) + slideLaneTolerance;
    slide.holding = this.slideTouches(slide.minLane, slide.maxLane);
    slide.offPathSince = slide.holding ? null : (slide.offPathSince ?? time);
    const lane = laneAt(path, time);
    while (slide.nextTick <= time && slide.nextTick < end.time - releaseLead) {
      const tickTime = slide.nextTick;
      slide.nextTick += slideTick;
      if (!slide.holding || (!wasHolding && tickTime < time - .015)) continue;
      this.run.increaseCombo();
      this.celebrateCombo(lane);
      this.field.illuminate(lane, 5);
      this.updateCombo();
    }
    if (slide.checkpoint !== path.length || time < end.time) return;
    if (this.slideTouches(end.lane - slideLaneTolerance, end.lane + slideLaneTolerance)) this.completeSlide();
    else if (time > Math.max(end.time + grace, slide.resumeUntil)) {
      this.failSlide(time, this.slideFailure("Мимо финиша"));
    }
  }

  slideFailure(fallback) {
    return this.keys.size || this.pointers.size ? fallback : "Держи до конца";
  }

  releasePointer(event, cancelled) {
    if (!this.pointers.has(event.pointerId)) return;
    const time = this.slide ? this.inputChartTime() : null;
    if (time !== null && !cancelled) {
      const position = this.field.lanePosition(event.clientX, event.clientY);
      this.pointers.set(event.pointerId, position);
      this.releaseSlideInput(time, position);
    }
    this.pointers.delete(event.pointerId);
    if (time !== null) this.updateSlide(time);
    this.lightPads();
  }

  releaseSlideInput(time, position) {
    this.updateSlide(time);
    const slide = this.slide;
    if (!slide) return;
    const path = slide.note.path;
    const end = path.at(-1);
    if (slide.checkpoint === path.length && slide.time >= end.time - releaseLead &&
        Math.abs(position - end.lane) <= slideLaneTolerance) this.completeSlide();
  }

  completeSlide() {
    const { note, perfect, delta } = this.slide;
    this.slide = null;
    this.hit(note, perfect, note.path.at(-1).lane, delta);
  }

  failSlide(time, reason) {
    const { note } = this.slide;
    this.slide = null;
    this.field.fadeSlide(note, time, true);
    note.judged = true;
    if (this.registerMiss(time)) return;
    this.showMiss(reason);
    this.updateScores();
  }

  hit(note, perfect, lane, delta) {
    this.hitSounds.play(true, perfect);
    if (preferences.vibration) navigator.vibrate?.(perfect ? 12 : 8);
    note.judged = true;
    if (this.track.practiceCues) note.completed = true;
    this.run.hit(perfect, Boolean(note.path));
    const offsetMs = hitOffsetMs(delta);
    if (offsetMs < 0) this.earlyHits++;
    if (offsetMs > 0) this.lateHits++;
    this.celebrateCombo(lane);
    this.renderHealth();
    this.field.illuminate(lane, note.path ? 25 : perfect ? 19 : 10);
    this.feedback(perfect ? "Идеально" : "Хорошо", perfect ? "#71f5da" : "#d6bbff",
      this.timingText(offsetMs));
    this.updateScores();
  }

  celebrateCombo(lane) {
    const tier = comboTier(this.run.combo);
    if (tier) this.field.celebrate(lane, this.run.combo, tier);
  }

  drainHealth(time) {
    this.run.drainHealth(time);
    this.checkHealth(time);
  }

  renderHealth() {
    const value = this.run.health;
    if (this.renderedHealth === value) return;
    if (value < 100 && this.renderedHealth === 100) {
      this.healthMeter.classList.remove("reset-health");
    }
    if (this.renderedHealth === undefined || (this.renderedHealth <= 25) !== (value <= 25)) {
      this.healthMeter.classList.toggle("critical", value <= 25);
    }
    this.renderedHealth = value;
    const percent = Math.ceil(value);
    if (percent !== this.displayHealth) {
      this.healthMeter.setAttribute("aria-valuenow", String(percent));
      this.displayHealth = percent;
    }
    this.healthFill.style.transform = "scaleX(" + value / 100 + ")";
  }

  registerMiss(time) {
    this.run.miss();
    return this.checkHealth(time);
  }

  checkHealth(time) {
    this.renderHealth();
    if (this.run.health > 0) return false;
    this.endRun(true, clamp(time + this.timingOffset, 0, this.track.duration));
    return true;
  }

  markMisses(time, all = false) {
    if (this.phase === "failed") return;
    let changed = false;
    while (this.missCursor < this.notes.length) {
      const note = this.notes[this.missCursor];
      if (!all && (note === this.slide?.note || note.time >= time - this.settings.window)) break;
      this.missCursor++;
      if (note.judged) continue;
      note.judged = true;
      if (note.path && !all) this.field.fadeSlide(note, note.time, false);
      this.recentMisses[note.lane] = note.time;
      this.lateTapUsed[note.lane] = false;
      if (this.registerMiss(time)) return;
      changed = true;
    }
    if (changed) {
      this.updateScores();
      // A nearby hit may still be visible when the next note expires.
      if (!all) this.showMiss();
    }
  }

  timingText(offsetMs, withDirection = true) {
    const sign = !withDirection || !offsetMs ? "" : offsetMs < 0 ? "−" : "+";
    return sign + Math.abs(offsetMs) + t(" мс", " ms");
  }

  clearFeedback() {
    this.feedbackAnimation?.cancel();
    this.feedbackAnimation = null;
    item("judgement-message").classList.remove("missed");
    item("judgement").textContent = "";
    item("judgement-detail").textContent = "";
  }

  showMiss(detail = "") {
    this.feedback("Промах", "#ff8997", detail, true);
  }

  feedback(label, color, detail = "", missed = false) {
    const judgement = item("judgement");
    judgement.textContent = t(label);
    judgement.style.color = color;
    item("judgement-detail").textContent = t(detail);
    const message = item("judgement-message");
    message.classList.toggle("missed", missed);
    const moving = !this.field.motion?.matches;
    this.feedbackAnimation?.cancel();
    const entry = missed ? "scale(1.08)" : "translateY(2px)";
    this.feedbackAnimation = message.animate?.([
      { opacity: missed ? 1 : .85, transform: moving ? entry : "none" },
      { opacity: 1, transform: "none", offset: .22 },
      { opacity: 1, transform: "none", offset: .62 },
      { opacity: 0, transform: moving ? "translateY(-2px)" : "none" }
    ], { duration: feedbackDuration, fill: "both" });
    this.feedbackUntil = performance.now() + feedbackDuration;
  }

  accuracy() {
    const accuracy = this.run.accuracy;
    return accuracy === null ? "—" : percent(accuracy);
  }

  updateScores() {
    item("score").textContent = formatNumber(this.run.score);
    this.updateCombo();
    item("accuracy").textContent = this.accuracy();
  }

  updateCombo() {
    const previous = this.displayedCombo ?? 0;
    if (this.run.combo === previous) return;
    const label = item("combo");
    label.textContent = formatNumber(this.run.combo);
    label.setAttribute("aria-label", t("Комбо ", "Combo ") + this.run.combo);
    label.hidden = !this.run.combo;
    this.displayedCombo = this.run.combo;

    const scale = 1 + Math.min(.13, Math.log2(1 + this.run.combo / 7) * .045);
    const stable = "scale(" + scale + ")";
    label.style.setProperty("--combo-scale", scale);
    const increasing = this.run.combo > previous;
    const tier = increasing ? comboTier(this.run.combo) : 0;
    if (increasing && tier < this.comboAnimationTier && this.comboAnimation?.playState === "running") return;
    this.comboAnimation?.cancel();
    label.style.color = "";
    if (!increasing || this.field.motion.matches || !label.animate) return;

    this.comboAnimationTier = tier;
    const effect = comboTiers[tier];
    if (effect) label.style.color = effect.color;
    const frames = effect ? [
      { transform: stable },
      { transform: `scale(${scale + effect.scale})`, offset: .2 },
      { transform: `scale(${scale + effect.scale * .5})`, offset: .42 },
      { transform: `scale(${scale + effect.scale * .2})`, offset: .64 },
      { transform: stable }
    ] : [
      { transform: stable },
      { transform: "scale(" + (scale + .075) + ")", offset: .3 },
      { transform: stable }
    ];
    this.comboAnimation = label.animate(frames, { duration: effect?.duration ?? 155, easing: "ease-out" });
    if (effect) this.comboAnimation.onfinish = () => { label.style.color = ""; };
  }

  sampleFrame(time, now) {
    const third = clamp(Math.floor(3 * time / this.track.duration), 0, 2);
    if (this.lastSample !== null && third === this.sampleThird) {
      const sample = this.frameSamples[third] ??= new FrameIntervals();
      sample.add(now - this.lastSample);
    }
    this.frameMediaTime = time;
    this.sampleThird = third;
    this.lastSample = now;
  }

  showFrameStats(id, visible) {
    item(id + "-input").hidden = !visible || !preferences.frameStats || !this.inputTiming;
    item(id).hidden = !visible || !preferences.frameStats || (!this.bufferCount && !this.stallCount && !this.frameSamples?.some(sample => sample.count));
  }

  frameReportText() {
    const thirds = [t("Первая треть", "First third"), t("Средняя треть", "Middle third"), t("Последняя треть", "Last third")];
    const number = value => formatNumber(Math.round(value * 10) / 10);
    const ms = t(" мс", " ms");
    const title = this.track.title || this.track.historyEntry?.title || this.track.reference?.title;
    const position = this.phase === "paused" ? this.offset : this.endTime;
    const lines = [[title, this.settings.stars, number(position) + t(" с", " s")].filter(Boolean).join(" · ")];
    if (this.stream) {
      lines.push(t("Буферизация", "Buffering") + " · n=" + this.bufferCount + " · " + number(this.bufferMs) + ms);
      if (this.track.reference?.provider === "YouTube") {
        lines.push(t("Позиция видео не менялась", "Video clock stalls") + " · n=" + this.stallCount + " · " + number(this.stallMs) + ms);
      }
    }
    this.frameSamples.forEach((sample, third) => {
      const r = sample.report();
      if (!r) return;
      lines.push("", thirds[third] + " · n=" + r.count,
        t("Среднее ", "Mean ") + number(r.mean) + ms + " · P95 " + number(r.p95) + ms + " · P99 " + number(r.p99) + ms,
        t("Макс. ", "Max ") + number(r.max) + ms + " · >" + number(12.5) + ms + " " + number(100 * r.above12_5ms / r.count) +
        "% · >33" + ms + " " + number(100 * r.above33ms / r.count) + "%");
    });
    return lines.join("\n");
  }

  updateProgress(time) {
    const progress = clamp(time / (this.track.duration || 1), 0, 1);
    const value = Math.floor(progress * 100);
    const bar = this.progressBar;
    const step = Math.round(progress * 500);
    if (step !== this.progressStep) {
      bar.firstElementChild.style.transform = "scaleX(" + step / 500 + ")";
      this.progressStep = step;
    }
    if (value !== this.displayProgress) {
      bar.setAttribute("aria-valuenow", value);
      this.displayProgress = value;
    }
  }

  finish() {
    if (!this.track || this.phase === "failed" || this.phase === "finished") return;
    this.markMisses(this.track.duration, true);
    if (this.run.health > 0) this.endRun(false, this.track.duration);
  }

  endRun(failed, time) {
    this.phase = failed ? "failed" : "finished";
    this.endTime = time;
    this.stopAudio();
    this.stage.parentElement.classList.toggle("run-failed", failed);
    this.setVideoBackdrop(failed);
    item("tempo-controls").hidden = false;
    item("combo").hidden = true;
    this.clearInputs();
    this.updateScores();
    this.updateProgress(time);
    item("pause-button").disabled = true;
    item("countdown").hidden = true;
    this.clearFeedback();
    item("ready-screen").hidden = true;
    item("stage-overlay").hidden = false;
    item("results-screen").hidden = false;
    item("defeat-actions").hidden = !failed;
    item("result-back").hidden = failed || Boolean(this.track.practiceSource);
    const finishedPractice = !failed && Boolean(this.track.practiceSource);
    const review = item("practice-review");
    review.hidden = !finishedPractice;
    if (finishedPractice) reviewPractice(review, this.track.practiceCues, this.notes);
    item("practice-track").hidden = !finishedPractice;
    item("practice-calibrate").hidden = !finishedPractice;
    this.showFrameStats("result-frames", true);
    item("result-score").textContent = formatNumber(this.run.score);
    item("result-accuracy").textContent = this.accuracy();
    item("result-combo").textContent = formatNumber(this.run.maxCombo);
    item("result-title").textContent = failed ? t("Поражение", "Track failed") : t("Трек завершён");
    if (this.track.practiceSource) item("result-title").textContent = t("Тренировка завершена", "Practice complete");
    const title = this.track.title || this.track.historyEntry?.title || this.track.reference?.title || "";
    item("result-track").textContent = title;
    item("result-track").hidden = !title;
    item("result-level").textContent = this.track.practiceSource ? t("Без рекорда", "Unranked") : this.settings.stars + " · " + t(this.settings.name);
    const map = catalog.find(entry => entry.id === (this.track.practiceSource?.id || this.track.id || this.track.historyEntry?.map));
    const art = item("result-art");
    art.hidden = failed;
    if (!art.hidden) art.src = "./assets/covers/" + (map?.id || "neon-pulse") + ".webp";
    const details = item("result-diagnostics");
    details.open = false;
    details.hidden = item("result-frames-input").hidden && item("result-frames").hidden;
    item("result-board").hidden = failed || !this.track.id;
    if (failed || this.track.practiceSource) item("result-record").hidden = true;
    else this.showRecord();
    const hits = this.run.perfect + this.run.good;
    item("result-hit-timing").hidden = hits === 0;
    item("result-early").textContent = formatNumber(this.earlyHits);
    item("result-zero").textContent = formatNumber(hits - this.earlyHits - this.lateHits);
    item("result-late").textContent = formatNumber(this.lateHits);
    item("result-hits").textContent = failed
      ? t("Пройдено ", "Reached ") + Math.round(time / this.track.duration * 100) + "% · " + t("Промахи ", "Misses ") + this.run.misses
      : t("Попадания — ", "Hits — ") + formatNumber(hits) + t(" из ", " of ") + formatNumber(this.notes.length);
    if (this.run.extraTaps) {
      item("result-hits").textContent += t(" · Лишние удары ", " · Extra taps ") + formatNumber(this.run.extraTaps);
    }
    this.draw(time);
    item("replay-button").focus({ preventScroll: true });
  }

  showRecord() {
    const { best, improved, saved } = finishRecord(this.track, this.run.score);
    const summary = item("result-record");
    summary.hidden = !best && !this.run.score;
    summary.classList.toggle("record-improved", improved);
    if (!saved && this.run.score) summary.textContent = t("Браузер не сохранил рекорд.");
    else if (improved) summary.textContent = t("Новый личный рекорд · ", "New personal best · ") + formatNumber(best.score);
    else if (best) {
      const gap = formatNumber(Math.max(0, best.score - this.run.score));
      summary.textContent = this.run.score === best.score
        ? t("Повторён личный рекорд · ", "Matched personal best · ") + formatNumber(best.score)
        : t("Рекорд ", "Personal best ") + formatNumber(best.score) + t(" · До него ", " · Points to beat it: ") + gap;
    }
  }

  resize() {
    if (!this.track) return;
    this.field.resize();
    const stateTime = { ready: -.9, paused: this.offset, finished: this.track.duration, failed: this.endTime };
    this.draw(stateTime[this.phase] ?? (this.phase === "playing" ? this.playedTime() : this.offset));
  }

  updatePracticeHint(cues, chartTime) {
    const cue = this.phase === "playing" && preferences.practiceHints ? cues.find(step => chartTime < step.until) : null;
    if (cue !== this.currentPracticeCue) {
      this.currentPracticeCue = cue;
      this.practiceHint.hidden = !cue;
      if (cue) {
        this.practiceHint.dataset.gesture = cue.id;
        this.practiceHint.querySelector("strong").textContent = t(...cue.title);
        this.practiceHint.querySelector("span").textContent = t(...cue.hint);
      }
    }
    if (cue) {
      // Demonstrate the chart, independently of where the player actually touched.
      const note = cue.id === "tap" && this.notes[0].judged ? cue.notes[1] : cue.notes[0];
      const lane = note.path && !this.field.motion.matches ? laneAt(note.path, chartTime) : note.lane;
      const x = 10 + Math.round(lane * 200) / 10;
      if (x !== this.practiceX) {
        this.practiceFinger.setAttribute("cx", x);
        this.practiceX = x;
      }
    }
  }

  draw(time) {
    const chartTime = time - this.timingOffset;
    if (this.track?.practiceCues) this.updatePracticeHint(this.track.practiceCues, chartTime);
    this.field.draw(this.notes, this.missCursor, chartTime, this.settings, this.slide, this.phase === "playing");
  }
}
