#if DEBUG && targetEnvironment(simulator)
import WebKit

extension GameController {
    // Only invoked on the CI simulator. Exercise the real entry point, including
    // WebKit module loading, audio decoding and the native interruption bridge.
    func smokeTest(_ browser: WKWebView, mode: String) {
        if mode == "--smoke-guards" {
            Task {
                do {
                    try await checkRejectedImports(browser)
                    report(mode, "PASS empty, oversized, draft")
                } catch {
                    report(mode, "FAIL \(error as NSError)")
                }
            }
            return
        }
        let script = """
        const byId = id => document.getElementById(id);
        const wait = async (fn, reason) => {
          for (let i = 0; i < 200; i++) {
            if (fn()) return;
            await new Promise(done => setTimeout(done, 100));
          }
          throw Error(reason);
        };
        // A rejected Promise may carry an Error or DOMException which WebKit
        // cannot serialize. Send only strings, including the failing check.
        let stage = 'bootstrap';
        try {
          if (!document.documentElement.classList.contains('native-app')) throw Error('native bootstrap');
          stage = 'audio range';
          const sample = await fetch('assets/tracks/glass-ferry.mp3', {headers: {Range:'bytes=0-15'}});
          if (sample.status !== 206 || (await sample.arrayBuffer()).byteLength !== 16) throw Error('expected 16 bytes with status 206');
          const checkPicker = async id => {
            await document.fonts.ready;
            const row = document.querySelector('.source-row');
            const card = row.getBoundingClientRect();
            const button = byId(id).getBoundingClientRect();
            if (!button.width || row.scrollWidth > row.clientWidth + 1 ||
                button.left < card.left || button.right > card.right ||
                button.top < card.top || button.bottom > card.bottom) throw Error('clipped ' + id);
          };
          stage = 'selection ' + mode;
          if (mode === '--smoke-import') {
            await wait(() => !byId('file-tag').hidden, 'document handoff');
            if (byId('file-name').textContent !== 'neon-pulse.mp3' || document.body.dataset.menu !== 'custom') throw Error('song name');
            await checkPicker('replace-file');
            document.querySelector('input[name=difficulty][value="3"]').click();
            byId('generate-button').click();
          } else if (mode === '--smoke-reopen') {
            await wait(() => !byId('recent-track').hidden, 'saved track');
            if (byId('recent-title').textContent !== 'neon-pulse.mp3') throw Error('wrong recent song');
            byId('recent-play').click();
          } else {
            document.querySelector('#title-pane [data-tab="custom"]').click();
            await checkPicker('file-button');
            byId('menu-back').click();
            document.querySelector('#title-pane [data-tab="maps"]').click();
            byId('play-map').click();
          }
          stage = 'chart';
          await wait(() => !byId('game').hidden && byId('ready-screen').classList.contains('chart-intro'), 'load map');
          const title = byId('ready-title').textContent;
          if (title !== (mode === '--smoke' ? 'Glass Ferry' : 'neon-pulse.mp3')) throw Error('wrong song');
          if (mode !== '--smoke') {
            const stars = byId('ready-level').textContent.match(/★/g);
            if (stars?.length !== 3) throw Error('chart or difficulty');
          }
          stage = 'playback';
          byId('start-button').click();
          await wait(() => Number(byId('game-progress').getAttribute('aria-valuenow')) > 0, 'audio clock');
          if (mode !== '--smoke') {
            stage = 'library';
            const original = await (await fetch('assets/neon-pulse.mp3')).arrayBuffer();
            const blob = await new Promise((resolve, reject) => {
              const request = indexedDB.open('pulsewake-played');
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const db = request.result;
                const get = db.transaction('audio').objectStore('audio').getAll();
                get.onerror = () => reject(get.error);
                get.onsuccess = () => resolve(get.result.length === 1 ? get.result[0] : null);
                db.close();
              };
            });
            const digest = async data => String(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
            if (!blob || await digest(await blob.arrayBuffer()) !== await digest(original)) throw Error('saved audio bytes');
          }
          return 'PASS ' + title;
        } catch (error) {
          return 'FAIL ' + stage + ': ' + String(error?.message ?? error);
        }
        """
        browser.callAsyncJavaScript(script, arguments: ["mode": mode], in: nil, in: .page) { result in
            switch result {
            case .failure(let error):
                self.report(mode, "FAIL WebKit \(error as NSError)")
            case .success(let value):
                let expected = mode == "--smoke" ? "PASS Glass Ferry" : "PASS neon-pulse.mp3"
                guard let message = value as? String, message == expected else {
                    let issue = value as? String ?? ""
                    self.report(mode, issue.hasPrefix("FAIL ") ? issue : "FAIL unexpected script result")
                    return
                }
                self.pause()
                browser.evaluateJavaScript("!document.getElementById('pause-actions').hidden") { value, error in
                    if let error {
                        self.report(mode, "FAIL pause \(error as NSError)")
                    } else {
                        self.report(mode, (value as? Bool == true) ? message : "FAIL pause")
                    }
                }
            }
        }
    }

    private enum CheckError: Error { case acceptedInvalidSong, changedDraft }

    private func checkRejectedImports(_ browser: WKWebView) async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp3")
        try Data().write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        func expect(_ issue: SongImport.Failure) async throws {
            do {
                try await SongImport.open(file, in: browser)
                throw CheckError.acceptedInvalidSong
            } catch let error as SongImport.Failure {
                guard error == issue else {
                    throw NSError(domain: "Pulsewake.import", code: 1,
                                  userInfo: [NSLocalizedDescriptionKey: "Expected \(issue), got \(error)"])
                }
            }
        }
        try await expect(.empty)
        let handle = try FileHandle(forWritingTo: file)
        try handle.truncate(atOffset: 60 * 1024 * 1024 + 1)
        try handle.close()
        // Reuse the same URL to catch stale size metadata from the empty file.
        try await expect(.tooLarge)
        // Draft protection must run before reading even a very large song.
        _ = try await browser.evaluateJavaScript("document.getElementById('track-url').value = 'https://example.org/draft'")
        try await expect(.draft)
        let value = try await browser.evaluateJavaScript("document.getElementById('track-url').value")
        guard value as? String == "https://example.org/draft" else { throw CheckError.changedDraft }
    }

    func report(_ mode: String, _ text: String) {
        let target = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(mode + ".txt")
        try? text.write(to: target, atomically: true, encoding: .utf8)
    }
}
#endif
