import { estimateAudibleTime } from "./core/audio-clock.js?v=1";
import { t } from "./i18n.js?v=22";
const legacyKey = "ritm-timing-offset";
const profilesKey = "pulsewake-timing-profiles-v1";
const profileIds = ["general", "speaker", "wired", "bluetooth"];
let visitProfiles;
const limit = 220;
const beat = .56;
const tapsNeeded = 8;
const item = id => document.getElementById(id);
const clamp = value => Math.max(-limit, Math.min(limit, Math.round(value)));
const display = value => (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value) + t(" мс", " ms");

function readProfiles() {
  if (visitProfiles) return visitProfiles;
  let general = 0, saved;
  try {
    const legacy = Number(localStorage.getItem(legacyKey));
    if (Number.isFinite(legacy)) general = clamp(legacy);
    saved = JSON.parse(localStorage.getItem(profilesKey));
  } catch { /* The legacy offset remains usable without a profile record. */ }
  const offsets = { general };
  for (const id of profileIds) {
    const value = saved?.offsets?.[id];
    if (Number.isFinite(value)) offsets[id] = clamp(value);
  }
  return { active: profileIds.includes(saved?.active) ? saved.active : "general", offsets };
}

function saveProfiles(active, edits) {
  const next = { active, offsets: { ...readProfiles().offsets, ...edits } };
  try {
    localStorage.setItem(profilesKey, JSON.stringify(next));
  } catch {
    visitProfiles = next;
    return next;
  }
  visitProfiles = undefined;
  if ("general" in edits) {
    try { localStorage.setItem(legacyKey, String(next.offsets.general)); } catch { /* Stored in the profile record. */ }
  }
  return next;
}

export function timingOffset() {
  const { active, offsets } = readProfiles();
  return (offsets[active] ?? offsets.general) / 1000;
}

export function audibleTime(context) {
  return estimateAudibleTime(context, performance.now());
}

export function bindCalibration(onOpen, onClose) {
  const dialog = item("timing-dialog");
  const slider = item("timing-value");
  const output = item("timing-output");
  const profile = item("timing-profile");
  const start = item("timing-start");
  const tap = item("timing-tap");
  const status = item("timing-status");
  let context;
  let timer;
  let firstBeat;
  let lastTap;
  let samples;
  let visitOpen = false;
  let applied = readProfiles();
  let edits = {};

  const show = value => {
    slider.value = value;
    output.textContent = display(value);
  };

  function stop() {
    clearInterval(timer);
    context?.close().catch(() => {});
    context = null;
    tap.disabled = true;
    start.disabled = false;
  }

  const edit = value => {
    edits[profile.value] = clamp(value);
    show(edits[profile.value]);
  };
  const showProfile = () => {
    show(edits[profile.value] ?? applied.offsets[profile.value] ?? edits.general ?? applied.offsets.general);
  };
  profile.addEventListener("change", () => {
    stop();
    status.textContent = "";
    showProfile();
  });
  slider.addEventListener("input", () => edit(Number(slider.value)));
  item("timing-reset").addEventListener("click", () => edit(0));
  item("timing-save").addEventListener("click", () => {
    edits[profile.value] = clamp(Number(slider.value));
    applied = saveProfiles(profile.value, edits);
    dialog.close("saved");
  });

  const open = event => {
    if (visitOpen || onOpen(event.currentTarget) === false) return;
    visitOpen = true;
    dialog.returnValue = "";
    applied = readProfiles();
    edits = {};
    profile.value = applied.active;
    showProfile();
    status.textContent = "";
    dialog.showModal();
  };
  for (const button of document.querySelectorAll("[data-calibrate]")) button.addEventListener("click", open);
  dialog.addEventListener("close", () => {
    stop();
    visitOpen = false;
    onClose((applied.offsets[applied.active] ?? applied.offsets.general) / 1000, dialog.returnValue === "saved");
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !context) return;
    stop();
    status.textContent = t("Запусти тест ещё раз.");
  });

  start.addEventListener("click", async () => {
    stop();
    start.disabled = true;
    status.textContent = t("Запускаем метроном…");
    let trial;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      trial = context = new Audio();
      await trial.resume();
      if (context !== trial) return;
      firstBeat = trial.currentTime + .48;
      lastTap = -1;
      samples = [];
      let scheduled = 0;
      const schedule = () => {
        const horizon = trial.currentTime + .24;
        while (firstBeat + scheduled * beat < horizon) {
          const time = firstBeat + scheduled++ * beat;
          if (time < trial.currentTime) continue;
          const note = trial.createOscillator();
          const level = trial.createGain();
          note.frequency.value = 950;
          level.gain.setValueAtTime(.14, time);
          level.gain.exponentialRampToValueAtTime(.001, time + .045);
          note.connect(level).connect(trial.destination);
          note.start(time);
          note.stop(time + .05);
        }
      };
      schedule();
      timer = setInterval(schedule, 80);
      tap.disabled = false;
      status.textContent = t("Нажатия 0 из " + tapsNeeded, "Taps 0 of " + tapsNeeded);
      tap.focus({ preventScroll: true });
    } catch {
      if (!dialog.open || (trial && trial !== context)) return;
      stop();
      status.textContent = t("Звук недоступен. Смещение можно настроить вручную.");
    }
  });

  function takeTap() {
    if (!context || tap.disabled) return;
    const elapsed = audibleTime(context) - firstBeat;
    const index = Math.round(elapsed / beat);
    const difference = elapsed - index * beat;
    if (index <= lastTap || Math.abs(difference) > .245) return;
    lastTap = index;
    samples.push(difference * 1000);
    status.textContent = t("Нажатия " + samples.length + " из " + tapsNeeded, "Taps " + samples.length + " of " + tapsNeeded);
    if (samples.length < tapsNeeded) return;
    const measured = samples.slice(2).sort((left, right) => left - right);
    const middle = measured.length / 2;
    const estimate = clamp((measured[middle - 1] + measured[middle]) / 2);
    stop();
    if (measured.at(-2) - measured[1] > 130) {
      status.textContent = t("Темп нажатий менялся. Попробуй ещё раз.");
      start.focus();
      return;
    }
    edit(estimate);
    status.textContent = t("Измеренное смещение ", "Measured offset ") + display(estimate) + ".";
    item("timing-save").focus();
  }
  tap.addEventListener("pointerdown", event => {
    if (event.button === 0) takeTap();
  });
  tap.addEventListener("click", event => {
    if (event.detail === 0) takeTap();
  });
}
