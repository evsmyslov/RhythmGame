import UIKit
import AVFoundation
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let game = GameController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = game
        self.window = window
        window.makeKeyAndVisible()
        game.receive(options.urlContexts.map { $0.url })
        #if DEBUG && targetEnvironment(simulator)
        // Feed the same cold-start queue as Files without requiring an iCloud account.
        if CommandLine.arguments.contains("--smoke-import"),
           let song = Bundle.main.url(forResource: "neon-pulse", withExtension: "mp3", subdirectory: "dist/assets") {
            game.receive([song])
        }
        #endif
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        game.receive(contexts.map { $0.url })
    }

    func sceneWillResignActive(_ scene: UIScene) { game.pause() }
    func sceneDidBecomeActive(_ scene: UIScene) { game.resume() }
}

final class GameController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var server: AssetServer?
    private var web: WKWebView!
    private var interruption: NSObjectProtocol?
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var active = false
    private var pageReady = false
    private var retriedStartup = false
    private var startupID = UUID()
    private var pending: [URL] = []
    private var importing = false
    private var importError: SongImport.Failure?

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { [.bottom] }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.06, green: 0.08, blue: 0.17, alpha: 1)
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "Pulsewake-iOS/1"
        web = WKWebView(frame: view.bounds, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.navigationDelegate = self
        web.uiDelegate = self
        view.addSubview(web)
        let audio = AVAudioSession.sharedInstance()
        try? audio.setCategory(.playback, mode: .default)
        interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification,
            object: audio, queue: .main) { [weak self] notification in
            guard let code = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
            if code == AVAudioSession.InterruptionType.began.rawValue {
                self?.pause()
            } else if self?.view.window?.windowScene?.activationState == .foregroundActive {
                self?.resume()
            }
        }
        launch()
    }

    deinit {
        if let interruption { NotificationCenter.default.removeObserver(interruption) }
    }

    private func launch() {
        pageReady = false
        retriedStartup = false
        do {
            let assets = try AssetServer()
            server = assets
            assets.start { [weak self, weak assets] ready in
                guard let self, let assets, self.server === assets else { return }
                if ready { self.web.load(URLRequest(url: AssetServer.start)) }
                else { self.unavailable() }
            }
        } catch { unavailable() }
    }

    private func unavailable() {
        server = nil
        let ru = Locale.preferredLanguages.first?.hasPrefix("ru") == true
        let alert = UIAlertController(title: "Pulsewake", message: ru ? "Не удалось открыть игру." : "Could not open the game.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: ru ? "Повторить" : "Retry", style: .default) { [weak self] _ in self?.launch() })
        present(alert, animated: true)
    }

    func pause() {
        active = false
        web?.evaluateJavaScript("window.dispatchEvent(new Event('pulsewake-pause'))")
        web?.pauseAllMediaPlayback()
    }

    func resume() {
        active = true
        // JS only resumes lobby music. A suspended attempt needs a new user gesture.
        web?.evaluateJavaScript("window.dispatchEvent(new Event('pulsewake-resume'))")
        handleDocuments()
    }

    func receive(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        pending.append(contentsOf: urls)
        handleDocuments()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        handleDocuments()
    }

    private func handleDocuments() {
        guard pageReady, active, !importing, presentedViewController == nil else { return }
        if pending.count > 1 {
            pending.removeAll()
            importError = .multiple
        }
        if let issue = importError {
            importError = nil
            let ru = Locale.preferredLanguages.first?.hasPrefix("ru") == true
            let alert = UIAlertController(title: "Pulsewake", message: issue.message(ru: ru), preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self, weak alert] _ in
                // Another file can arrive while the first alert is visible.
                alert?.dismiss(animated: true) { self?.handleDocuments() }
            })
            present(alert, animated: true)
            return
        }
        guard let url = pending.popLast() else { return }
        importing = true
        Task {
            do { try await SongImport.open(url, in: web) }
            catch {
                #if DEBUG && targetEnvironment(simulator)
                if CommandLine.arguments.contains("--smoke-import") {
                    report("--smoke-import", "FAIL document import: \(error as NSError)")
                }
                #endif
                importError = (error as? SongImport.Failure) ?? .unreadable
            }
            importing = false
            handleDocuments()
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Navigation alone does not prove app.js and its imports have run. Keep
        // Files URLs queued until the game's own handlers are installed.
        let id = UUID()
        startupID = id
        let check = """
        for (let i = 0; i < 50; i++) {
          if (document.documentElement.classList.contains('native-app') &&
              typeof window.pulsewakeBack === 'function') return true;
          await new Promise(done => setTimeout(done, 100));
        }
        return false;
        """
        webView.callAsyncJavaScript(check, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self, self.startupID == id else { return }
            if case .success(let value) = result, value as? Bool == true {
                self.finishStartup()
            } else if !self.retriedStartup {
                self.retriedStartup = true
                self.web.reload()
            } else {
                self.unavailable()
            }
        }
    }

    private func finishStartup() {
        retriedStartup = false
        pageReady = true
        if !active { pause() }
        handleDocuments()
        #if DEBUG && targetEnvironment(simulator)
        if let mode = CommandLine.arguments.first(where: { ["--smoke", "--smoke-guards", "--smoke-import", "--smoke-reopen"].contains($0) }) {
            smokeTest(web, mode: mode)
        }
        #endif
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        startupID = UUID()
        pageReady = false
        webView.reload()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unavailable() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let local = url.scheme == "http" && url.host == AssetServer.start.host && url.port == AssetServer.start.port
        if action.shouldPerformDownload && action.sourceFrame.isMainFrame && url.scheme == "blob" {
            decisionHandler(.download)
        } else if local || (action.targetFrame?.isMainFrame == false && ["https","about","blob"].contains(url.scheme ?? "")) {
            decisionHandler(.allow)
        } else {
            if action.navigationType == .linkActivated && url.scheme == "https" { UIApplication.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, presentedViewController == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: "Pulsewake", message: message, preferredStyle: .alert)
        let ru = Locale.preferredLanguages.first?.hasPrefix("ru") == true
        alert.addAction(UIAlertAction(title: ru ? "Отмена" : "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let file = (suggestedFilename as NSString).lastPathComponent
        guard ["mp3","csv"].contains((file as NSString).pathExtension.lowercased()) else { completionHandler(nil); return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + file)
        downloads[ObjectIdentifier(download)] = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url) }
        present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
    }
}
