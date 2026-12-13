// The app uses these outcomes for both chart generation and MP3 export.
// Media durations belong to the decoded audio or the player, never to the
// catalogue entry: a preview may be much shorter than its parent recording.
/**
 * @typedef {{provider: string, url: string, id?: string}} Reference
 * @typedef {{title: string, url: string}} Recording
 * @typedef {{provider: string, title: string}} Metadata
 * @typedef {Metadata & {kind: "FullAudio", mediaUrl: string | null}} FullAudio
 * @typedef {Metadata & {kind: "Preview", mediaUrl: string}} Preview
 * @typedef {Metadata & {kind: "EmbedOnly", reference: Reference, preview: boolean}} EmbedOnly
 * @typedef {Metadata & {kind: "Unsupported", reason: "restricted" | "unavailable" | "export"}} Unsupported
 * @typedef {Metadata & {kind: "Error", reason: "network" | "timeout" | "invalid", fallback?: EmbedOnly}} ImportError
 * @typedef {Metadata & {kind: "Collection", choices: Recording[]}} Collection
 * @typedef {FullAudio | Preview | EmbedOnly | Unsupported | ImportError | Collection} ImportResult
 * @typedef {{reference: Reference, status: string, title?: string, artist?: string,
 *   reason?: string, mediaUrl?: string, choices?: Recording[]}} ProviderReply
 */

/** @param {string} provider @param {string} title @param {string | null} [mediaUrl] @returns {FullAudio} */
export function fullAudio(provider, title, mediaUrl = null) {
  return { kind: "FullAudio", provider, title, mediaUrl };
}

/** @param {Reference} reference @param {Metadata} metadata @param {boolean} [preview] @returns {EmbedOnly} */
export function playerOnly(reference, metadata, preview = false) {
  return { kind: "EmbedOnly", provider: metadata.provider, title: metadata.title, reference, preview };
}

/** @param {ProviderReply} reply @returns {ImportResult} */
export function providerResult(reply) {
  const { reference, reason, status, mediaUrl } = reply;
  const provider = reference.provider;
  const title = [reply.artist, reply.title].filter(s => typeof s === "string" && s.trim()).join(" — ");
  const meta = { provider, title };
  const canEmbed = provider === "Spotify" || provider === "SoundCloud" || provider === "YouTube";
  if ((status === "error" || status === "embed-only") && (reason === "network" || reason === "timeout")) {
    return { ...meta, kind: "Error", reason, fallback: canEmbed ? playerOnly(reference, meta) : undefined };
  }
  if (status === "blocked") {
    if (provider === "Internet Archive" && reason === "choose-track" && Array.isArray(reply.choices) && reply.choices.length) {
      return { ...meta, kind: "Collection", choices: reply.choices };
    }
    return { ...meta, kind: "Unsupported", reason: reason === "restricted" ? "restricted" : "unavailable" };
  }
  if (status === "embed-only" && canEmbed) return playerOnly(reference, meta);
  if (typeof mediaUrl === "string" && mediaUrl) {
    if (status === "preview") return { ...meta, kind: "Preview", mediaUrl };
    if (status === "downloadable") return fullAudio(provider, title, mediaUrl);
  }
  return { ...meta, kind: "Error", reason: "invalid" };
}

/** @param {ImportResult} result @param {"game" | "save"} intent @returns {ImportResult} */
export function forIntent(result, intent) {
  if (intent === "save" && result.kind === "EmbedOnly") {
    return { kind: "Unsupported", reason: "export", provider: result.provider, title: result.title };
  }
  if (intent === "save" && result.kind === "Error") return { ...result, fallback: undefined };
  return result;
}
