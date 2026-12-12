import Foundation
import UniformTypeIdentifiers
import WebKit

/// A document supplied by iOS goes straight to the existing file input. Never
/// expose a user's song via the loopback server, a path in JS or a global bridge.
enum SongImport {
    enum Failure: Error {
        case busy, draft, tooLarge, unreadable, multiple, unsupported, empty, transfer

        func message(ru: Bool) -> String {
            switch self {
            case .busy:
                return ru ? "Вернись в меню и открой файл ещё раз." :
                    "Return to the menu and open the file again."
            case .draft:
                return ru ? "В «Своей музыке» уже есть файл или ссылка. Убери их перед открытием новой песни." :
                    "Clear the current file or link in My music before opening another song."
            case .tooLarge:
                return ru ? "Выбери аудиофайл до 60 МБ." : "Choose an audio file up to 60 MB."
            case .multiple:
                return ru ? "Открой одну песню за раз." : "Open one song at a time."
            case .unreadable, .unsupported, .empty, .transfer:
                return ru ? "Не удалось открыть песню. Проверь доступ к файлу или выбери его в «Своей музыке»." :
                    "Could not open the song. Check access or choose the file in My music."
            }
        }
    }

    private static let limit = 60 * 1024 * 1024 // Same limit as dist/audio.js.

    // Coordinate the read off the main thread, including downloads from Files.
    private static func read(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        var coordinationError: NSError?
        var result: Result<Data, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { file in
            result = Result {
                // A provider can update the same URL between attempts. Its cached
                // resource values need not reflect the file we are about to read.
                let meta = try FileManager.default.attributesOfItem(atPath: file.path)
                guard meta[.type] as? FileAttributeType == .typeRegular else { throw Failure.unreadable }
                let handle = try FileHandle(forReadingFrom: file)
                defer { try? handle.close() }
                let length = try handle.seekToEnd()
                guard length > 0 else { throw Failure.empty }
                guard length <= UInt64(limit) else { throw Failure.tooLarge }
                try handle.seek(toOffset: 0)
                let size = Int(length)
                guard let data = try handle.read(upToCount: size + 1), data.count == size else { throw Failure.unreadable }
                return data
            }
        }
        if let error = coordinationError { throw error }
        guard let result else { throw Failure.unreadable }
        return try result.get()
    }

    // Check again at delivery: the player can start a game, pick a different
    // file or paste a URL while an iCloud provider is still preparing the song.
    private static let check = """
    const el = id => document.getElementById(id);
    if (document.hidden || !el('game').hidden || !el('generation-status').hidden ||
        document.querySelector('dialog[open]') || el('play-map').disabled ||
        document.querySelector('.history-play:disabled, #recent-play:disabled')) return 'busy';
    if (!el('file-tag').hidden || el('track-url').value.trim()) return 'draft';
    """

    private static let append = """
    const binary = atob(chunk);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    window.parts.push(new Blob([bytes]));
    return 'ok';
    """

    private static let deliver = """
    const file = new File(window.parts, filename, {type: mime});
    if (file.size !== size) return 'failed';
    const transfer = new DataTransfer();
    transfer.items.add(file);
    document.querySelector('#title-pane [data-tab="custom"]').click();
    const input = el('track-file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    return !el('file-tag').hidden && el('file-name').textContent === filename ? 'ok' : 'failed';
    """

    @MainActor
    static func open(_ url: URL, in web: WKWebView) async throws {
        guard url.isFileURL, let type = UTType(filenameExtension: url.pathExtension),
              type.conforms(to: .audio) else { throw Failure.unsupported }
        let world = WKContentWorld.world(name: "PulsewakeDocument")
        func run(_ script: String, _ args: [String: Any] = [:]) async throws {
            guard let page = web.url, page.scheme == AssetServer.start.scheme,
                  page.host == AssetServer.start.host, page.port == AssetServer.start.port,
                  page.path == AssetServer.start.path else { throw Failure.busy }
            // The overload with two "in:" labels returns Void. Await its callback
            // so each chunk is acknowledged before sending the next one.
            let value: String = try await withCheckedThrowingContinuation { continuation in
                web.callAsyncJavaScript(script, arguments: args, in: nil, in: world) { result in
                    continuation.resume(with: result.map { $0 as? String ?? "failed" })
                }
            }
            switch value {
            case "ok": return
            case "busy": throw Failure.busy
            case "draft": throw Failure.draft
            default: throw Failure.transfer
            }
        }

        try await run(check + "\nreturn 'ok';")
        let bytes = try await Task.detached(priority: .userInitiated) { try read(url) }.value
        try await run(check + "\nwindow.parts = []; return 'ok';")
        defer { web.evaluateJavaScript("delete window.parts", in: nil, in: world, completionHandler: nil) }
        // Keep transient strings bounded. Only a single chunk crosses WebKit at a time.
        let chunkSize = 192 * 1024
        for start in stride(from: 0, to: bytes.count, by: chunkSize) {
            let end = min(start + chunkSize, bytes.count)
            try await run(append, ["chunk": bytes[start..<end].base64EncodedString()])
        }
        try await run(check + "\n" + deliver, [
            "filename": url.lastPathComponent, "mime": type.preferredMIMEType ?? "application/octet-stream",
            "size": bytes.count
        ])
    }
}
