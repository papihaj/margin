// An ordinary window listing every card, for editing them all in one place.
import AppKit
import WebKit

final class CardsWindow: NSObject, NSWindowDelegate, WKNavigationDelegate {
    private let url: URL
    // Receives the page's request to quit.
    weak var messages: WKScriptMessageHandler?
    private(set) var window: NSWindow?
    private(set) var web: WKWebView?

    init(url: URL) { self.url = url }

    var isOpen: Bool { window?.isVisible ?? false }

    func open() {
        if window == nil {
            let configuration = WKWebViewConfiguration()
            if let messages { configuration.userContentController.add(messages, name: "learn") }
            let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1080, height: 720), configuration: configuration)
            view.navigationDelegate = self
            let next = NSWindow(contentRect: view.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            next.title = "Learn"
            next.contentView = view
            next.contentMinSize = NSSize(width: 480, height: 320)
            next.isReleasedWhenClosed = false
            next.delegate = self
            next.center()
            window = next
            web = view
        }
        web?.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        // Behave like a normal app while this window is up, so it can be switched to.
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func windowWillClose(_ notification: Notification) {
        // Leaving the page saves anything still being typed.
        web?.load(URLRequest(url: URL(string: "about:blank")!))
        NSApp.setActivationPolicy(.accessory)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, let link = action.request.url, link.scheme == "http" || link.scheme == "https" {
            NSWorkspace.shared.open(link)
            decisionHandler(.cancel)
            return
        }
        let host = action.request.url?.host
        decisionHandler(host == "127.0.0.1" || action.request.url?.scheme == "about" ? .allow : .cancel)
    }
}
