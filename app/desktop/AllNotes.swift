import AppKit
import WebKit

let pageStore = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "7B0E2C61-5A4F-4D8B-9F3E-2C1A6D90B4E7")!)

func pageConfiguration() -> WKWebViewConfiguration {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = pageStore
    return configuration
}

final class AllNotesWindow: NSObject, NSWindowDelegate {
    private(set) var window: NSWindow?
    private(set) var web: WKWebView?
    var isOpen: Bool { window?.isVisible == true }

    func open(owner: AppDelegate, section: String? = nil) {
        if window == nil {
            let configuration = pageConfiguration()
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
            next.contentMinSize = NSSize(width: 480, height: 360)
            next.isReleasedWhenClosed = false
            next.delegate = self
            next.center()
            window = next
            web = view
        }
        if !isOpen || section != nil {
            let address = "\(owner.address)/notes\(section.map { "?tab=\($0)" } ?? "")"
            web?.load(URLRequest(url: URL(string: address)!, cachePolicy: .reloadIgnoringLocalCacheData))
        }
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        window?.makeFirstResponder(web)
    }

    func update(_ state: [String: Any]) {
        guard isOpen, let data = try? JSONSerialization.data(withJSONObject: state) else { return }
        web?.evaluateJavaScript("window.setState && window.setState(\(String(decoding: data, as: UTF8.self)))", completionHandler: nil)
    }

    func windowWillClose(_ notification: Notification) {
        web?.load(URLRequest(url: URL(string: "about:blank")!))
        NSApp.setActivationPolicy(.accessory)
    }
}
