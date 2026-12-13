import { t } from "./i18n.js?v=51";
import { fullAudio } from "./core/import-result.js?v=1";

const item = id => document.getElementById(id);
const dialog = item("source-choice");
const primary = item("play-provider");
const localFile = item("choice-file");
const fallback = item("choice-player");
const recordings = item("choice-recordings");

function describe(source, save) {
  switch (source.kind) {
    case "Preview":
      return [
        t("Только фрагмент", "Preview only"),
        save ? t("В MP3 попадёт только этот отрывок.", "The MP3 will contain only this clip.")
          : t("Карта будет короткой. Для полной песни выбери свой файл.", "This chart will cover just the clip. Choose your own file for the full song."),
        save ? t("Скачать фрагмент MP3", "Save preview MP3") : t("Играть фрагмент", "Play preview")
      ];
    case "EmbedOnly":
      return [
        source.preview ? t("Плеер фрагмента", "Preview player") : t("Через плеер", "Play in the player"),
        source.reference.provider === "Аудио"
          ? t("Не удалось прочитать аудио. Попробуй плеер и задай темп вручную.", "Couldn’t read the audio. Try the player and set the tempo manually.")
          : t("Длительность задаёт сервис. Темп можно настроить вручную.", "The service controls the track length. You can set the tempo manually."),
        t("Открыть плеер", "Open player")
      ];
    case "Collection":
      return [t("Выбери запись", "Choose a recording"), ""];
    case "Error":
      return [
        source.reason === "timeout" ? t("Сервис не ответил", "Request timed out") : t("Ссылка не проверена", "Link check failed"),
        source.reason === "invalid"
          ? t("Сервис вернул неполные данные. Повтори запрос или выбери файл.", "The service returned incomplete data. Try again or choose a file.")
          : t("Проверь подключение и повтори запрос.", "Check your connection and try again."),
        t("Повторить", "Try again")
      ];
    case "Unsupported":
      return source.reason === "export"
        ? [t("MP3 недоступен", "MP3 unavailable"), t("Плеер не отдаёт аудиофайл для экспорта. Выбери свою запись.", "The player doesn’t provide audio for export. Choose your own recording.")]
        : [t("Трек недоступен", "Track unavailable"), source.reason === "restricted"
          ? t("Сервис ограничил доступ к записи.", "The service restricts access to this recording.")
          : t("По этой ссылке нет доступной записи.", "No recording is available at this link.")];
  }
}

// Only a deliberate action accepts a preview. Escape, Back and the close button
// dismiss the dialog without retaining a previous choice for the next import.
export function showSourceChoice(source, intent, onSelect) {
  const [heading, detail, action] = describe(source, intent === "save");
  const select = next => {
    dialog.close();
    onSelect(next);
  };
  dialog.dataset.kind = source.kind;
  item("choice-provider").textContent = t(source.provider) + (source.choices ? " · " + source.choices.length : "");
  item("choice-title").textContent = heading;
  const name = item("choice-track");
  name.hidden = !source.title;
  name.textContent = name.title = source.title;
  item("choice-text").textContent = detail;
  item("choice-text").hidden = !detail;
  primary.hidden = !action;
  primary.textContent = action || "";
  primary.onclick = action ? () => select(source.kind === "Error" ? null : source) : null;
  localFile.className = action || source.choices ? "secondary-button" : "primary-button";
  fallback.hidden = !source.fallback;
  fallback.onclick = source.fallback ? () => select(source.fallback) : null;
  recordings.hidden = !source.choices;
  recordings.replaceChildren(...(source.choices || []).map((track, index) => {
    const button = document.createElement("button");
    button.type = "button";
    const number = document.createElement("span");
    number.textContent = String(index + 1).padStart(2, "0");
    button.append(number, track.title);
    button.onclick = () => select(fullAudio(source.provider, track.title, track.url));
    return button;
  }));
  dialog.showModal();
  recordings.scrollTop = 0;
}

dialog.addEventListener("close", () => {
  if (dialog.open) return;
  primary.onclick = fallback.onclick = null;
  recordings.replaceChildren();
});

localFile.onclick = () => {
  dialog.close();
  item("track-file").click();
};
