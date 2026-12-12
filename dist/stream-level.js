import { spaceGestures } from "./chart-spacing.js?v=46";
import { videoGrid } from "./beat-start.js?v=46";
import { t } from "./i18n.js?v=38";
import { maxDuration } from "./audio.js?v=46";
import { connectPlayer, waitFor } from "./stream-player.js?v=46";

const item = id => document.getElementById(id);
const patterns = [[0, 2, 1, 3], [1, 2, 0, 3, 1, 0, 2, 3], [0, 1, 2, 3, 2, 0, 3, 1]];

export function tempoChart(reference, difficulty, duration, bpm, phase, beats = null) {
  const beat = 60 / bpm;
  const subdivisions = difficulty <= 2 ? 1 : difficulty === 5 ? 4 : 2;
  const pattern = patterns[(difficulty - 1) % patterns.length];
  const notes = [];
  const accents = [];
  const lead = Math.min(duration * .46, Math.max(1.4, beat * 4));
  const first = beats ? beats.findIndex(stamp => stamp >= lead) : -1;
  const start = phase + Math.ceil((lead - phase) / beat) * beat;
  function timeAt(slot) {
    if (first < 0) return start + slot * beat / subdivisions;
    const index = first + Math.floor(slot / subdivisions);
    const from = beats[index] ?? beats.at(-1) + (index - beats.length + 1) * beat;
    const to = beats[index + 1] ?? from + beat;
    return from + (to - from) * (slot % subdivisions) / subdivisions;
  }
  let nextSlot = 0;
  let gesture = 0;
  const slideEvery = [12, 10, 8, 8, 8][difficulty - 1] * subdivisions;
  for (let i = 0; ; i++) {
    const time = timeAt(i);
    if (time >= duration - .15) break;
    if (i % subdivisions === 0) accents.push({ time, strength: i % (subdivisions * 4) ? .54 : .9 });
    if (i < nextSlot) continue;
    if (difficulty === 1 && i % 2) continue;
    if (difficulty === 3 && i % 4 === 1) continue;
    if (difficulty === 5 && i % 16 < 8 && i % 2) continue;
    const lane = pattern[gesture++ % pattern.length];
    const holdSteps = subdivisions * (difficulty === 1 ? 2 : 1);
    if (i % slideEvery === 4 * subdivisions && timeAt(i + holdSteps) < duration - .25) {
      const path = [{ time, lane }, { time: timeAt(i + holdSteps), lane: lane === 3 ? 2 : lane + 1 }];
      notes.push({ time, lane, path });
      nextSlot = i + holdSteps + Math.max(1, Math.ceil(.115 * subdivisions / beat));
    } else {
      notes.push({ time, lane });
      if (difficulty >= 4 && i % (8 * subdivisions) === 0) notes.push({ time, lane: (lane + 2) % 4 });
    }
  }
  return {
    reference, difficulty, duration, notes: spaceGestures(notes, difficulty), accents, paletteId: reference.url,
    songId: ["v2", reference.url, bpm, phase.toFixed(2), Math.round(duration)].join("|")
  };
}

export class StreamLevel {
  constructor(reference, previous) {
    this.reference = reference;
    this.life = new AbortController();
    this.taps = [];
    this.phase = previous?.phase || 0;
    this.timingSource = previous?.timingSource || (previous?.bpm && (previous.bpm !== 120 || previous.phase) ? "manual" : "fallback");
    this.tempo = item("stream-tempo");
    this.tempo.value = previous?.bpm || 120;
    this.hint = item("tempo-hint");
    this.hint.textContent = t("Введи BPM или включи трек и отбей четыре доли.");
    item("player-panel").hidden = false;
    item("player-panel").setAttribute("aria-label", t(reference.provider));
    item("player-host").dataset.provider = reference.provider;
    const options = { signal: this.life.signal };
    this.auto = item("auto-tempo");
    this.auto.hidden = reference.provider !== "YouTube";
    this.auto.disabled = true;
    this.auto.addEventListener("click", () => this.detectTempo(), options);
    this.tempo.addEventListener("input", () => {
      this.taps = [];
      this.phase = 0;
      this.beats = null;
      this.timingSource = "manual";
      this.lookup?.abort();
      this.hint.textContent = this.tempo.validity.valid ? t("Вручную", "Manual") : t("Введи темп от 40 до 240 BPM.");
    }, options);
    item("tap-tempo").addEventListener("click", () => this.tap(), options);
  }

  async connect() {
    this.player = await connectPlayer(this.reference, item("player-host"), this.life.signal);
    this.life.signal.throwIfAborted();
    this.auto.disabled = false;
    if (this.timingSource === "manual") {
      this.hint.textContent = t("Сохранённый темп", "Saved tempo");
    } else if (this.reference.provider === "YouTube") await this.detectTempo();
  }

  async detectTempo() {
    if (this.lookup) return;
    this.auto.disabled = item("start-button").disabled = true;
    const lookup = this.lookup = new AbortController();
    this.hint.textContent = t("Ищем темп…", "Finding tempo…");
    try {
      const grid = await videoGrid(this.reference, this.player, lookup.signal);
      if (lookup.signal.aborted) return;
      if (grid) {
        this.timingSource = "auto";
        this.taps = [];
        this.tempo.value = Number(grid.bpm.toFixed(4));
        this.phase = grid.phase;
        this.beats = grid.beats;
        this.hint.textContent = grid.estimate ? t("Примерно · по записи", "Estimate · recording")
          : grid.tempoOnly ? t("Из названия клипа", "From video title")
          : t("Ритм клипа найден", "Video beats synced");
      } else {
        this.hint.textContent = this.timingSource === "fallback"
          ? t("Темп не найден. Отбей 4 доли.", "No tempo found. Tap 4 beats.")
          : t("Оставили твой темп", "Kept your tempo");
      }
    } catch (error) {
      if (!lookup.signal.aborted) throw error;
    } finally {
      this.lookup = null;
      if (!this.life.signal.aborted) this.auto.disabled = item("start-button").disabled = false;
    }
  }

  tap() {
    const clock = this.player?.read();
    if (clock?.state !== "playing") {
      this.hint.textContent = t("Включи трек в плеере, затем нажимай в такт.");
      return;
    }
    this.lookup?.abort();
    const last = this.taps.at(-1);
    if (last !== undefined && (clock.time <= last || clock.time - last > 1.6)) this.taps = [];
    this.taps.push(clock.time);
    if (this.taps.length > 8) this.taps.shift();
    const count = this.taps.length;
    if (count < 4) {
      this.hint.textContent = t("Доли: " + count + " из 4", "Beats: " + count + " of 4");
      return;
    }
    const beat = (clock.time - this.taps[0]) / (count - 1);
    const bpm = Math.round(60 / beat * 10) / 10;
    if (bpm < 40 || bpm > 240) {
      this.taps = [];
      this.hint.textContent = t("Отбей четыре ровные доли в темпе от 40 до 240 BPM.");
      return;
    }
    this.timingSource = "manual";
    this.beats = null;
    this.tempo.value = bpm;
    this.phase = clock.time % (60 / bpm);
    this.hint.textContent = t("Темп " + bpm + " BPM. Можно начинать.", "Tempo set to " + bpm + " BPM. Ready to play.");
  }

  async play(seconds, resume, signal) {
    if (!this.tempo.checkValidity()) throw new Error("Введи темп от 40 до 240 BPM.");
    await this.player.start(seconds, resume);
    return waitFor(() => {
      const clock = this.player.read();
      if (clock.state === "error") throw new Error("Сервис не смог воспроизвести этот трек.");
      if (clock.duration > maxDuration) throw new Error("Выбери трек длительностью до 10 минут.");
      if (clock.state !== "playing" || !Number.isFinite(clock.duration) || !clock.duration ||
          !Number.isFinite(clock.time) || clock.time < 0 || Math.abs(clock.time - seconds) > 3) return;
      if (clock.duration < 2) throw new Error("Этот фрагмент слишком короткий для уровня.");
      return clock;
    }, signal, "Нажми воспроизведение в плеере, затем попробуй ещё раз.");
  }

  close() {
    this.lookup?.abort();
    this.life.abort();
    item("player-host").replaceChildren();
    item("player-panel").hidden = true;
  }
}
