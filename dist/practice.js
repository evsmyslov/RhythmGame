import { t } from "./i18n.js?v=51";

// A short unranked chart over the opening bars of the already decoded Glass Ferry.
export function gesturePractice(original) {
  const beat = 60 / original.bpm;
  const point = (n, lane) => ({ time: n * beat, lane });
  const hold = [point(9, 2), point(11, 2)];
  const slide = [point(14, 1), point(16, 2)];
  const practiceCues = [
    {
      id: "tap", until: 7 * beat, notes: [point(4, 0), point(6, 1)],
      title: ["Удар", "Tap"], hint: ["Нажми, когда нота в кольце", "Tap when the note hits the ring"]
    },
    {
      id: "hold", until: 12 * beat, notes: [{ ...hold[0], path: hold }],
      title: ["Удержание", "Hold"], hint: ["Держи 3‑ю дорожку до конца ленты", "Hold lane three until the ribbon ends"]
    },
    {
      id: "slide", until: 17 * beat, notes: [{ ...slide[0], path: slide }],
      title: ["Слайд", "Slide"], hint: ["Веди со 2‑й на 3‑ю без отрыва", "Slide from lane 2 to 3 without lifting"]
    },
    {
      id: "chord", until: Infinity, notes: [point(20, 0), point(20, 3)],
      title: ["Аккорд", "Chord"], hint: ["Нажми крайние дорожки вместе", "Tap the two outer lanes together"]
    }
  ];
  return {
    buffer: original.buffer, bpm: original.bpm, difficulty: original.difficulty, paletteId: original.paletteId,
    duration: 22 * beat, practiceSource: original, practiceCues,
    notes: practiceCues.flatMap(cue => cue.notes.map(note => ({ ...note, gesture: cue.id })))
  };
}

export function reviewPractice(list, cues, notes) {
  const template = document.getElementById("practice-step");
  list.replaceChildren(...cues.map(cue => {
    const row = template.content.firstElementChild.cloneNode(true);
    const hits = notes.filter(note => note.gesture === cue.id && note.completed).length;
    const done = hits === cue.notes.length;
    row.classList.toggle("complete", done);
    row.querySelector("use").setAttribute("href", done ? "#i-check" : "#i-replay");
    row.querySelector("strong").textContent = t(...cue.title);
    row.querySelector("span").textContent = done ? t("Выполнено", "Complete") : t("Повторить", "Try again");
    return row;
  }));
}
