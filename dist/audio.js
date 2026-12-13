import { t } from "./i18n.js?v=51";
import { linkedMedia } from "./track-links.js?v=22";

const maxBytes = 60 * 1024 * 1024;
const maxVideoBytes = 180 * 1024 * 1024;
export const maxDuration = 10 * 60;
const demoURL = new URL("./assets/neon-pulse.mp3", import.meta.url);

export const difficulties = {
  1: { name: "Легко", stars: "★", approach: 1.95, window: .25, perfectWindow: .083, slideGrace: .18 },
  2: { name: "Средне", stars: "★★", approach: 1.55, window: .225, perfectWindow: .067, slideGrace: .15 },
  3: { name: "Сложно", stars: "★★★", approach: 1.24, window: .20, perfectWindow: .054, slideGrace: .15 },
  4: { name: "Эксперт", stars: "★★★★", approach: 1.12, window: .18, perfectWindow: .046, slideGrace: .15 },
  5: { name: "Мастер", stars: "★★★★★", approach: 1.02, window: .165, perfectWindow: .041, slideGrace: .15 }
};

// Native decodeAudioData keeps allocating PCM after cancellation. Hold the
// slot until it settles. Cancelled retries leave the queue before a local
// file is read, even when the decoder is still finishing the first attempt.
let decoding = false;
const waiting = new Set();
function waitForDecoder(signal) {
  return new Promise((resolve, reject) => {
    const resume = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const cancel = () => {
      waiting.delete(resume);
      reject(signal.reason);
    };
    waiting.add(resume);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export async function decodeTrack({ file, url, demo, keepAudio = false }, signal, update) {
  signal.throwIfAborted();
  update(file ? "Читаем файл…" : "Загружаем аудио…");
  // Network requests and embedded players do not occupy the decoder.
  const media = file ? null : await download(demo ? demoURL : url, signal);
  signal.throwIfAborted();
  if (media?.reference) return media;
  if (decoding) {
    update(t("Завершаем обработку прошлого трека…", "Finishing the previous track…"));
    signal.throwIfAborted();
    await waitForDecoder(signal);
  }
  decoding = true;
  try {
    signal.throwIfAborted();
    const video = file && (file.type.startsWith("video/") || (!file.type.startsWith("audio/") && /\.(mp4|mov|m4v|webm)$/i.test(file.name)));
    const bytes = file ? await readFile(file, video, signal) : media;
    signal.throwIfAborted();
    return await decodeBytes(bytes, { file, video, demo, keepAudio }, signal, update);
  } finally {
    const next = waiting.values().next().value;
    if (next) {
      waiting.delete(next);
      next();
    } else decoding = false;
  }
}

async function decodeBytes(bytes, { file, video, demo, keepAudio }, signal, update) {
  const paletteId = await fingerprint(bytes);
  signal.throwIfAborted();
  update(video ? "Извлекаем звуковую дорожку…" : "Разбираем звук…");

  const originalAudio = keepAudio && !demo ? new Blob([bytes], { type: file?.type || "" }) : null;
  let buffer;
  try {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    buffer = await new Offline(1, 1, 32000).decodeAudioData(bytes);
  } catch (error) {
    if (error instanceof RangeError || error.name === "OutOfMemoryError") throw error;
    throw new Error(video
      ? "Не удалось прочитать звук из видео. Попробуй MP4 со звуком AAC или аудиофайл MP3."
      : "Не удалось прочитать аудио. Попробуй файл в формате MP3, M4A или WAV.");
  }
  signal.throwIfAborted();
  if (buffer.duration < 1) throw new Error("Выбери аудио длительностью хотя бы одну секунду.");
  if (buffer.duration > maxDuration) throw new Error("Выбери трек длительностью до 10 минут.");

  return { buffer, originalAudio, songId: (demo ? "neon-pulse" : paletteId) + "-v2", paletteId, duration: buffer.duration };
}

export async function chartTrack(decoded, difficulty, signal, update) {
  signal.throwIfAborted();
  if (decoded.reference) return { ...decoded, difficulty };
  const { buffer } = decoded;
  update("Генерируем ноты…");
  const { notes, accents, climaxes, brightness, introGrid, pulseChart } = await scanAudio(buffer, difficulty, signal);
  if (!notes.length) throw new Error("В этом аудио не нашлось слышимых нот или ударов для уровня.");
  return {
    ...decoded,
    difficulty,
    notes,
    pulseChart,
    accents,
    climaxes,
    brightness,
    bpm: introGrid?.bpm,
    beatPhase: introGrid?.phase ?? notes[0].time,
    duration: buffer.duration
  };
}

async function fingerprint(buffer) {
  const bytes = new Uint8Array(buffer);
  const size = Math.min(16384, bytes.length);
  const sample = new Uint8Array(8 + size * 3);
  new DataView(sample.buffer).setFloat64(0, bytes.length);
  const middle = Math.floor((bytes.length - size) / 2);
  sample.set(bytes.subarray(0, size), 8);
  sample.set(bytes.subarray(middle, middle + size), 8 + size);
  sample.set(bytes.subarray(bytes.length - size), 8 + size * 2);
  const digest = await crypto.subtle.digest("SHA-256", sample);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function readFile(file, video, signal) {
  if (file.size > (video ? maxVideoBytes : maxBytes)) {
    throw new Error(video ? "Выбери видео размером до 180 МБ." : "Выбери аудиофайл размером до 60 МБ.");
  }
  // Blob.arrayBuffer() keeps reading even after the user cancels. Let the
  // next request take the decoder as soon as FileReader stops.
  const reader = typeof FileReader === "undefined" ? null : new FileReader();
  const cancel = () => reader.abort();
  try {
    if (!reader) return await file.arrayBuffer();
    return await new Promise((resolve, reject) => {
      reader.onloadend = () => {
        if (signal.aborted) reject(signal.reason);
        else if (reader.error) reject(reader.error);
        else resolve(reader.result);
      };
      signal.addEventListener("abort", cancel, { once: true });
      reader.readAsArrayBuffer(file);
    });
  } catch (error) {
    signal.throwIfAborted();
    if (["NotReadableError", "NotFoundError", "NotAllowedError", "SecurityError"].includes(error.name)) {
      throw new DOMException(t("Файл недоступен. Выбери его снова.", "File unavailable. Choose it again."), "NotReadableError");
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (reader) reader.onloadend = null;
  }
}

async function download(url, signal) {
  const request = new AbortController();
  let response;
  const cancel = () => request.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => request.abort(new DOMException("Загрузка заняла слишком много времени. Попробуй файл с телефона.", "TimeoutError")), 45000);
  try {
    signal.throwIfAborted();
    let address = url;
    for (let page = 0; page < 2; page++) {
      try {
        response = await fetch(address, { signal: request.signal, credentials: "same-origin" });
      } catch (error) {
        if (error instanceof TypeError && address.origin !== location.origin && !request.signal.aborted) {
          // A media element can play many cross-origin files whose bytes the browser cannot read.
          return { reference: { provider: "Аудио", url: address.href } };
        }
        throw error;
      }
      if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) break;
      if (page === 1) throw new Error("На странице не нашлось доступной звуковой дорожки.");
      const html = await readBytes(response, 2 * 1024 * 1024, "Страница с треком слишком большая.");
      address = linkedMedia(new TextDecoder().decode(html), response.url);
      if (!address) throw new Error("На странице не нашлось аудио. Вставь ссылку на отдельный трек или выбери файл.");
    }
    if (!response.ok) throw new Error("Аудио по этой ссылке недоступно. Проверь ссылку или выбери файл.");
    const type = response.headers.get("Content-Type")?.toLowerCase();
    if (type?.includes("text/html") || type?.includes("application/json")) {
      throw new Error("Ссылка ведёт на веб-страницу. Вставь прямую ссылку на аудио или выбери файл.");
    }
    const limit = type?.startsWith("video/") ? maxVideoBytes : maxBytes;
    return await readBytes(response, limit, limit === maxVideoBytes ? "Выбери видео размером до 180 МБ." : "Выбери аудиофайл размером до 60 МБ.");
  } catch (error) {
    if (request.signal.aborted) throw request.signal.reason;
    if (error instanceof TypeError) {
      throw new Error("Браузер не смог загрузить аудио по этой ссылке. Проверь доступ к файлу или загрузи его с телефона.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
    // A rejected status, MIME type or size can leave fetch downloading a
    // response we never started reading. readBytes owns streams it opened.
    if (response?.body && !response.bodyUsed) response.body.cancel().catch(() => {});
  }
}

async function readBytes(response, limit, tooLarge) {
  if (Number(response.headers.get("Content-Length")) > limit) {
    throw new Error(tooLarge);
  }
  if (!response.body) {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > limit) throw new Error(tooLarge);
    return bytes;
  }

  // Reserve only address space until bytes arrive. Older engines, streams
  // without BYOB and devices unable to reserve the limit use the chunk path.
  if (typeof ArrayBuffer.prototype.transferToFixedLength === "function" &&
      typeof ArrayBuffer.prototype.resize === "function") {
    let bytes, reader;
    try {
      bytes = new ArrayBuffer(0, { maxByteLength: limit });
      reader = response.body.getReader({ mode: "byob" });
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    }
    if (reader) return readIntoBuffer(reader, bytes, tooLarge);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error(tooLarge);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Blob(chunks).arrayBuffer();
}

// Each read transfers the scratch buffer. Use the returned buffer for the
// next read, even after short packets. Never trust Content-Length for sizing.
async function readIntoBuffer(reader, bytes, tooLarge) {
  try {
    const output = new Uint8Array(bytes);
    let scratch = new ArrayBuffer(64 * 1024);
    while (true) {
      const { value, done } = await reader.read(new Uint8Array(scratch));
      if (done) return bytes.transferToFixedLength();
      const offset = bytes.byteLength;
      if (value.byteLength > bytes.maxByteLength - offset) throw new Error(tooLarge);
      bytes.resize(offset + value.byteLength);
      output.set(value, offset);
      scratch = value.buffer;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function monoSamples(buffer) {
  const first = buffer.getChannelData(0);
  const second = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : first;
  const samples = new Float32Array(Math.floor(first.length / 2));
  for (let i = 0, frame = 0; i < samples.length; i++, frame += 2) {
    samples[i] = (first[frame] + first[frame + 1]) * .35 + (second[frame] + second[frame + 1]) * .15;
  }

  return samples;
}

// Keep one idle analysis worker for a quick difficulty change. The lookup does
// not own the decoded AudioBuffer. In-flight calls always have exclusive workers.
let availableWorker = null;
let workersByBuffer = new WeakMap();
let idleTimer;
let generation = 0;
function discardIdle(lease) {
  clearTimeout(idleTimer);
  if (availableWorker && availableWorker !== lease) availableWorker.terminate();
  availableWorker = null;
  workersByBuffer = new WeakMap();
}
function leavePage() {
  generation++;
  discardIdle();
}
// A difficulty change reuses the same AudioBuffer. Returning to the menu
// discards it, so its analysis cannot be reused on the next import.
globalThis.document?.addEventListener?.("pulsewake-menu", leavePage);
globalThis.addEventListener?.("pagehide", leavePage);
globalThis.document?.addEventListener?.("visibilitychange", () => {
  if (document.hidden) leavePage();
});

async function scanAudio(buffer, difficulty, signal) {
  signal.throwIfAborted();
  const request = ++generation;
  let worker = workersByBuffer.get(buffer);
  discardIdle(worker);
  try {
    let chart;
    if (worker) {
      try {
        chart = await requestChart(worker, { difficulty, reuse: true }, [], signal);
      } catch (error) {
        // A discarded or failed idle worker gets one fresh analysis. An aborted
        // generation must never restart in the background.
        worker.terminate();
        worker = null;
        signal.throwIfAborted();
        // Retrying a failed allocation would allocate a fresh copy of the PCM.
        if (error instanceof RangeError) throw error;
      }
    }
    if (!worker) {
      worker = new Worker(new URL("./chart-worker.js?v=63", import.meta.url), { type: "module" });
      const samples = monoSamples(buffer);
      chart = await requestChart(worker, { samples, sampleRate: buffer.sampleRate / 2, difficulty, retain: true },
        [samples.buffer], signal);
    }
    if (chart.notes.length && request === generation && !document.hidden) {
      availableWorker = worker;
      workersByBuffer.set(buffer, worker);
      idleTimer = setTimeout(discardIdle, 90000);
      worker = null;
    }
    return chart;
  } finally {
    worker?.terminate();
  }
}

function requestChart(worker, message, transfers, signal) {
  return new Promise((resolve, reject) => {
    function settle(action, value) {
      signal.removeEventListener("abort", cancel);
      worker.removeEventListener("error", workerError);
      worker.removeEventListener("messageerror", workerError);
      worker.removeEventListener("message", receive);
      action(value);
    }
    function cancel() { settle(reject, signal.reason); }
    function workerError() {
      settle(reject, new Error("Не удалось запустить анализ аудио. Попробуй открыть игру в обновлённом браузере."));
    }
    function receive({ data }) {
      if (data.error) settle(reject, data.memory ? new RangeError() : new Error(data.error));
      else settle(resolve, data);
    }
    signal.addEventListener("abort", cancel, { once: true });
    worker.addEventListener("message", receive);
    worker.addEventListener("error", workerError);
    worker.addEventListener("messageerror", workerError);
    try {
      worker.postMessage(message, transfers);
    } catch (error) {
      settle(reject, error);
    }
  });
}
