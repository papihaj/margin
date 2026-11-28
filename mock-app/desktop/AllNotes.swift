import AppKit
import WebKit

final class AllNotesWindow: NSObject, NSWindowDelegate {
    private var window: NSWindow?
    private var web: WKWebView?

    func open(owner: AppDelegate) {
        if window == nil {
            let configuration = WKWebViewConfiguration()
            configuration.userContentController.add(owner, name: "learn")
            let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 980, height: 700), configuration: configuration)
            view.navigationDelegate = owner
            let next = NSWindow(contentRect: view.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            next.title = "Margin"
            next.titleVisibility = .hidden
            next.titlebarAppearsTransparent = true
            next.backgroundColor = .white
            next.appearance = NSAppearance(named: .aqua)
            next.contentView = view
            next.contentMinSize = NSSize(width: 320, height: 320)
            next.isReleasedWhenClosed = false
            next.delegate = self
            next.center()
            window = next
            web = view
        }
        if window?.isVisible != true { web?.load(URLRequest(url: URL(string: "\(service)/notes")!, cachePolicy: .reloadIgnoringLocalCacheData)) }
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        window?.makeFirstResponder(web)
    }

    func update(hidden: Bool) {
        web?.evaluateJavaScript("window.setHidden && window.setHidden(\(hidden))", completionHandler: nil)
    }

    func windowWillClose(_ notification: Notification) {
        web?.load(URLRequest(url: URL(string: "about:blank")!))
        NSApp.setActivationPolicy(.accessory)
    }
}
