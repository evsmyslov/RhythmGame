import { RhythmGame } from "/game.js";
import { decodeTrack, chartTrack } from "/audio.js";
import { phraseScore, layeredScore, shiftedLine, swappedEnding, hiddenLine } from "/tests/fixtures/phrase-score.js";
import { inspectSignal, inspectPCM } from "/tests/fixtures/inspect-signal.js";
import { inspectChart } from "/tests/fixtures/chart-contacts.js";
import { measureFingerDemand } from "/tests/fixtures/finger-demand.js";
import { rememberPhrases } from "/tests/experiments/phrase-memory.js";
import { sparsePlan, preserveSparse } from "/tests/experiments/sparse-phrases.js";

const el = id => document.getElementById(id);
const status = text => { el("message").textContent = text; };
const journalKey = "pulsewake-lab-phrases-v1";
const demos = {
  demo: () => phraseScore({ rate: 32000 }),
  duet: () => layeredScore(.30, { rate: 32000, delay: .064, order: [0, 1, 0] }),
  shift: () => shiftedLine(32000),
  ending: () => swappedEnding(32000),
  hiddenLine: () => hiddenLine(32000),
  thin: () => phraseScore({ rate: 32000, beat: .25 }),
  copper: () => ({ url: new URL("/assets/tracks/copper-wire.mp3", location.href) })
};
const seconds = t => t.toFixed(2) + " с";
const range = (a, b) => seconds(a) + " – " + seconds(b);
let pair, active, demoId = "demo", demo = demos.demo();

function addRow(parent, text, tag = "li") {
  const row = document.createElement(tag);
  row.textContent = text;
  el(parent).append(row);
}

function waveform(samples) {
  const canvas = el("wave"), ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, 0);
  gradient.addColorStop(0, "#64edda");
  gradient.addColorStop(.55, "#b1a4ff");
  gradient.addColorStop(1, "#ffb5ca");
  ctx.fillStyle = gradient;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const step = samples.length / 240;
  for (let i = 0; i < 240; i++) {
    let peak = 0;
    for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) peak = Math.max(peak, Math.abs(samples[j]));
    const h = 2 + Math.min(62, 72 * Math.sqrt(peak));
    ctx.fillRect(i * 6, 66 - h, 4, 2 * h);
  }
}

// No app.js, history callback, public ID or record writer, even on a successful run.
class LabGame extends RhythmGame {
  showRecord() { el("result-record").hidden = true; }
  endRun(failed, time) {
    super.endRun(failed, time);
    if (!failed || time - this.timingOffset >= pair.requiredTime) pair.played.add(active);
  }
}
const game = new LabGame();
const flag = el("flag");
el("pause-button").before(flag);

// Use the same local audio clock and calibration as gameplay input.
// Keep only deliberate marks, never the player's tap history.
function mark() {
  if (!pair?.blind || pair.revealed) return;
  const time = game.inputChartTime();
  if (time === null || time < 0 || time >= pair.base.duration) return;
  pair.marks.push({ letter: active, time: pair.from + time });
  updateFlag();
}
const formatMark = m => m.letter + " · " + seconds(m.time);
function updateFlag() {
  const count = pair.marks.filter(m => m.letter === active).length;
  flag.querySelector("span").textContent = count || "";
}
flag.onclick = mark;
document.addEventListener("keydown", event => {
  if (event.code === "KeyM" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) mark();
});

function showMarks() {
  el("marks").replaceChildren();
  pair.marks.forEach((mark, i) => {
    const label = formatMark(mark);
    const button = document.createElement("button");
    button.textContent = label + " ×";
    button.setAttribute("aria-label", "Убрать отметку " + label);
    button.onclick = () => {
      pair.marks.splice(i, 1);
      showMarks();
    };
    el("marks").append(button);
  });
}
el("ready-level").disabled = true;
el("ready-level").removeAttribute("aria-haspopup");
el("back-button").title = el("result-back").textContent = el("defeat-home").textContent = "К сравнению";
el("back-button").setAttribute("aria-label", "К сравнению");

function play(letter) {
  active = letter;
  flag.hidden = !pair.blind || Boolean(pair.revealed);
  updateFlag();
  el("lab").hidden = true;
  document.body.classList.add("playing-view");
  el("game").classList.toggle("mobile-play", matchMedia("(pointer: coarse)").matches);
  el("game").hidden = false;
  const notes = pair.takes[letter].notes;
  game.open({ ...pair.base, notes, songId: null, title: pair.blind ? "Вариант " + letter : "Исходная карта" });
}

function back() {
  game.close();
  document.body.classList.remove("playing-view");
  el("game").hidden = true;
  el("lab").hidden = false;
  if (pair.blind && !pair.revealed) {
    showMarks();
    const next = pair.letters.find(letter => !pair.played.has(letter));
    el("vote").disabled = Boolean(next);
    status(next ? "Сыграй " + next + " до итога, дойдя до различий между всеми картами." : "Все варианты сыграны. Выбери свой или повтори отрывок.");
    if (next) el("take" + next).focus();
    else el("vote").querySelector("input").focus();
  } else el("take" + active).focus();
}
for (const id of ["back-button", "pause-exit", "result-back", "defeat-home"]) el(id).onclick = back;
for (const letter of "ABC") el("take" + letter).onclick = () => play(letter);

function reset() {
  pair = null;
  el("pair").hidden = el("inspection").hidden = true;
  el("vote").disabled = true;
  el("verdict").reset();
  el("marks").replaceChildren();
  waveform(el("recording").files.length || demo.url ? [] : demo.samples);
  status("Сравни карты для выбранного участка.");
}
// Always include the released chart in blindTakes. Keep the two experimental
// arms explicit so that names, the inspector and saved votes agree.
const comparisons = {
  standard: ["follow"],
  previous: ["follow", "first"],
  upper: ["follow", "upper"],
  sustain: ["short", "long"],
  order: ["long", "order"],
  sparse: ["order"],
  backing: ["order"]
};
const experiments = {
  follow: ["Память фраз со второй атакой", {}],
  first: ["Память фраз по первой атаке", { follow: false }],
  upper: ["Память фраз с проверкой верхней полосы", { wideUpper: "tail" }],
  short: ["Верхняя полоса · короткое окно", { wideUpper: "tail" }],
  long: ["Верхняя полоса · продлённое окно", { wideUpper: "sustain" }],
  order: ["Память фраз с проверкой порядка нот", { wideUpper: "order" }]
};
const selectedComparison = () => el("inputs").querySelector("input[name=variant]:checked");

el("inputs").oninput = reset;
for (const id of Object.keys(demos)) {
  el(id).onclick = () => {
    if (demoId !== id) demo = demos[id]();
    demoId = id;
    const selected = selectedComparison();
    el("prepare").reset();
    selected.checked = true;
    if (id === "shift") el("sustain").checked = true;
    if (id === "ending") el("order").checked = true;
    if (id === "hiddenLine") el("backing").checked = true;
    if (id === "thin") el("sparse").checked = true;
    if (id === "copper") {
      el("level").value = "3";
      el("length").value = "60";
      if (selected.id === "standard") el("previous").checked = true;
    }
    el("prepare").requestSubmit();
  };
}

async function excerpt(file, from, length, signal) {
  const decoded = file || demo.url ? await decodeTrack({ file, url: demo.url }, signal, status) : null;
  const source = decoded?.buffer;
  const sampleRate = source?.sampleRate ?? demo.rate;
  const offset = Math.round(from * sampleRate);
  const size = Math.min((source?.length ?? demo.samples.length) - offset, length * sampleRate);
  if (size < 4 * sampleRate) throw Error("В конце записи осталось меньше 4 секунд. Выбери более раннее начало.");
  const buffer = new AudioBuffer({ numberOfChannels: source?.numberOfChannels ?? 1, length: size, sampleRate });
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    buffer.copyToChannel((source?.getChannelData(i) ?? demo.samples).subarray(offset, offset + size), i);
  }
  return { buffer, duration: buffer.duration, paletteId: decoded?.paletteId ?? "lab-demo" };
}

// All versions keep the same ordered heads and paths. Give identical lane
// sequences one button, retaining every algorithm name for the reveal.
function blindTakes(base, versions) {
  const distinct = [];
  let requiredTime = 0;
  for (const version of [{ name: "Исходная", notes: base.notes }, ...versions]) {
    const same = distinct.find(t => t.notes.every((n, i) => n.lane === version.notes[i].lane));
    if (same) {
      same.names.push(version.name);
      continue;
    }
    for (const other of distinct) {
      const first = other.notes.find((n, i) => n.lane !== version.notes[i].lane);
      requiredTime = Math.max(requiredTime, first.time);
    }
    distinct.push({ notes: version.notes, names: [version.name] });
  }
  for (let i = distinct.length - 1; i > 0; i--) {
    const j = Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32 * (i + 1));
    [distinct[i], distinct[j]] = [distinct[j], distinct[i]];
  }
  const letters = distinct.map((_, i) => "ABC"[i]);
  const takes = Object.fromEntries(letters.map((letter, i) => [letter, distinct[i]]));
  const key = letters.map(letter => takes[letter].names.join(" / ") + " — " + letter).join(" · ");
  return { takes, letters, requiredTime, key, blind: letters.length > 1 };
}

el("prepare").onsubmit = async event => {
  event.preventDefault();
  reset();
  const file = el("recording").files[0];
  const level = Number(el("level").value), from = el("from").valueAsNumber;
  const signal = new AbortController().signal;
  el("inputs").disabled = true;
  try {
    const input = await excerpt(file, from, el("length").valueAsNumber, signal);
    const base = await chartTrack(input, level, signal, status);
    const samples = inspectPCM(input.buffer);
    waveform(samples);
    const inspection = inspectSignal(samples);
    const mode = selectedComparison().id;
    const versions = comparisons[mode].map(id => {
      const [name, options] = experiments[id];
      return { name, ...rememberPhrases(base.notes, samples, 16000, level, { peaks: inspection.peaks, ...options }) };
    });
    if (mode === "sparse" || mode === "backing") {
      const order = versions[0];
      const sparse = (checkBacking, name) => {
        const plan = sparsePlan(samples, 16000, inspection.attacks, { checkBacking });
        return { ...preserveSparse(order, level, plan), name };
      };
      // Keep the previous comparison available with its original vote labels.
      const previous = sparse(false, "Память фраз до отбора нот");
      if (mode === "sparse") versions.push(previous);
      else {
        versions[0] = previous;
        versions.push(sparse(true, "Память фраз с проверкой мелодии на общем фоне"));
      }
    }
    const comparison = blindTakes(base, versions);
    if (Object.values(comparison.takes).some(({ notes }) =>
      inspectChart(notes).contacts.length || measureFingerDemand(notes, {}).peakIncludingTails > 2)) {
      throw Error("На участке найден конфликт жестов. Выбери другой отрывок или сложность.");
    }
    pair = { ...comparison, base, versions, from, level, played: new Set(), marks: [], signal: inspection,
      span: range(from, from + input.duration), source: file ? "Файл" : el(demoId).textContent.split(" · ")[0] };
    el("pair").hidden = false;
    el("takeA").textContent = pair.blind ? "Сыграть A" : "Сыграть исходную карту";
    el("takeB").hidden = el("verdict").hidden = el("observations").hidden = !pair.blind;
    el("takeC").hidden = el("pickC").hidden = !pair.takes.C;
    status(pair.source + " · " + pair.span + " · " + level + "★. " + (pair.blind
      ? "Пройди " + (pair.takes.C ? "A, B и C" : "A и B") + " в любом порядке. Для повтора выбери ту же букву."
      : "Различий нет. Попробуй более длинный участок с повтором или другую сложность."));
    if (!pair.blind) inspect();
    el("takeA").focus();
  } catch (error) {
    status(error.message);
  } finally {
    el("inputs").disabled = false;
  }
};

function inspect() {
  const { from, signal } = pair;
  el("inspection").hidden = false;
  el("key").textContent = pair.blind ? pair.key : "Исходная карта";
  el("inspect-version").hidden = pair.versions.length < 2;
  el("version").replaceChildren(...pair.versions.map((v, i) => new Option(v.name, i)));
  el("section").replaceChildren();
  for (const [i, s] of signal.sections.entries()) {
    el("section").add(new Option(range(from + s.start, from + s.end) + (s.bpm ? " · ≈" + Math.round(s.bpm) + " BPM" : ""), i));
  }
  showVersion();
}

function showVersion() {
  const { from } = pair;
  const memory = pair.versions[el("version").selectedIndex];
  el("summary").textContent = "Перенесено нот между дорожками — " + memory.changed + ". Время ударов и жесты сохранены.";
  el("matches").replaceChildren();
  for (const p of memory.phrases) {
    const why = p.blocked ? "оставлен исходный рисунок из-за ограничений жестов" :
      p.changed ? "переносов — " + p.changed : "совпадение без переноса";
    addRow("matches", seconds(from + p.source) + " → " + range(from + p.start, from + p.end) +
      (p.shared ? " · общих ударов — " + p.shared + " из 4" : "") +
      " · сходство спектра от " + Math.round(p.similarity * 100) + "% · " + why);
  }
  showSection();
}
el("version").onchange = showVersion;

function showSection() {
  const { base, from, signal } = pair;
  const memory = pair.versions[el("version").selectedIndex];
  const { start, end } = signal.sections[el("section").selectedIndex];
  const within = t => start <= t && t < end;
  const accents = base.accents.filter(a => within(a.time)).map(a => seconds(from + a.time));
  el("markers").textContent = "Акценты записи — " + (accents.join(", ") || "нет");
  el("notes").replaceChildren();
  for (const [i, n] of base.notes.entries()) {
    if (!within(n.time)) continue;
    const to = memory.notes[i].lane;
    let reason = "атака, выбранная исходным генератором";
    if (n.path) {
      reason = (n.path.some(p => p.lane !== n.lane) ? "слайд" : "удержание") +
        " до " + seconds(from + n.path.at(-1).time) + " · длительное звучание между атаками, исходный жест";
    } else if (n.lane !== to) reason = "повтор фразы · перенесена на дорожку " + (to + 1);
    else if (base.notes[i - 1]?.time === n.time || base.notes[i + 1]?.time === n.time) reason = "двойная нота на акценте";
    addRow("notes", seconds(from + n.time) + " · " + (n.lane + 1) + " · " + reason, "div");
  }
  if (!el("notes").childElementCount) addRow("notes", "Здесь нет игровых нот.", "div");
}
el("section").onchange = showSection;

function journal() {
  const rows = JSON.parse(localStorage.getItem(journalKey) || "[]");
  el("count").textContent = "· " + rows.length;
  el("entries").replaceChildren();
  for (const row of rows) addRow("entries", row);
  return rows;
}
el("verdict").onsubmit = event => {
  event.preventDefault();
  if (!pair?.blind || pair.played.size !== pair.letters.length || pair.revealed) return;
  const pick = new FormData(event.target).get("pick");
  if (pick !== "tie" && !pair.letters.includes(pick)) return;
  const choice = pick === "tie" ? "без разницы" : pick;
  const entry = [new Date().toLocaleString("ru"), pair.source, el("label").value.trim(), pair.span,
    pair.level + "★", pair.key, "выбор — " + choice,
    pair.marks.length ? "неуместные повторы — " + pair.marks.map(formatMark).join(", ") : "", el("comment").value.trim()].filter(Boolean).join(" · ");
  try {
    localStorage.setItem(journalKey, JSON.stringify([entry, ...journal()]));
    journal();
    status("Оценка сохранена в этом браузере.");
  } catch { status("Не удалось сохранить. Скопируй результат до выхода — " + entry); }
  pair.revealed = true;
  el("observations").hidden = true;
  el("vote").disabled = true;
  inspect();
  el("inspection").scrollIntoView({ block: "nearest" });
};
try { journal(); } catch { el("count").textContent = "· хранилище недоступно"; }
waveform(demo.samples);
