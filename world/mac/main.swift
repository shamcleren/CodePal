import AppKit
import WebKit

@MainActor
final class Foundry: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var web: WKWebView!
    private var page: URL!
    private var reading = false
    private let smoke = CommandLine.arguments.contains("--smoke-test")

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let resource = Bundle.main.url(forResource: "index", withExtension: "html") else { exit(2) }
        page = resource
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "history")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        let frame = NSRect(x: 0, y: 0, width: 1280, height: 820)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "CodePal  ·  Foundry"
        window.minSize = NSSize(width: 860, height: 580)
        window.contentView = web
        window.delegate = self
        window.center()
        if !smoke { window.setFrameAutosaveName("FoundryWorld") }
        let bar = NSMenu()
        let root = NSMenuItem()
        bar.addItem(root)
        let app = NSMenu()
        app.addItem(withTitle: "Quit CodePal World", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        root.submenu = app
        let edit = NSMenu()
        edit.addItem(withTitle: "Search", action: #selector(search), keyEquivalent: "k").target = self
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let menu = NSMenuItem(title: "Edit", action: nil, keyEquivalent: "")
        bar.addItem(menu)
        menu.submenu = edit
        NSApp.mainMenu = bar
        window.makeKeyAndOrderFront(nil)
        if !smoke { NSApp.activate(ignoringOtherApps: true) }
        web.loadFileURL(resource, allowingReadAccessTo: resource)
        if smoke { DispatchQueue.main.asyncAfter(deadline: .now() + 25) { exit(4) } }
    }

    @objc func search() { web.evaluateJavaScript("window.findResident?.()") }
    func windowDidChangeOcclusionState(_ notification: Notification) {
        web.callAsyncJavaScript("window.appVisible?.(visible)", arguments: ["visible": window.occlusionState.contains(.visible)],
                                in: nil, in: .page, completionHandler: nil)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url == page && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !reading, message.frameInfo.isMainFrame, message.webView === web,
              message.frameInfo.request.url == page, message.body as? String == "snapshot" else { return }
        reading = true
        DispatchQueue.global(qos: .utility).async {
            let result = try? History.snapshot()
            DispatchQueue.main.async {
                self.reading = false
                self.web.callAsyncJavaScript("window.receiveCity(payload)", arguments: ["payload": result as Any? ?? NSNull()],
                                             in: nil, in: .page, completionHandler: nil)
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard smoke else { return }
        // This test always runs with an isolated synthetic SQLite fixture.
        guard ProcessInfo.processInfo.environment["CODEPAL_USER_DATA_DIR"]?.isEmpty == false else { exit(5) }
        webView.callAsyncJavaScript("""
            const q = s => document.querySelector(s);
            if (q('.noGPU') || !q('#view').getContext('webgl2') || !q('.faces button')) return 'render failed';
            q('[data-act=source]').click();
            q('[data-act=local]').click();
            for (let i=0;i<50;i++) {
              await new Promise(done=>setTimeout(done,100));
              if (q('#pins').textContent.includes('Fixture') && q('#power').textContent.includes('37%')) return 'ok';
            }
            return 'snapshot failed';
            """, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .failure(let error): print(error); exit(6)
            case .success(let value): print(value); exit(value as? String == "ok" ? 0 : 7)
            }
        }
    }
}

let app = NSApplication.shared
let delegate = MainActor.assumeIsolated { Foundry() }
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
