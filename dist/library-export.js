import { decodeTrack } from "./audio.js?v=61";
import { t } from "./i18n.js?v=51";
import { exportMp3, exportErrorMessage, transferLabel } from "./mp3-export.js?v=61";

export function bindLibraryExport(readAudio) {
  const item = id => document.getElementById(id);
  const dialog = item("library-export");
  const save = item("export-save");
  const retryButton = item("export-retry");
  const status = item("export-status");
  const progress = item("export-progress");
  let active;
  const stop = () => {
    active?.abort();
    active = null;
  };
  item("export-cancel").onclick = () => { stop(); dialog.close(); };
  dialog.oncancel = stop;
  dialog.onclose = () => { if (!dialog.open) stop(); };

  return entry => {
    stop();
    item("export-title").textContent = entry.preview ? t("Фрагмент MP3", "MP3 preview") : t("Экспорт MP3", "MP3 export");
    item("export-track").textContent = entry.title;
    status.textContent = entry.preview
      ? t("В файл попадёт только сохранённый фрагмент.", "Only the saved preview will be exported.")
      : t("Оригинал останется в библиотеке.", "The original will stay in your library.");
    progress.hidden = true;
    save.disabled = false;
    dialog.showModal();
    save.onclick = async () => {
      if (active) return;
      const controller = active = new AbortController();
      const { signal } = controller;
      const update = message => {
        if (!signal.aborted && dialog.open) status.textContent = t(message);
      };
      save.disabled = true;
      progress.hidden = false;
      progress.removeAttribute("value");
      try {
        update("Читаем файл…");
        const blob = await readAudio(entry.key);
        signal.throwIfAborted();
        if (!blob || !dialog.open) {
          update(t("Аудио недоступно. Добавь трек заново.", "Audio unavailable. Add the track again."));
          return;
        }
        const file = new File([blob], entry.filename || entry.title, { type: blob.type });
        let { buffer } = await decodeTrack({ file }, signal, update);
        signal.throwIfAborted();
        if (!dialog.open) return;
        const name = entry.title.replace(/\.(mp3|m4a|wav|ogg|aac|flac|opus|mp4|mov|webm|m4v)$/i, "");
        const filename = name.slice(0, 90) + (entry.preview ? " (preview)" : "");
        let last = -1;
        const saving = exportMp3(buffer, { filename, signal, onProgress: fraction => {
          if (!dialog.open) { stop(); return; }
          const percent = Math.floor(fraction * 100);
          if (percent === last) return;
          last = percent;
          progress.value = fraction;
          update(percent === 100 ? t("Сохранение…", "Saving…")
            : t("Подготовка MP3 · ", "Encoding MP3 · ") + percent + "%");
        }, onTransfer: (fraction, retry) => {
          if (retry || retryButton.onclick) {
            retryButton.hidden = !retry;
            retryButton.onclick = retry ?? null;
            save.hidden = Boolean(retry);
          }
          if (!dialog.open) { stop(); return; }
          progress.value = fraction;
          update(transferLabel(fraction, retry));
        } });
        buffer = null;
        await saving;
        if (!signal.aborted) dialog.close();
      } catch (error) {
        if (error.name === "AbortError") {
          if (!signal.aborted) dialog.close();
        } else update(exportErrorMessage(error));
      } finally {
        if (active === controller) {
          active = null;
          save.disabled = false;
          progress.hidden = true;
        }
      }
    };
  };
}
