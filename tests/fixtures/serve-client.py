"""Serve Playwright's selected client directory and one same-origin audio probe."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class ClientHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        # The AudioWorklet loader bypasses page.route in Chromium.
        if path == "/__pw/pcm-marker-worklet.js":
            return str(Path(__file__).with_name("pcm-marker-worklet.js"))
        return super().translate_path(path)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 4173), ClientHandler) as server:
        server.serve_forever()
