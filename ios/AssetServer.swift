import Foundation
import Network
import UniformTypeIdentifiers

// A stable, loopback-only origin for ES modules, workers, IndexedDB and streamed
// audio. Never switch to a different port when busy: that would hide saved data.
final class AssetServer {
    static let authority = "127.0.0.1:48726"
    static let start = URL(string: "http://\(authority)/index.html")!
    private let root: URL
    private let queue = DispatchQueue(label: "app.pulsewake.assets")
    private let listener: NWListener

    init() throws {
        guard let root = Bundle.main.url(forResource: "dist", withExtension: nil) else {
            throw CocoaError(.fileNoSuchFile)
        }
        self.root = root
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: 48726)
        listener = try NWListener(using: params)
    }

    func start(_ completion: @escaping (Bool) -> Void) {
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: DispatchQueue.main.async { completion(true) }
            case .failed(_): DispatchQueue.main.async { completion(false) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] client in
            guard let self else { client.cancel(); return }
            client.start(queue: self.queue)
            self.queue.asyncAfter(deadline: .now() + 10) { [weak client] in client?.cancel() }
            self.read(client, Data())
        }
        listener.start(queue: queue)
    }

    deinit { listener.cancel() }

    private func read(_ client: NWConnection, _ prefix: Data) {
        client.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, end, error in
            guard let self, let data, error == nil else { client.cancel(); return }
            let buffer = prefix + data
            guard buffer.count <= 16384 else { client.cancel(); return }
            if let stop = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let request = String(decoding: buffer[..<stop.lowerBound], as: UTF8.self)
                client.send(content: self.response(request), completion: .contentProcessed { _ in client.cancel() })
            } else if !end {
                self.read(client, buffer)
            } else {
                client.cancel()
            }
        }
    }

    private func response(_ request: String) -> Data {
        let lines = request.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ")
        let missing = Data("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".utf8)
        var headers = [String: String]()
        for line in lines.dropFirst() {
            let pair = line.split(separator: ":", maxSplits: 1)
            if pair.count == 2 { headers[pair[0].lowercased()] = pair[1].trimmingCharacters(in: .whitespaces) }
        }
        guard first.count == 3, first[0] == "GET" || first[0] == "HEAD",
              headers["host"] == Self.authority, first[1].hasPrefix("/"),
              let raw = first[1].split(separator: "?", maxSplits: 1).first?.removingPercentEncoding,
              !raw.contains("\0"), !raw.contains("\\") else { return missing }
        let path = raw == "/" ? "index.html" : String(raw.dropFirst())
        let file = root.appendingPathComponent(path).standardizedFileURL.resolvingSymlinksInPath()
        let base = root.standardizedFileURL.resolvingSymlinksInPath().path
        guard file.path.hasPrefix(base + "/"), !file.hasDirectoryPath,
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { return missing }
        let types = ["js":"text/javascript", "css":"text/css", "html":"text/html",
                     "webmanifest":"application/manifest+json", "woff2":"font/woff2", "mp3":"audio/mpeg"]
        let mime = types[file.pathExtension] ?? UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        var span = data.startIndex..<data.endIndex
        var status = "200 OK"
        var extra = ""
        if let range = headers["range"] {
            guard let part = Self.byteRange(range, length: data.count) else {
                return Data("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(data.count)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)
            }
            span = part
            status = "206 Partial Content"
            extra = "Content-Range: bytes \(part.lowerBound)-\(part.upperBound-1)/\(data.count)\r\n"
        }
        var output = Data("HTTP/1.1 \(status)\r\nContent-Type: \(mime)\r\nContent-Length: \(span.count)\r\nAccept-Ranges: bytes\r\n\(extra)Cache-Control: no-store\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n".utf8)
        if first[0] == "GET" { output.append(data[span]) }
        return output
    }

    static func byteRange(_ header: String, length: Int) -> Range<Int>? {
        guard header.hasPrefix("bytes="), length > 0 else { return nil }
        let halves = header.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard halves.count == 2 else { return nil }
        if halves[0].isEmpty {
            guard let count = Int(halves[1]), count > 0 else { return nil }
            return max(0, length - count)..<length
        }
        guard let start = Int(halves[0]), start >= 0, start < length else { return nil }
        if halves[1].isEmpty { return start..<length }
        guard let last = Int(halves[1]), last >= start else { return nil }
        return start..<(min(last, length - 1) + 1)
    }
}
