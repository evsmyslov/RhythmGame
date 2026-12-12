import { t } from "./i18n.js?v=38";
import { preferences } from "./settings.js?v=22";

const previewSeconds = 12;
const lobbyPreference = "ritm-lobby-music";

export class LobbyMusic {
  constructor(audio, button, previewButton) {
    this.audio = audio;
    this.buttons = [button, document.getElementById("title-audio")];
    this.dancer = document.querySelector(".record-dancer");
    this.fileControls = document.querySelectorAll(".listen-file");
    this.fileClip = null;
    this.pendingFile = null;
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
    audio.addEventListener("playing", () => this.updateDance());
    audio.addEventListener("seeked", () => this.updateDance());
    audio.addEventListener("waiting", () => this.dancer.removeAttribute("data-beat"));
    document.addEventListener("pulsewake-menu", () => this.updateDance());
    document.getElementById("effects-mode").addEventListener("change", () => this.updateDance());
    for (const control of this.buttons) control.addEventListener("click", () => {
      this.enabled = audio.paused;
      this.activated = true;
      try {
        localStorage.setItem(lobbyPreference, this.enabled ? "on" : "off");
      } catch { /* The setting still takes effect for this visit. */ }
      this.sync();
    });

    const activate = event => {
      if (!this.inLobby || this.buttons.some(control => control.contains(event.target)) || event.repeat) return;
      this.activated = true;
      this.sync();
    };
    document.addEventListener("click", activate, true);
    document.addEventListener("keydown", activate, true);
    document.addEventListener("languagechange", () => { this.updateButton(); this.updatePreviewButton(); this.updateFileControls(); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.clearPreview();
      this.sync();
    });
    window.addEventListener("pagehide", () => { this.clearPreview(); audio.pause(); });
    window.addEventListener("pageshow", () => this.sync());
    this.updateButton();
    this.updatePreviewButton();
  }

  updateDance() {
    const active = this.inLobby && !document.hidden && document.body.dataset.menu === "title" &&
      !this.audio.paused && !this.audio.error && this.audio.readyState >= 3 &&
      document.getElementById("effects-mode").value !== "low";
    this.dancer.toggleAttribute("data-beat", active);
    if (!active) return;
    // Night Circuit has 64 pulses per loop. Anchor a two-pulse step only at transport changes.
    const stepMs = this.audio.duration * 1000 / 32;
    if (!Number.isFinite(stepMs) || stepMs <= 0) return;
    this.dancer.style.setProperty("--bar", stepMs + "ms");
    for (const animation of this.dancer.getAnimations({ subtree: true })) {
      animation.currentTime = (this.audio.currentTime * 1000) % stepMs;
    }
  }

  previewFile(file) {
    this.clearPreview();
    // The Android picker can deliver its result before the WebView becomes visible.
    // Only the new selection may start on return, never an interrupted preview.
    if (!this.inLobby || document.hidden) {
      this.pendingFile = file;
      return;
    }
    this.audio.pause();
    const clip = this.fileClip = new Audio();
    clip.volume = preferences.music / 100;
    clip.onplay = clip.onpause = clip.onended = () => this.updateFileControls();
    clip.onerror = () => {
      if (this.fileClip === clip) this.clearFilePreview();
    };
    clip.src = URL.createObjectURL(file);
    this.playFile(clip);
  }

  playFile(clip) {
    // A WebView can block playback after the file picker. Keep the explicit play control available.
    clip.play().catch(() => { if (this.fileClip === clip) this.updateFileControls(); });
    this.updateFileControls();
  }

  toggleFile(file) {
    const clip = this.fileClip;
    if (!clip) this.previewFile(file);
    else if (clip.paused) this.playFile(clip);
    else clip.pause();
  }

  updateFileControls() {
    const playing = Boolean(this.fileClip && !this.fileClip.paused);
    for (const control of this.fileControls) {
      control.setAttribute("aria-pressed", String(playing));
      control.querySelector("use").setAttribute("href", playing ? "#i-pause" : "#i-play");
      control.title = playing ? t("Пауза", "Pause") : t("Слушать файл", "Listen to file");
    }
    document.getElementById("ready-listen").hidden = !this.fileClip;
  }

  clearFilePreview() {
    this.pendingFile = null;
    const clip = this.fileClip;
    if (!clip) return;
    this.fileClip = null;
    clip.onplay = clip.onpause = clip.onended = clip.onerror = null;
    clip.pause();
    URL.revokeObjectURL(clip.src);
    clip.removeAttribute("src");
    clip.load();
    this.updateFileControls();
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
    const sleeve = document.querySelector("#maps-pane .sleeve");
    const beat = 60 / map.bpm;
    clip.onplaying = () => {
      if (this.preview !== clip || preferences.effects === "low") return;
      sleeve.style.setProperty("--beat", beat + "s");
      sleeve.toggleAttribute("data-playing", true);
      for (const animation of sleeve.getAnimations({ subtree: true })) {
        animation.currentTime = (clip.currentTime - start) * 1000;
      }
    };
    clip.onwaiting = () => sleeve.removeAttribute("data-playing");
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
    this.clearFilePreview();
    const clip = this.preview;
    if (!clip) return;
    this.preview = null;
    document.querySelector("#maps-pane .sleeve").removeAttribute("data-playing");
    clip.onplaying = clip.onwaiting = clip.onpause = clip.onended = clip.ontimeupdate = clip.onerror = null;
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

  setInLobby(value, keepFilePreview = false) {
    this.inLobby = value;
    if (!keepFilePreview && !(value && this.pendingFile)) this.clearPreview();
    this.sync();
  }

  sync() {
    if (this.pendingFile && this.inLobby && !document.hidden) {
      this.previewFile(this.pendingFile);
      return;
    }
    if (!this.inLobby || !this.enabled || this.preview || this.fileClip || this.mapLoading || document.hidden) {
      this.audio.pause();
    } else if (this.activated && this.audio.paused) {
      this.audio.play()?.catch(() => this.updateButton());
    }
    this.updateButton();
  }

  updateButton() {
    const playing = !this.audio.paused && !this.audio.error;
    for (const control of this.buttons) {
      control.setAttribute("aria-pressed", String(playing));
      control.title = t(playing ? "Выключить музыку в лобби" : "Включить музыку в лобби");
      control.querySelector("use").setAttribute("href", playing ? "#i-volume" : "#i-volume-off");
    }
    this.updateDance();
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
