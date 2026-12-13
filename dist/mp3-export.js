import { t } from "./i18n.js?v=51";

function conversionError() {
  return new Error(t("Не удалось преобразовать трек в MP3.", "Could not convert this track to MP3."));
}

export function exportErrorMessage(error) {
  if (error.name === "RangeError" || error.name === "OutOfMemoryError") {
    return t("Не хватает памяти. Закрой другие приложения или выбери трек покороче.",
      "Not enough memory. Close other apps or choose a shorter track.");
  }
  if (error.name === "QuotaExceededError") {
    return t("Не хватило места для MP3. Освободи место и повтори.", "Not enough storage for the MP3. Free up space and retry.");
  }
  return t(error.message || conversionError().message);
}

function saveError() {
  return new Error(t("Не удалось сохранить MP3.", "Could not save the MP3."));
}

function cancelled() {
  return new DOMException("Cancelled", "AbortError");
}

export function encodeMp3(buffer, { signal, onProgress } = {}) {
  if (!buffer?.length || !buffer.numberOfChannels) return Promise.reject(conversionError());
  if (signal?.aborted) return Promise.reject(cancelled());
  return new Promise((resolve, reject) => {
    const channels = Math.min(2, buffer.numberOfChannels);
    const input = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const worker = new Worker(new URL("./mp3-worker.js?v=55", import.meta.url));
    const encoded = [];
    // The worker requests one block at a time, so PCM memory stays bounded on a phone.
    const frames = 1152 * 16;
    let offset = 0;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); reject(cancelled()); };
    const fail = error => {
      cleanup();
      reject(error instanceof RangeError || error?.name === "QuotaExceededError" ? error : conversionError());
    };
    const send = (message, transfer = []) => {
      clearTimeout(timer);
      timer = setTimeout(fail, 30000);
      worker.postMessage(message, transfer);
    };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    function next(data) {
      if (data.type === "failed") { fail(data.memory ? new RangeError() : undefined); return; }
      if (data.bytes?.length) encoded.push(data.bytes);
      if (data.type === "done") {
        const blob = new Blob(encoded, { type: "audio/mpeg" });
        onProgress?.(1);
        cleanup();
        resolve(blob);
        return;
      }
      onProgress?.(offset / buffer.length);
      if (signal?.aborted) return;
      if (offset >= buffer.length) { send({ type: "end" }); return; }
      const end = Math.min(offset + frames, buffer.length);
      const mix = channel => {
        const block = input[channel].slice(offset, end);
        const count = Math.ceil((input.length - channel) / channels);
        for (let c = channel + channels; c < input.length; c += channels) {
          for (let i = 0; i < block.length; i++) block[i] += input[c][offset + i];
        }
        if (count > 1) {
          for (let i = 0; i < block.length; i++) block[i] /= count;
        }
        return block;
      };
      const left = mix(0);
      const right = channels === 2 ? mix(1) : null;
      offset = end;
      send({ type: "samples", left, right }, right ? [left.buffer, right.buffer] : [left.buffer]);
    }
    worker.onmessage = ({ data }) => {
      try { next(data); } catch (error) { fail(error); }
    };
    try { send({ type: "start", channels, sampleRate: buffer.sampleRate }); }
    catch (error) { fail(error); }
  });
}

function filenameFor(value) {
  let name = (value || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().replace(/\.mp3$/i, "").trim();
  if (!name || /^\.+$/.test(name)) name = "Pulsewake";
  return name.slice(0, 100) + ".mp3";
}

let writing = false;
const retryTransfer = Symbol("retry MP3 transfer");

export function transferLabel(fraction, retry) {
  if (retry) return t("Ждём ответа Android", "Waiting for Android") + " · " + Math.floor(fraction * 100) + "%";
  return fraction === 1 ? t("Сохранение MP3…", "Saving MP3…")
    : t("Передача MP3 · ", "Sending MP3 · ") + Math.floor(fraction * 100) + "%";
}

async function androidSave(blob, filename, signal, onTransfer) {
  const port = window.pulsewakeFilePort;
  if (!port || window !== window.top || writing) throw saveError();
  const id = crypto.randomUUID();
  let waiting;
  let confirmed = 0;
  const request = async message => {
    let offer, timeout, stalled = false;
    try {
      await new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        // After "save" Android may already be writing the destination.
        // Never offer a second save or time out the system picker.
        if (message.type !== "save") {
          if (onTransfer) offer = setTimeout(() => {
            stalled = true;
            onTransfer(confirmed, () => reject(retryTransfer));
          }, 4000);
          timeout = setTimeout(() => reject(new Error(t("Android не ответил. Повтори передачу MP3.",
            "Android did not respond. Try sending the MP3 again."))), 30000);
        }
        port.postMessage(JSON.stringify({ ...message, id }));
      });
    } finally {
      clearTimeout(offer);
      clearTimeout(timeout);
      waiting = null;
      if (stalled) onTransfer(confirmed);
    }
  };
  const receive = ({ data }) => {
    let response;
    try { response = JSON.parse(data); } catch { return; }
    if (response?.id !== id || !waiting) return;
    if (response.status === "ok") waiting.resolve();
    else if (response.status === "memory") waiting.reject(new RangeError());
    else if (response.status === "space") waiting.reject(new DOMException("Storage full", "QuotaExceededError"));
    else waiting.reject(response.status === "cancelled" ? cancelled() : saveError());
  };
  const abort = () => waiting?.reject(cancelled());
  writing = true;
  try {
    port.addEventListener("message", receive);
    port.start();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) throw cancelled();
    onTransfer?.(0);
    if (signal?.aborted) throw cancelled();
    await request({ type: "begin", filename, size: blob.size });
    let percent = 0;
    // Android WebMessage uses strings. Send small base64 blocks with native acknowledgements.
    for (let offset = 0; offset < blob.size; offset += 49152) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + 49152).arrayBuffer());
      if (signal?.aborted) throw cancelled();
      let binary = "";
      for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
      await request({ type: "chunk", bytes: btoa(binary) });
      if (signal?.aborted) throw cancelled();
      // Only count acknowledged bytes. A long track can require several hundred messages.
      confirmed = (offset + bytes.length) / blob.size;
      if (Math.floor(confirmed * 100) > percent) {
        percent = Math.floor(confirmed * 100);
        onTransfer?.(confirmed);
      }
    }
    if (signal?.aborted) throw cancelled();
    await request({ type: "save" });
  } catch (error) {
    try { port.postMessage(JSON.stringify({ type: "cancel", id })); } catch { /* Disconnected WebView. */ }
    throw error;
  } finally {
    writing = false;
    signal?.removeEventListener("abort", abort);
    port.removeEventListener("message", receive);
  }
}

export async function saveMp3Blob(blob, { filename, signal, onTransfer } = {}) {
  if (!blob?.size) throw saveError();
  if (signal?.aborted) throw cancelled();
  const name = filenameFor(filename);
  if (location.origin === "https://appassets.androidplatform.net") {
    // Only an explicit retry can restart a pre-picker transfer. Reuse the
    // encoded bytes, but cancel the previous ID before opening a new one.
    for (;;) {
      try {
        return await androidSave(blob, name, signal, onTransfer);
      } catch (error) {
        if (error !== retryTransfer) throw error;
        signal?.throwIfAborted();
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

export function exportMp3(buffer, options = {}) {
  // Android may keep the file picker open indefinitely. Only the encoded
  // blob and save options need to survive that wait, never the source PCM.
  return encodeMp3(buffer, options).then(blob => saveMp3Blob(blob, options));
}
