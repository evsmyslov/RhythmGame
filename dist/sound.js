import { t } from "./i18n.js?v=22";
import { preferences } from "./settings.js?v=22";

const previewSeconds = 12;
const lobbyPreference = "ritm-lobby-music";

export class LobbyMusic {
  constructor(audio, button, previewButton) {
    this.audio = audio;
    this.button = button;
    this.previewButton = previewButton;
    this.preview = null;
    this.mapLoading = false;
    this.inLobby = true;
    this.activated = false;
    this.enabled = true;
    try {
      this.enabled = localStorage.getItem(lobbyPreference) !== "off";
    } catch { /* Storage may be unavailable in a private tab. */ }

    for (const event of ["play", "pause", "error"]) {
      audio.addEventListener(event, () => this.updateButton());
    }
    button.addEventListener("click", () => {
      this.enabled = audio.paused;
      this.activated = true;
      try {
        localStorage.setItem(lobbyPreference, this.enabled ? "on" : "off");
      } catch { /* The setting still takes effect for this visit. */ }
      this.sync();
    });

    const activate = event => {
      if (!this.inLobby || button.contains(event.target) || event.repeat) return;
      this.activated = true;
      this.sync();
    };
    document.addEventListener("click", activate, true);
    document.addEventListener("keydown", activate, true);
    document.addEventListener("languagechange", () => { this.updateButton(); this.updatePreviewButton(); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.clearPreview();
      this.sync();
    });
    window.addEventListener("pagehide", () => { this.clearPreview(); audio.pause(); });
    window.addEventListener("pageshow", () => this.sync());
    this.updateButton();
    this.updatePreviewButton();
  }

  togglePreview(map) {
    if (this.preview) { this.stopPreview(); return; }
    if (!this.inLobby || this.mapLoading || document.hidden) return;
    const clip = new Audio();
    this.preview = clip;
    document.getElementById("preview-error").hidden = true;
    this.audio.pause();
    this.updatePreviewButton();
    const start = map.notes[0]?.time ?? 0;
    const fail = () => {
      if (this.preview !== clip) return;
      this.stopPreview();
      document.getElementById("preview-error").hidden = false;
    };
    clip.ontimeupdate = () => {
      const elapsed = Math.max(0, clip.currentTime - start);
      if (elapsed >= previewSeconds) this.stopPreview();
      else this.previewButton.style.setProperty("--preview-played", String(elapsed / previewSeconds));
    };
    clip.onended = () => this.stopPreview();
    clip.onerror = fail;
    // A system pause can mean audio focus was lost. Wait for another user action.
    clip.onpause = () => { if (this.preview === clip) this.clearPreview(); };
    clip.volume = preferences.music / 100;
    clip.src = map.url;
    clip.currentTime = start;
    clip.play().catch(fail);
  }

  clearPreview() {
    const clip = this.preview;
    if (!clip) return;
    this.preview = null;
    clip.onpause = clip.onended = clip.ontimeupdate = clip.onerror = null;
    clip.pause();
    clip.removeAttribute("src");
    clip.load();
    this.previewButton.style.removeProperty("--preview-played");
    this.updatePreviewButton();
  }

  stopPreview() {
    this.clearPreview();
    document.getElementById("preview-error").hidden = true;
    this.sync();
  }

  setMapLoading(value) {
    this.mapLoading = value;
    this.previewButton.disabled = value;
    this.stopPreview();
  }

  updatePreviewButton() {
    const active = Boolean(this.preview);
    this.previewButton.setAttribute("aria-pressed", String(active));
    this.previewButton.querySelector("use").setAttribute("href", active ? "#i-stop" : "#i-volume");
    this.previewButton.querySelector("span").textContent = active ? t("Стоп", "Stop") : t("Слушать " + previewSeconds + " с", "Preview " + previewSeconds + "s");
  }

  setInLobby(value) {
    this.inLobby = value;
    if (!value) this.clearPreview();
    this.sync();
  }

  sync() {
    if (!this.inLobby || !this.enabled || this.preview || this.mapLoading || document.hidden) {
      this.audio.pause();
    } else if (this.activated && this.audio.paused) {
      this.audio.play()?.catch(() => this.updateButton());
    }
    this.updateButton();
  }

  updateButton() {
    const playing = !this.audio.paused && !this.audio.error;
    this.button.setAttribute("aria-pressed", String(playing));
    this.button.title = t(playing ? "Выключить музыку в лобби" : "Включить музыку в лобби");
    this.button.querySelector("use").setAttribute("href", playing ? "#i-volume" : "#i-volume-off");
  }
}

export class HitSounds {
  constructor(context) {
    this.context = context;
    this.output = context.createGain();
    this.output.connect(context.destination);
    this.lastTime = -Infinity;
    this.lastWasHit = false;
    this.tap = this.makeBuffer(false);
    this.hit = this.makeBuffer(true);
  }

  makeBuffer(hit) {
    const rate = this.context.sampleRate;
    const duration = hit ? .044 : .025;
    const buffer = this.context.createBuffer(1, Math.ceil(duration * rate), rate);
    const samples = buffer.getChannelData(0);
    const frequency = hit ? 1110 : 760;
    const voice = hit ? .068 : .023;
    let seed = 57;
    for (let i = 0; i < samples.length; i++) {
      const time = i / rate;
      seed = (1664525 * seed + 1013904223) >>> 0;
      const noise = seed / 0x80000000 - 1;
      const phase = 2 * Math.PI * (frequency * time - 1800 * time * time);
      const envelope = Math.min(1, time * 810, Math.max(0, duration - time) * 230) * Math.exp(-time * (hit ? 92 : 153));
      samples[i] = voice * envelope * (.77 * Math.sin(phase) + .12 * Math.sin(phase * 1.75) + .11 * noise);
    }
    return buffer;
  }

  countBeat(when, first) {
    const cue = this.context.createBufferSource();
    cue.buffer = this.hit;
    cue.playbackRate.value = first ? 1.26 : .87;
    cue.connect(this.output);
    cue.onended = () => cue.disconnect();
    cue.start(when);
    return cue;
  }

  play(hit = false, perfect = false) {
    const ctx = this.context;
    if (ctx.state !== "running") return;
    const now = ctx.currentTime;
    if (now - this.lastTime < .015 && (!hit || this.lastWasHit)) return;
    const cue = ctx.createBufferSource();
    cue.buffer = hit ? this.hit : this.tap;
    cue.playbackRate.value = perfect ? 1.12 : 1;
    cue.connect(this.output);
    cue.onended = () => cue.disconnect();
    cue.start();
    this.lastTime = now;
    this.lastWasHit = hit;
  }
}
