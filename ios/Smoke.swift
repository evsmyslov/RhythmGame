#if DEBUG && targetEnvironment(simulator)
import WebKit

extension GameController {
    // Only invoked on the CI simulator. Exercise the real entry point, including
    // WebKit module loading, audio decoding and the native interruption bridge.
    func smokeTest(_ browser: WKWebView) {
        let script = """
        const byId = id => document.getElementById(id);
        const wait = async (fn, reason) => {
          for (let i = 0; i < 200; i++) {
            if (fn()) return;
            await new Promise(done => setTimeout(done, 100));
          }
          throw Error(reason);
        };
        if (!document.documentElement.classList.contains('native-app')) throw Error('native bootstrap');
        const sample = await fetch('assets/tracks/glass-ferry.mp3', {headers: {Range:'bytes=0-15'}});
        if (sample.status !== 206 || (await sample.arrayBuffer()).byteLength !== 16) throw Error('audio range');
        document.querySelector('#title-pane [data-tab="maps"]').click();
        byId('play-map').click();
        await wait(() => !byId('game').hidden && byId('ready-screen').classList.contains('chart-intro'), 'load map');
        byId('start-button').click();
        await wait(() => Number(byId('game-progress').getAttribute('aria-valuenow')) > 0, 'audio clock');
        return byId('ready-title').textContent;
        """
        browser.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .failure(let error):
                self.report("FAIL \(error as NSError)")
            case .success(let title):
                self.pause()
                browser.evaluateJavaScript("!document.getElementById('pause-actions').hidden") { value, _ in
                    self.report((value as? Bool == true) ? "PASS \(String(describing: title))" : "FAIL pause")
                }
            }
        }
    }

    private func report(_ text: String) {
        let target = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("smoke.txt")
        try? text.write(to: target, atomically: true, encoding: .utf8)
    }
}
#endif
