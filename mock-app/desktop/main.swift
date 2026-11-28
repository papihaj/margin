import AppKit
import Carbon.HIToolbox
import WebKit

let port = ProcessInfo.processInfo.environment["LEARN_PORT"] ?? "4777"
let service = "http://127.0.0.1:\(port)"

typealias Note = [String: Any]

func noteID(_ note: Note) -> String { note["id"] as? String ?? "" }
func pileKey(_ note: Note) -> String { (note["group"] as? Note)?["id"] as? String ?? noteID(note) }
func number(_ note: Note, _ name: String) -> Double? { (note[name] as? NSNumber)?.doubleValue }

final class NotePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class FirstClickWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class NoteWindow {
    let panel: NotePanel
    let web: FirstClickWebView
    var key: String
    private(set) var notes: [Note] = []
    var ready = false { didSet { push() } }
    private var sent = ""

    var ids: [String] { notes.map(noteID) }
    var topID: String {
        notes.max { (number($0, "z") ?? 0, number($0, "createdAt") ?? 0) < (number($1, "z") ?? 0, number($1, "createdAt") ?? 0) }.map(noteID) ?? ""
    }

    init(key: String, frame: NSRect, owner: AppDelegate) {
        self.key = key
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(owner, name: "learn")
        if #available(macOS 14.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        web = FirstClickWebView(frame: NSRect(origin: .zero, size: Placement.size), configuration: configuration)
        web.navigationDelegate = owner
        web.setValue(false, forKey: "drawsBackground")
        panel = NotePanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .floating
        panel.appearance = NSAppearance(named: .aqua)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.contentView = web
        load()
    }

    func load() { web.load(URLRequest(url: URL(string: "\(service)/note")!, cachePolicy: .reloadIgnoringLocalCacheData)) }

    func show(_ next: [Note]) {
        notes = next
        push()
    }

    private func push() {
        guard ready, let data = try? JSONSerialization.data(withJSONObject: notes, options: [.sortedKeys]) else { return }
        let json = String(decoding: data, as: UTF8.self)
        if json == sent { return }
        sent = json
        web.evaluateJavaScript("window.show(\(json))", completionHandler: nil)
    }

    func close() {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "learn")
        panel.orderOut(nil)
        panel.close()
    }
}

func stickyNoteIcon() -> NSImage {
    let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
        NSColor.black.setStroke()
        let note = NSBezierPath()
        note.move(to: NSPoint(x: 2.5, y: 4.5))
        note.appendArc(from: NSPoint(x: 2.5, y: 2.5), to: NSPoint(x: 15.5, y: 2.5), radius: 2)
        note.appendArc(from: NSPoint(x: 15.5, y: 2.5), to: NSPoint(x: 15.5, y: 15.5), radius: 2)
        note.line(to: NSPoint(x: 15.5, y: 10.5))
        note.line(to: NSPoint(x: 10.5, y: 15.5))
        note.appendArc(from: NSPoint(x: 2.5, y: 15.5), to: NSPoint(x: 2.5, y: 2.5), radius: 2)
        note.close()
        note.move(to: NSPoint(x: 15.5, y: 10.5))
        note.line(to: NSPoint(x: 10.5, y: 10.5))
        note.line(to: NSPoint(x: 10.5, y: 15.5))
        note.lineWidth = 1.4
        note.lineJoinStyle = .round
        note.lineCapStyle = .round
        note.stroke()
        return true
    }
    image.isTemplate = true
    image.accessibilityDescription = "Margin"
    return image
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var windows: [NoteWindow] = []
    var status: NSStatusItem!
    var hotKey: EventHotKeyRef?
    var hotKeyStatus: OSStatus = -1
    var hidden = false
    var sending = 0
    var generation = 0
    var polling: Timer?
    var dragged: NoteWindow?
    var dragOffset = NSPoint.zero
    var dragTimer: Timer?
    let allNotes = AllNotesWindow()
    var allKey: EventHotKeyRef?

    func applicationDidFinishLaunching(_ notification: Notification) {
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.image = stickyNoteIcon()
        status.button?.toolTip = "Margin"
        let menu = NSMenu()
        menu.delegate = self
        fill(menu)
        status.menu = menu

        installKeyMenus()
        registerHotKey()
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: NSApplication.didChangeScreenParametersNotification, object: nil)
        polling = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: true) { [weak self] _ in self?.refresh() }
        refresh()
        print("Margin ready. Hot key ⌃⌥L \(hotKeyStatus == noErr ? "registered" : "unavailable (\(hotKeyStatus))").")
        fflush(stdout)
        let corner = CornerReturn()
        if !corner.giveBackToMac() { corner.explainFailure() }
    }

    func request(_ path: String, body: Note? = nil, then: @escaping (Data?) -> Void) {
        var request = URLRequest(url: URL(string: service + path)!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        request.setValue("1", forHTTPHeaderField: "x-learn")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        URLSession.shared.dataTask(with: request) { data, _, _ in DispatchQueue.main.async { then(data) } }.resume()
    }

    func send(_ path: String, _ body: Note) {
        sending += 1
        generation += 1
        request(path, body: body) { _ in
            self.sending -= 1
            self.generation += 1
            self.refresh()
        }
    }

    @objc func refresh() {
        guard dragged == nil, sending == 0 else { return }
        let asked = generation
        request("/api/notes") { data in
            guard asked == self.generation, self.dragged == nil, let data,
                  let result = (try? JSONSerialization.jsonObject(with: data)) as? Note,
                  let notes = result["notes"] as? [Note] else { return }
            self.apply(notes)
        }
    }

    func apply(_ notes: [Note]) {
        var order: [String] = []
        var piles: [String: [Note]] = [:]
        for note in notes {
            let key = pileKey(note)
            if piles[key] == nil { order.append(key) }
            piles[key, default: []].append(note)
        }
        func saved(_ key: String) -> NSRect? {
            guard let first = piles[key]?.first, let x = number(first, "x"), let y = number(first, "y") else { return nil }
            let frame = Placement.frame(x: x, y: y)
            return Placement.fit(frame, on: Placement.screen(holding: NSPoint(x: frame.midX, y: frame.midY)))
        }

        var spare = windows
        var matched: [String: NoteWindow] = [:]
        for key in order {
            if let at = spare.firstIndex(where: { $0.key == key }) { matched[key] = spare.remove(at: at) }
        }
        for key in order where matched[key] == nil {
            let ids = Set((piles[key] ?? []).map(noteID))
            let near = spare.indices.filter { !ids.isDisjoint(with: spare[$0].ids) }
            if let at = near.first(where: { spare[$0].panel.frame == saved(key) }) ?? near.first { matched[key] = spare.remove(at: at) }
        }
        spare.forEach { $0.close() }

        var next: [NoteWindow] = []
        var summoned = 0
        for key in order {
            let pile = piles[key] ?? []
            var frame = saved(key)
            let fresh = frame == nil
            if fresh {
                let spot = Placement.near(NSEvent.mouseLocation, step: summoned)
                summoned += 1
                frame = spot
                send("/api/notes/place", ["ids": pile.map(noteID), "x": Double(spot.minX), "y": Double(spot.maxY)])
            }
            let window = matched[key] ?? NoteWindow(key: key, frame: frame!, owner: self)
            window.key = key
            if window.panel.frame != frame! { window.panel.setFrame(frame!, display: true) }
            window.show(pile)
            if fresh || (!hidden && !window.panel.isVisible) { window.panel.orderFrontRegardless() }
            next.append(window)
        }
        windows = next
    }

    func startDrag(_ window: NoteWindow, id: String, whole: Bool) {
        guard dragged == nil, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        generation += 1
        if !whole && window.notes.count > 1, var top = window.notes.first(where: { noteID($0) == id }) {
            let rest = NoteWindow(key: window.key, frame: window.panel.frame, owner: self)
            rest.show(window.notes.filter { noteID($0) != id })
            windows.append(rest)
            rest.panel.orderFrontRegardless()
            top["group"] = NSNull()
            window.key = id
            window.show([top])
        }
        dragged = window
        window.panel.orderFrontRegardless()
        let at = NSEvent.mouseLocation
        dragOffset = NSPoint(x: at.x - window.panel.frame.minX, y: at.y - window.panel.frame.minY)
        dragTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.followDrag() }
    }

    func followDrag() {
        guard let window = dragged else { return }
        let at = NSEvent.mouseLocation
        if NSEvent.pressedMouseButtons & 1 == 1 {
            window.panel.setFrameOrigin(NSPoint(x: at.x - dragOffset.x, y: at.y - dragOffset.y))
            return
        }
        dragTimer?.invalidate()
        let frame = Placement.fit(window.panel.frame, on: Placement.screen(holding: at))
        window.panel.setFrame(frame, display: true)
        let paper = Placement.paper(in: frame)
        func gap(_ other: NoteWindow) -> CGFloat {
            let under = Placement.paper(in: other.panel.frame)
            return max(abs(under.minX - paper.minX), abs(under.minY - paper.minY))
        }
        let target = windows.filter { $0 !== window }.min { gap($0) < gap($1) }
        var body: Note = ["ids": window.ids, "x": Double(frame.minX), "y": Double(frame.maxY)]
        if let target, gap(target) <= Placement.stacking {
            body = ["ids": window.ids, "onto": target.topID, "x": Double(target.panel.frame.minX), "y": Double(target.panel.frame.maxY)]
        }
        dragged = nil
        send("/api/notes/place", body)
    }

    func menuNeedsUpdate(_ menu: NSMenu) { fill(menu) }

    func fill(_ menu: NSMenu) {
        menu.removeAllItems()
        func add(_ title: String, _ action: Selector, key: String = "", with modifiers: NSEvent.ModifierFlags = [.command]) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            item.target = self
        }
        add("Open Margin", #selector(openAll), key: "n", with: [.control, .option])
        add(hidden ? "Show notes" : "Hide notes", #selector(toggle), key: "l", with: [.control, .option])
        add("Gather notes on this screen", #selector(gather))
        menu.addItem(.separator())
        add("Quit Margin", #selector(quit), key: "q")
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        openAll()
        return false
    }

    @objc func quit() { NSApp.terminate(nil) }

    @objc func toggle() { setHidden(!hidden) }

    @objc func gather() {
        setHidden(false)
        let screen = Placement.screen(holding: NSEvent.mouseLocation)
        var taken: [NSRect] = []
        for window in windows {
            let spot = Placement.free(avoiding: taken, on: screen)
            taken.append(spot)
            send("/api/notes/place", ["ids": window.ids, "x": Double(spot.minX), "y": Double(spot.maxY)])
        }
    }

    @objc func openAll() { allNotes.open(owner: self) }

    func setHidden(_ hide: Bool) {
        hidden = hide
        allNotes.update(hidden: hide)
        for window in windows {
            if hide { window.panel.orderOut(nil) } else { window.panel.orderFrontRegardless() }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        windows.first { $0.web === webView }?.ready = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.windows.first { $0.web === webView }?.load() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, let link = action.request.url, link.scheme == "http" || link.scheme == "https" {
            NSWorkspace.shared.open(link)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(action.request.url?.host == "127.0.0.1" || action.request.url?.scheme == "about" ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? Note else { return }
        switch body["cmd"] as? String {
        case "drag":
            guard let window = windows.first(where: { $0.web === message.webView }) else { return }
            startDrag(window, id: body["id"] as? String ?? "", whole: body["whole"] as? Bool ?? false)
        case "changed": refresh()
        case "state": allNotes.update(hidden: hidden)
        case "visibility": setHidden(body["hidden"] as? Bool ?? false)
        case "gather": gather()
        case "quit": quit()
        default: break
        }
    }

    func installKeyMenus() {
        let main = NSMenu()
        func submenu(_ title: String, _ entries: [(String, Selector, String)]) {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            for (name, action, key) in entries { menu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            item.submenu = menu
            main.addItem(item)
        }
        submenu("Margin", [("Quit Margin", #selector(NSApplication.terminate(_:)), "q")])
        submenu("Edit", [
            ("Undo", Selector(("undo:")), "z"),
            ("Cut", #selector(NSText.cut(_:)), "x"),
            ("Copy", #selector(NSText.copy(_:)), "c"),
            ("Paste", #selector(NSText.paste(_:)), "v"),
            ("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        NSApp.mainMenu = main
    }

    func registerHotKey() {
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            let delegate = Unmanaged<AppDelegate>.fromOpaque(context!).takeUnretainedValue()
            var pressed = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &pressed)
            let number = pressed.id
            DispatchQueue.main.async { if number == 2 { delegate.openAll() } else { delegate.toggle() } }
            return noErr
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), nil)
        let identifier = EventHotKeyID(signature: OSType(0x4C52_4E31), id: 1)
        hotKeyStatus = RegisterEventHotKey(UInt32(kVK_ANSI_L), UInt32(controlKey | optionKey), identifier, GetApplicationEventTarget(), 0, &hotKey)
        RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4C52_4E31), id: 2), GetApplicationEventTarget(), 0, &allKey)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
signal(SIGINT, SIG_DFL)
app.run()
