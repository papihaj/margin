// The card stack as a small panel that starts at the bottom right of the screen.
// It shows the page served by the card service.
import AppKit
import Carbon.HIToolbox
import WebKit

let port = ProcessInfo.processInfo.environment["LEARN_PORT"] ?? "4777"
let stackURL = URL(string: "http://127.0.0.1:\(port)/stack")!
// When set, `kill -USR1` writes a picture of the panel and facts about the window here.
let debugDirectory = ProcessInfo.processInfo.environment["LEARN_DEBUG_DIR"]

final class StackPanel: NSPanel {
    var wantsKeys = false
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class FirstClickWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var panel: StackPanel!
    var web: FirstClickWebView!
    var status: NSStatusItem!
    // The page draws a 340 point wide card in a 390 by 330 area, shown a little smaller.
    let scale: CGFloat = 0.8
    var size: NSSize { NSSize(width: 390 * scale, height: 330 * scale) }
    var hotKey: EventHotKeyRef?
    var hotKeyStatus: OSStatus = -1
    var signalSources: [DispatchSourceSignal] = []
    var shown = true
    var shownSince = Date.distantPast
    var dockTimer: Timer?
    let placement = Placement()
    let cards = CardsWindow(url: URL(string: "http://127.0.0.1:\(port)/cards")!)
    var hiddenByUser = false
    // Put away because there was nothing to review. The next new card brings it back.
    var awaitingNews = false
    // While dragging, where the pointer sits inside the panel.
    var dragOffset: NSPoint?
    var dragTimer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "learn")
        // Keep checking for cards while the stack is out of sight.
        if #available(macOS 14.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        web = FirstClickWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.pageZoom = scale
        web.autoresizingMask = [.width, .height]

        panel = StackPanel(contentRect: placement.frame(for: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        // Above the Dock, so the buttons along the bottom of a card are never covered.
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = false
        panel.contentView = web
        panel.orderFrontRegardless()
        load()

        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.title = "▤ Learn"
        status.button?.toolTip = "Learn"
        buildMenu()

        installKeyMenus()
        registerHotKey()
        NotificationCenter.default.addObserver(self, selector: #selector(reposition), name: NSApplication.didChangeScreenParametersNotification, object: nil)
        // The room above the Dock differs between a full screen space and the others.
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(reposition), name: NSWorkspace.activeSpaceDidChangeNotification, object: nil)
        cards.messages = self
        watchForDebugSignal()
        dockTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.updateVisibility() }
        print("Learn stack ready. Hot key ⌃⌥L \(hotKeyStatus == noErr ? "registered" : "unavailable (\(hotKeyStatus))").")
        fflush(stdout)
        // An earlier version could switch off the Mac's own bottom right corner. It is given back once.
        let corner = CornerReturn()
        if !corner.giveBackToMac() { corner.explainFailure() }
    }

    func buildMenu() {
        let menu = NSMenu()
        menu.delegate = self
        fill(menu)
        status.menu = menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) { fill(menu) }

    // The menu stays short. Everything else is in the Learn window.
    func fill(_ menu: NSMenu) {
        menu.removeAllItems()
        menu.autoenablesItems = false
        func add(_ title: String, _ action: Selector, key: String = "") {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.target = self
        }
        add("Open Learn…", #selector(openCards))
        add(shown ? "Collapse cards" : "Show cards", shown ? #selector(hideStack) : #selector(showStack))
        menu.addItem(.separator())
        add("Quit Learn", #selector(quit), key: "q")
    }

    @objc func openCards() { cards.open() }
    // Opening the app again while it runs brings the window up.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        cards.open()
        return false
    }

    @objc func quit() { NSApp.terminate(nil) }

    @objc func hideStack() {
        hiddenByUser = true
        awaitingNews = false
        if panel.isKeyWindow { panel.orderOut(nil); panel.orderFrontRegardless() }
        updateVisibility()
    }

    @objc func showStack() {
        hiddenByUser = false
        updateVisibility()
    }

    // Reads the real pointer, or a pretend one from a file during tests.
    func pretendPointer() -> [Double]? {
        guard let path = ProcessInfo.processInfo.environment["LEARN_FAKE_POINTER"] else { return nil }
        return ((try? String(contentsOfFile: path, encoding: .utf8)) ?? "").split(separator: " ").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }
    func pointer() -> NSPoint {
        guard let numbers = pretendPointer() else { return NSEvent.mouseLocation }
        return numbers.count >= 2 ? NSPoint(x: numbers[0], y: numbers[1]) : NSPoint(x: -1000, y: -1000)
    }
    func buttonDown() -> Bool {
        guard let numbers = pretendPointer() else { return NSEvent.pressedMouseButtons & 1 == 1 }
        return numbers.count > 2 && numbers[2] == 1
    }

    func startDrag() {
        guard dragOffset == nil, buttonDown() else { return }
        let at = pointer()
        dragOffset = NSPoint(x: at.x - panel.frame.minX, y: at.y - panel.frame.minY)
        dragTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.followDrag() }
    }

    func followDrag() {
        guard let offset = dragOffset else { return }
        let at = pointer()
        if buttonDown() {
            panel.setFrameOrigin(NSPoint(x: at.x - offset.x, y: at.y - offset.y))
            return
        }
        dragTimer?.invalidate()
        dragOffset = nil
        placement.drop(panel.frame, pointer: at)
        reposition()
    }

    func updateVisibility() {
        if dragOffset != nil { return }
        setShown(!hiddenByUser)
        // Follow the Dock if it appears or hides.
        let place = placement.frame(for: size)
        if shown && Date().timeIntervalSince(shownSince) > 0.4 && panel.frame != place { panel.setFrame(place, display: true) }
    }

    // The panel is faded out instead of closed, so it keeps listening for new cards.
    func setShown(_ show: Bool) {
        if show == shown { return }
        shown = show
        shownSince = Date()
        panel.ignoresMouseEvents = !show
        let place = placement.frame(for: size)
        // From the home corner it slides. Anywhere else it simply fades.
        let away = placement.spot == nil ? place.offsetBy(dx: 36, dy: -36) : place
        if show {
            panel.setFrame(away, display: true)
            panel.orderFrontRegardless()
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.2
            panel.animator().alphaValue = show ? 1 : 0
            panel.animator().setFrame(show ? place : away, display: true)
        }
    }

    func load() { web.load(URLRequest(url: stackURL, cachePolicy: .reloadIgnoringLocalCacheData)) }

    // The service may still be starting, so try again.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.load() }
    }

    // The panel only ever shows the local card page.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.host == "127.0.0.1" ? .allow : .cancel)
    }

    // Keyboard shortcuts such as copy, paste, close and quit need menus, even unseen ones.
    func installKeyMenus() {
        let main = NSMenu()
        func submenu(_ title: String, _ entries: [(String, Selector, String)]) {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            for (name, action, key) in entries { menu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            item.submenu = menu
            main.addItem(item)
        }
        submenu("Learn", [("Quit Learn", #selector(NSApplication.terminate(_:)), "q")])
        submenu("Edit", [
            ("Undo", Selector(("undo:")), "z"),
            ("Cut", #selector(NSText.cut(_:)), "x"),
            ("Copy", #selector(NSText.copy(_:)), "c"),
            ("Paste", #selector(NSText.paste(_:)), "v"),
            ("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        submenu("Window", [("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = main
    }

    // Give the card list a moment to save before leaving.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard cards.isOpen else { return .terminateNow }
        cards.window?.close()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    @objc func reposition() {
        if dragOffset != nil { return }
        let place = placement.frame(for: size)
        panel.setFrame(shown || placement.spot != nil ? place : place.offsetBy(dx: 36, dy: -36), display: true)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        switch body["cmd"] as? String {
        case "drag": startDrag()
        case "hide": hideStack()
        case "done":
            hideStack()
            awaitingNews = true
        case "news":
            guard awaitingNews else { return }
            awaitingNews = false
            showStack()
        case "keys": useKeyboard(body["focus"] as? Bool ?? false)
        case "quit": quit()
        default: break
        }
    }

    func useKeyboard(_ focus: Bool) {
        if focus && !panel.wantsKeys {
            // A card taken into the hand shows the stack again.
            hiddenByUser = false
            // Takes the keyboard without bringing this app in front of the browser.
            panel.makeKeyAndOrderFront(nil)
            panel.makeFirstResponder(web)
        } else if !focus && (panel.wantsKeys || panel.isKeyWindow) {
            // Hand the keyboard back to whatever was being used.
            panel.orderOut(nil)
            panel.orderFrontRegardless()
        }
        panel.wantsKeys = focus
        updateVisibility()
    }

    @objc func takeCard() {
        hiddenByUser = false
        updateVisibility()
        if panel.wantsKeys {
            panel.makeKeyAndOrderFront(nil)
            panel.makeFirstResponder(web)
        }
        web.evaluateJavaScript("window.learn && window.learn.take()", completionHandler: nil)
    }

    func registerHotKey() {
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, context in
            let delegate = Unmanaged<AppDelegate>.fromOpaque(context!).takeUnretainedValue()
            DispatchQueue.main.async { delegate.takeCard() }
            return noErr
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), nil)
        let identifier = EventHotKeyID(signature: OSType(0x4C52_4E31), id: 1)
        hotKeyStatus = RegisterEventHotKey(UInt32(kVK_ANSI_L), UInt32(controlKey | optionKey), identifier, GetApplicationEventTarget(), 0, &hotKey)
    }

    func watchForDebugSignal() {
        guard let directory = debugDirectory else { return }
        for (number, run) in [(SIGUSR1, { self.writeDebug(to: directory) }), (SIGUSR2, { self.runDebugCommand(in: directory) })] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler(handler: run)
            source.resume()
            signalSources.append(source)
        }
    }

    // Tests only: run script in a window, or choose a menu item by name.
    func runDebugCommand(in directory: String) {
        guard let command = try? String(contentsOfFile: directory + "/command", encoding: .utf8) else { return }
        let parts = command.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return }
        switch parts[0] {
        case "eval": web.evaluateJavaScript(parts[1], completionHandler: nil)
        case "cards-eval": cards.web?.evaluateJavaScript(parts[1], completionHandler: nil)
        case "close-cards": cards.window?.performClose(nil)
        case "key":
            let codes: [String: (UInt16, String)] = ["space": (49, " "), "1": (18, "1"), "return": (36, "\r"), "e": (14, "e")]
            guard let (code, text) = codes[parts[1]] else { return }
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                if let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                windowNumber: panel.windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code) {
                    panel.sendEvent(event)
                }
            }
        case "click", "down", "up":
            // "x,y,times" measured in the page, from its top left corner.
            let numbers = parts[1].split(separator: ",").compactMap { Double($0) }
            guard numbers.count == 3 else { return }
            let at = NSPoint(x: numbers[0] * scale, y: panel.frame.height - numbers[1] * scale)
            let types: [NSEvent.EventType] = parts[0] == "down" ? [.leftMouseDown] : parts[0] == "up" ? [.leftMouseUp] : [.leftMouseDown, .leftMouseUp]
            for count in 1...Int(numbers[2]) {
                for type in types {
                    if let event = NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                      windowNumber: panel.windowNumber, context: nil, eventNumber: 0, clickCount: count, pressure: 1) {
                        panel.sendEvent(event)
                    }
                }
            }
        case "menu":
            let menu = NSMenu()
            fill(menu)
            let index = menu.indexOfItem(withTitle: parts[1])
            if index >= 0 && menu.item(at: index)!.isEnabled { menu.performActionForItem(at: index) }
        default: break
        }
    }

    func writeDebug(to directory: String) {
        let screen = (NSScreen.screens.first ?? NSScreen.main!).visibleFrame
        let full = (NSScreen.screens.first ?? NSScreen.main!).frame
        let menu = NSMenu()
        fill(menu)
        let facts: [String: Any] = [
            "frame": [panel.frame.minX, panel.frame.minY, panel.frame.width, panel.frame.height],
            "screens": NSScreen.screens.map { [$0.visibleFrame.minX, $0.visibleFrame.minY, $0.visibleFrame.width, $0.visibleFrame.height] },
            "screen": [screen.minX, screen.minY, screen.width, screen.height],
            "screenFrame": [full.minX, full.minY, full.width, full.height],
            "level": panel.level.rawValue,
            "shown": shown,
            "hiddenByUser": hiddenByUser,
            "moved": placement.spot != nil,
            "scale": Double(scale),
            "alpha": panel.alphaValue,
            "clickThrough": panel.ignoresMouseEvents,
            "visible": panel.isVisible,
            "isKey": panel.isKeyWindow,
            "wantsKeys": panel.wantsKeys,
            "appActive": NSApp.isActive,
            "frontApp": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "",
            "joinsAllSpaces": panel.collectionBehavior.contains(.canJoinAllSpaces),
            "overFullScreen": panel.collectionBehavior.contains(.fullScreenAuxiliary),
            "hotKeyRegistered": hotKeyStatus == noErr,
            "cardsOpen": cards.isOpen,
            "cardsKey": cards.window?.isKeyWindow ?? false,
            "menu": menu.items.filter { !$0.isSeparatorItem }.map { "\($0.title)\($0.state == .on ? " [on]" : "")\($0.isEnabled ? "" : " [off]")" },
        ]
        func save(_ view: WKWebView, _ name: String, then: @escaping () -> Void) {
            view.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                   let png = bitmap.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: directory + "/" + name))
                }
                then()
            }
        }
        let finish = {
            if let json = try? JSONSerialization.data(withJSONObject: facts, options: [.prettyPrinted, .sortedKeys]) {
                try? json.write(to: URL(fileURLWithPath: directory + "/panel.json"))
            }
        }
        save(web, "panel.png") {
            if self.cards.isOpen, let view = self.cards.web { save(view, "cards.png", then: finish) } else { finish() }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
signal(SIGINT, SIG_DFL)
app.run()
