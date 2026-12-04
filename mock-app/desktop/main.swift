import AppKit
import Carbon.HIToolbox
import ServiceManagement
import Sparkle
import WebKit

let environment = ProcessInfo.processInfo.environment
let resources = Bundle.main.resourceURL!
let wantedPort = UInt16(environment["MARGIN_PORT"] ?? "") ?? 4777
let dataFolder = environment["MARGIN_DATA"].map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Margin")
let extensionFolder = environment["MARGIN_EXTENSION_DIR"].map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Margin Extension")
let testFolder = environment["MARGIN_TEST_DIR"].map { URL(fileURLWithPath: $0) }
let testWeek: Double? = testFolder == nil ? nil : environment["MARGIN_TEST_WEEK"].flatMap { Double($0) }.flatMap { $0 > 0 ? $0 : nil }
let settings = UserDefaults(suiteName: environment["MARGIN_SETTINGS"] ?? "local.margin.settings")!
let signsUpdates = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") != nil
let looksForUpdates = signsUpdates && (testFolder == nil || environment["MARGIN_TEST_UPDATES"] == "1")

func isFadingOn() -> Bool { settings.object(forKey: "fading") as? Bool ?? true }

func checkRegularly(_ library: Library, _ check: @escaping () -> Void) -> Timer {
    let often: Double = library.lifetime / 20_000
    let seconds: Double = min(60, max(0.1, often))
    return Timer.scheduledTimer(withTimeInterval: seconds, repeats: true) { _ in check() }
}

func installExtension() {
    let files = FileManager.default
    let bundled = resources.appendingPathComponent("extension")
    if (try? files.destinationOfSymbolicLink(atPath: extensionFolder.path)) != nil { return }
    if files.fileExists(atPath: extensionFolder.path) {
        guard let inside = try? files.contentsOfDirectory(atPath: extensionFolder.path) else { return }
        let manifest = (try? Data(contentsOf: extensionFolder.appendingPathComponent("manifest.json")))
            .flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
        if manifest?["name"] as? String != "Margin" && inside.contains(where: { $0 != ".DS_Store" }) { return }
    }
    guard let names = try? files.subpathsOfDirectory(atPath: bundled.path) else { return }
    try? files.createDirectory(at: extensionFolder, withIntermediateDirectories: true)
    for name in names.sorted() {
        let from = bundled.appendingPathComponent(name)
        let to = extensionFolder.appendingPathComponent(name)
        var isFolder: ObjCBool = false
        _ = files.fileExists(atPath: from.path, isDirectory: &isFolder)
        if isFolder.boolValue {
            try? files.createDirectory(at: to, withIntermediateDirectories: true)
        } else if let data = try? Data(contentsOf: from), data != (try? Data(contentsOf: to)) {
            try? data.write(to: to, options: .atomic)
        }
    }
}

func makeRoutes() throws -> Routes {
    let papers = try Papers(file: resources.appendingPathComponent("extension/types.js"))
    let bin = environment["MARGIN_TRASH"].map { URL(fileURLWithPath: $0) } ?? (environment["MARGIN_DATA"] != nil ? dataFolder.appendingPathComponent("Trash") : nil)
    let library = try Library(directory: dataFolder, papers: papers, bin: bin, lifetime: testWeek ?? Library.week, fading: isFadingOn())
    return Routes(library: library, resources: resources, extensionFolder: extensionFolder)
}

final class NotePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class FirstClickWebView: WKWebView {
    private var pointer: NSTrackingArea?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if pointer != nil { return }
        let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        pointer = area
    }

    override func mouseEntered(with event: NSEvent) {
        if event.trackingArea === pointer { hover(true) } else { super.mouseEntered(with: event) }
    }

    override func mouseExited(with event: NSEvent) {
        if event.trackingArea === pointer { hover(false) } else { super.mouseExited(with: event) }
    }

    func hover(_ over: Bool) {
        evaluateJavaScript("document.getElementById('stage')?.classList.toggle('hovered', \(over))", completionHandler: nil)
    }
}

final class NoteWindow {
    let panel: NotePanel
    private(set) var web: FirstClickWebView?
    var key: String
    private(set) var notes: [Note] = []
    var ready = false {
        didSet {
            sent = ""
            stretch()
            push()
        }
    }
    private var sent = ""
    var compact = false { didSet { push() } }
    var tossing = false { didSet { push() } }
    var dark = false { didSet { push() } }
    var shape = Shape() {
        didSet {
            zoom()
            if shape != oldValue { stretch() }
        }
    }

    func zoom() { web?.pageZoom = Placement.zoom(shape) }

    private func stretch() {
        guard ready, let web else { return }
        web.evaluateJavaScript("window.reshape(\(shape.wide), \(shape.tall))", completionHandler: nil)
    }

    var ids: [String] { notes.map(\.id) }
    var topID: String { notes.max { ($0.z, $0.createdAt) < ($1.z, $1.createdAt) }?.id ?? "" }

    init(key: String, frame: NSRect, shape: Shape, onTop: Bool) {
        self.key = key
        self.shape = shape
        panel = NotePanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = onTop ? .floating : .normal
        panel.appearance = NSAppearance(named: .aqua)
        panel.collectionBehavior = onTop ? [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary] : [.canJoinAllSpaces, .stationary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
    }

    func attach(_ view: FirstClickWebView) {
        web = view
        panel.contentView = view
        zoom()
    }

    func show(_ next: [Note]) {
        notes = next
        push()
    }

    private func push() {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard ready, let web, let data = try? encoder.encode(notes) else { return }
        let call = "window.show(\(String(decoding: data, as: UTF8.self)), \(compact), \(tossing), \(dark))"
        if call == sent { return }
        sent = call
        web.evaluateJavaScript(call, completionHandler: nil)
    }

    func close() {
        web = nil
        panel.contentView = nil
        panel.orderOut(nil)
        panel.close()
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    static let sizes: [String: CGFloat] = ["small": 0.85, "medium": 1, "large": 1.2]
    var routes: Routes!
    var server: Server!
    var library: Library { routes.library }
    var address: String { "http://127.0.0.1:\(server.port)" }
    var windows: [NoteWindow] = []
    var status: NSStatusItem!
    var updater: SPUStandardUpdaterController?
    var hotKey: EventHotKeyRef?
    var allKey: EventHotKeyRef?
    var dragged: NoteWindow?
    var dragOffset = NSPoint.zero
    var dragTimer: Timer?
    var checking: Timer?
    var typing: [ObjectIdentifier: String] = [:]
    var applying = false
    var signals: [DispatchSourceSignal] = []
    let allNotes = AllNotesWindow()
    var host: WKWebView?
    var hostReady = false
    var waiting: [NoteWindow] = []
    var leaving: [NoteWindow] = []
    var crumpled: [String: String] = [:]
    var landed: [NSPoint] = []
    var restarts: [Date] = []
    var restarting = false
    var rebuilding = false

    var hidden: Bool {
        get { settings.bool(forKey: "hidden") }
        set { settings.set(newValue, forKey: "hidden") }
    }
    var onTop: Bool {
        get { settings.object(forKey: "onTop") as? Bool ?? true }
        set { settings.set(newValue, forKey: "onTop") }
    }
    var compact: Bool {
        get { settings.bool(forKey: "compact") }
        set { settings.set(newValue, forKey: "compact") }
    }
    var dark: Bool {
        get { settings.bool(forKey: "dark") }
        set { settings.set(newValue, forKey: "dark") }
    }
    var tossing: Bool {
        get { settings.object(forKey: "toss") as? Bool ?? !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
        set { settings.set(newValue, forKey: "toss") }
    }
    var size: String {
        get { settings.string(forKey: "size").flatMap { AppDelegate.sizes[$0] == nil ? nil : $0 } ?? "medium" }
        set { settings.set(newValue, forKey: "size") }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            routes = try makeRoutes()
        } catch {
            return fail("Margin can't open your notes.", (error as? Refused)?.message ?? error.localizedDescription)
        }
        Placement.scale = AppDelegate.sizes[size]!
        routes.noteLook = { [unowned self] in (Double(AppDelegate.sizes[size]!), compact, dark) }
        server = Server(routes: routes)
        server.start(port: wantedPort) { ready in
            guard ready else { return self.fail("Margin can't start.", "If Margin is already open, use the note icon in your menu bar. If not, another app is using port \(wantedPort), which Margin needs.") }
            self.begin()
        }
    }

    func fail(_ title: String, _ detail: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
        NSApp.terminate(nil)
    }

    func begin() {
        library.tidy()
        installExtension()
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.image = stickyNoteIcon()
        status.button?.toolTip = "Margin"
        let menu = NSMenu()
        menu.delegate = self
        fill(menu)
        status.menu = menu
        installKeyMenus()
        registerHotKey()
        watchForUndo()
        if looksForUpdates { updater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil) }
        library.onChange = { [weak self] in self?.applySoon() }
        library.onTrash = { [weak self] ids in self?.toss(ids) }
        library.held = { [weak self] in self?.inUse() ?? [] }
        library.purge()
        var lastSeen = Date.distantPast
        routes.onBrowser = { [weak self] in
            if Date().timeIntervalSince(lastSeen) < 2 { return }
            lastSeen = Date()
            DispatchQueue.main.async { self?.report() }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(applySoon), name: NSApplication.didChangeScreenParametersNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(check), name: NSWorkspace.didWakeNotification, object: nil)
        checking = checkRegularly(library) { [weak self] in self?.check() }
        watchForTests()
        startHost()
        if !settings.bool(forKey: "welcomed") {
            settings.set(true, forKey: "welcomed")
            allNotes.open(owner: self, section: "setup")
        } else if tellsAboutFading {
            allNotes.open(owner: self)
        }
        print("Margin ready on \(address)")
        fflush(stdout)
    }

    @objc func check() {
        library.purge()
        applySoon()
    }

    func inUse() -> Set<String> {
        if dragged != nil { return Set(windows.flatMap(\.ids)) }
        var pages: [WKWebView?] = windows.map { $0.web }
        pages.append(allNotes.web)
        return Set(pages.compactMap { page -> String? in
            guard let page, page.window?.isKeyWindow == true else { return nil }
            return typing[ObjectIdentifier(page)]
        })
    }

    func toss(_ ids: [String]) {
        for id in ids {
            guard let kind = crumpled.removeValue(forKey: id) else { continue }
            guard let window = windows.first(where: { $0.ids.contains(id) && $0.panel.isVisible }) else { continue }
            let frame = window.panel.frame
            let diameter: CGFloat = 62 * Placement.zoom(window.shape)
            Flight.start(from: NSPoint(x: frame.midX, y: frame.midY), diameter: diameter, kind: kind, sound: testFolder == nil) { [weak self] in self?.landed.append($0) }
        }
    }

    func startHost() {
        let configuration = pageConfiguration()
        configuration.userContentController.add(self, name: "learn")
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        if #available(macOS 14.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        hostReady = false
        host = WKWebView(frame: .zero, configuration: configuration)
        host?.navigationDelegate = self
        host?.uiDelegate = self
        loadHost()
    }

    func loadHost() {
        host?.load(URLRequest(url: URL(string: "\(address)/note")!, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func stopNoteProcess() {
        let name = "_webProcessIdentifier"
        guard let host, host.responds(to: NSSelectorFromString(name)), let pid = host.value(forKey: name) as? Int32, pid > 0 else { return }
        kill(pid, SIGKILL)
    }

    func restartNotes() {
        if restarting { return }
        restarting = true
        restarts = restarts.filter { Date().timeIntervalSince($0) < 60 } + [Date()]
        let delay = restarts.count > 6 ? 30.0 : restarts.count > 3 ? 5.0 : 0
        (windows + leaving).forEach { $0.close() }
        windows = []
        leaving = []
        waiting = []
        dragged = nil
        dragTimer?.invalidate()
        host = nil
        hostReady = false
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            self.restarting = false
            self.rebuilding = true
            self.startHost()
        }
    }

    func requestView(for window: NoteWindow) {
        waiting.append(window)
        host?.evaluateJavaScript("void window.open('/note')", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === host, !waiting.isEmpty else { return nil }
        let window = waiting.removeFirst()
        let view = FirstClickWebView(frame: NSRect(origin: .zero, size: window.panel.frame.size), configuration: configuration)
        view.navigationDelegate = self
        view.setValue(false, forKey: "drawsBackground")
        window.attach(view)
        return view
    }

    func close(_ window: NoteWindow) {
        waiting.removeAll { $0 === window }
        if window.web == nil || window.ready { return window.close() }
        window.panel.orderOut(nil)
        leaving.append(window)
    }

    func finishClosing(_ webView: WKWebView) -> Bool {
        guard let at = leaving.firstIndex(where: { $0.web === webView }) else { return false }
        leaving.remove(at: at).close()
        return true
    }

    func makeWindow(key: String, frame: NSRect, shape: Shape) -> NoteWindow {
        let window = NoteWindow(key: key, frame: frame, shape: shape, onTop: onTop)
        window.compact = compact
        window.dark = dark
        window.tossing = tossing
        requestView(for: window)
        return window
    }

    @objc func applySoon() {
        if applying { return }
        applying = true
        DispatchQueue.main.async {
            self.applying = false
            self.apply()
        }
    }

    func apply() {
        guard hostReady, dragged == nil, !NSScreen.screens.isEmpty else { return }
        let notes = library.notes
        var order: [String] = []
        var piles: [String: [Note]] = [:]
        for note in notes {
            let key = note.group?.id ?? note.id
            if piles[key] == nil { order.append(key) }
            piles[key, default: []].append(note)
        }
        func saved(_ key: String) -> NSRect? {
            guard let first = piles[key]?.first, let x = first.x, let y = first.y else { return nil }
            let frame = Placement.frame(x: x, y: y, first.shape)
            return Placement.fit(frame, first.shape, on: Placement.screen(holding: NSPoint(x: frame.midX, y: frame.midY)))
        }

        var spare = windows
        var matched: [String: NoteWindow] = [:]
        for key in order {
            if let at = spare.firstIndex(where: { $0.key == key }) { matched[key] = spare.remove(at: at) }
        }
        for key in order where matched[key] == nil {
            let ids = Set((piles[key] ?? []).map(\.id))
            let near = spare.indices.filter { !ids.isDisjoint(with: spare[$0].ids) }
            if let at = near.first(where: { spare[$0].panel.frame == saved(key) }) ?? near.first { matched[key] = spare.remove(at: at) }
        }
        spare.forEach { close($0) }

        var next: [NoteWindow] = []
        var unplaced: [(ids: [String], frame: NSRect)] = []
        for key in order {
            let pile = piles[key] ?? []
            let shape = pile.first?.shape ?? Shape()
            var frame = saved(key)
            let fresh = frame == nil
            if fresh {
                let spot = Placement.near(NSEvent.mouseLocation, step: unplaced.count, shape)
                unplaced.append((pile.map(\.id), spot))
                frame = spot
            }
            let window = matched[key] ?? makeWindow(key: key, frame: frame!, shape: shape)
            window.key = key
            window.shape = shape
            if window.panel.frame != frame! { window.panel.setFrame(frame!, display: true) }
            window.show(pile)
            if fresh || (!hidden && !window.panel.isVisible) {
                if rebuilding && !fresh && !onTop { window.panel.orderBack(nil) } else { window.panel.orderFrontRegardless() }
            }
            next.append(window)
        }
        windows = next
        rebuilding = false
        for item in unplaced {
            try? library.place(ids: item.ids, x: Double(item.frame.minX), y: Double(item.frame.maxY), onto: nil)
        }
    }

    func pickUp(_ window: NoteWindow, id: String, whole: Bool) {
        if !whole && window.notes.count > 1, var top = window.notes.first(where: { $0.id == id }) {
            let rest = makeWindow(key: window.key, frame: window.panel.frame, shape: window.shape)
            rest.show(window.notes.filter { $0.id != id })
            windows.append(rest)
            if !hidden { rest.panel.orderFrontRegardless() }
            top.group = nil
            window.key = id
            window.show([top])
        }
        dragged = window
        window.panel.orderFrontRegardless()
    }

    func startDrag(_ window: NoteWindow, id: String, whole: Bool) {
        guard dragged == nil, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        pickUp(window, id: id, whole: whole)
        let at = NSEvent.mouseLocation
        dragOffset = NSPoint(x: at.x - window.panel.frame.minX, y: at.y - window.panel.frame.minY)
        dragTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.followDrag() }
        RunLoop.main.add(dragTimer!, forMode: .common)
    }

    func startResize(_ window: NoteWindow, grip: String) {
        guard dragged == nil, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        dragged = window
        let from = NSEvent.mouseLocation
        let pull = puller(window, grip: grip)
        dragTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] timer in
            guard let self, self.dragged === window else { return timer.invalidate() }
            if NSEvent.pressedMouseButtons & 1 == 1 {
                let at = NSEvent.mouseLocation
                pull(NSSize(width: at.x - from.x, height: at.y - from.y))
                return
            }
            timer.invalidate()
            self.dragged = nil
            self.keepShape(window)
        }
        RunLoop.main.add(dragTimer!, forMode: .common)
    }

    func puller(_ window: NoteWindow, grip: String) -> (NSSize) -> Void {
        let start = window.panel.frame
        let was = window.shape
        let screen = Placement.screen(holding: NSPoint(x: start.midX, y: start.midY))
        return { moved in
            let next = Placement.resized(was, in: start, grip: grip, by: moved, on: screen)
            window.shape = next.shape
            window.panel.setFrame(next.frame, display: true)
        }
    }

    func keepShape(_ window: NoteWindow) {
        let frame = window.panel.frame
        do {
            try library.resize(ids: window.ids, shape: window.shape, x: Double(frame.minX), y: Double(frame.maxY))
        } catch {
            applySoon()
        }
    }

    func followDrag() {
        guard let window = dragged, !NSScreen.screens.isEmpty else { return }
        let at = NSEvent.mouseLocation
        if NSEvent.pressedMouseButtons & 1 == 1 {
            window.panel.setFrameOrigin(NSPoint(x: at.x - dragOffset.x, y: at.y - dragOffset.y))
            return
        }
        dragTimer?.invalidate()
        drop(window, on: Placement.screen(holding: at))
    }

    func drop(_ window: NoteWindow, on screen: NSScreen) {
        let frame = Placement.fit(window.panel.frame, window.shape, on: screen)
        window.panel.setFrame(frame, display: true)
        let paper = Placement.paper(in: frame, window.shape)
        func gap(_ other: NoteWindow) -> CGFloat {
            let under = Placement.paper(in: other.panel.frame, other.shape)
            return max(abs(under.midX - paper.midX), abs(under.midY - paper.midY))
        }
        let target = windows.filter { $0 !== window && $0.panel.isVisible }.min { gap($0) < gap($1) }
        let onto = target.flatMap { gap($0) <= Placement.stacking ? $0 : nil }
        let place = onto?.panel.frame ?? frame
        dragged = nil
        let carried = window.topID
        do {
            try library.place(ids: window.ids, x: Double(place.minX), y: Double(place.maxY), onto: onto?.topID)
        } catch {
            return applySoon()
        }
        if onto == nil { return }
        apply()
        windows.first { $0.ids.contains(carried) }?.panel.makeKey()
    }

    func watchForUndo() {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.undoesGrouping(event) == true ? nil : event
        }
    }

    func undoesGrouping(_ event: NSEvent) -> Bool {
        let held = event.modifierFlags.intersection([.command, .shift, .option, .control])
        guard held == .command, event.charactersIgnoringModifiers?.lowercased() == "z" else { return false }
        guard let window = windows.first(where: { $0.panel === event.window }), let web = window.web else { return false }
        if typing[ObjectIdentifier(web)] == window.topID { return false }
        return library.ungroup()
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
        if server != nil { openAll() }
        return false
    }

    @objc func quit() { NSApp.terminate(nil) }

    func flush(then done: @escaping (_ answered: Bool) -> Void) {
        let notePages = (windows.compactMap { $0.ready ? $0.web : nil } as [WKWebView]) + [hostReady ? host : nil].compactMap { $0 }
        let pages = notePages + [allNotes.isOpen ? allNotes.web : nil].compactMap { $0 }
        var left = pages.count
        var finished = false
        var stuck = Set(notePages.map(ObjectIdentifier.init))
        func finish() {
            if finished { return }
            finished = true
            done(stuck.isEmpty)
        }
        if left == 0 { return finish() }
        for page in pages {
            page.callAsyncJavaScript("await window.flush?.()", arguments: [:], in: nil, in: .page) { _ in
                stuck.remove(ObjectIdentifier(page))
                left -= 1
                if left == 0 { finish() }
            }
        }
        let limit = Timer(timeInterval: 2, repeats: false) { _ in finish() }
        RunLoop.main.add(limit, forMode: .common)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if server == nil { return .terminateNow }
        flush { _ in NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
    @objc func toggle() { setHidden(!hidden) }
    @objc func openAll() { allNotes.open(owner: self) }

    @objc func gather() {
        guard !NSScreen.screens.isEmpty else { return }
        setHidden(false)
        let screen = Placement.screen(holding: NSEvent.mouseLocation)
        var taken: [NSRect] = []
        func area(_ window: NoteWindow) -> CGFloat { window.panel.frame.width * window.panel.frame.height }
        for window in windows.sorted(by: { area($0) > area($1) }) {
            let spot = Placement.free(avoiding: taken, on: screen, window.shape)
            taken.append(Placement.paper(in: spot, window.shape))
            try? library.place(ids: window.ids, x: Double(spot.minX), y: Double(spot.maxY), onto: nil)
        }
    }

    func setHidden(_ hide: Bool) {
        hidden = hide
        for window in windows {
            if hide { window.panel.orderOut(nil) } else { window.panel.orderFrontRegardless() }
        }
        report()
    }

    func redraw() {
        flush { answered in self.rebuild(answered: answered) }
    }

    func rebuild(answered: Bool) {
        if dragged != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.rebuild(answered: answered) }
            return
        }
        Placement.scale = AppDelegate.sizes[size]!
        if !answered {
            stopNoteProcess()
            return restartNotes()
        }
        windows.forEach { close($0) }
        windows = []
        apply()
    }

    var opensAtLogin: Bool { testFolder == nil && SMAppService.mainApp.status == .enabled }

    var tellsAboutFading: Bool { library.fading && !settings.bool(forKey: "toldAboutFading") }

    func report() {
        let connected = routes.browserSeen != nil
        let manifest = (try? Data(contentsOf: extensionFolder.appendingPathComponent("manifest.json")))
            .flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
        allNotes.update(["hidden": hidden, "onTop": onTop, "size": size, "compact": compact, "dark": dark, "toss": tossing, "fading": library.fading, "notice": tellsAboutFading, "login": opensAtLogin, "updates": updater != nil, "connected": connected, "folderReady": manifest?["name"] as? String == "Margin"])
    }

    func change(_ name: String, to value: Any?) {
        switch name {
        case "shown": setHidden(!(value as? Bool ?? true))
        case "onTop":
            onTop = value as? Bool ?? true
            redraw()
        case "dark":
            dark = value as? Bool ?? false
            windows.forEach { $0.dark = dark }
        case "compact":
            compact = value as? Bool ?? false
            windows.forEach { $0.compact = compact }
        case "toss":
            tossing = value as? Bool ?? true
            windows.forEach { $0.tossing = tossing }
        case "fading":
            do {
                try library.setFading(value as? Bool ?? true)
                settings.set(library.fading, forKey: "fading")
            } catch {
                NSSound.beep()
            }
        case "size":
            guard let next = value as? String, AppDelegate.sizes[next] != nil else { return }
            size = next
            redraw()
        case "login":
            if testFolder != nil { break }
            do {
                if value as? Bool ?? false { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            } catch {
                let alert = NSAlert()
                alert.messageText = "Your Mac didn't allow that."
                alert.informativeText = "Move Margin to your Applications folder, or add it in System Settings under General, then Login Items."
                alert.runModal()
            }
        default: break
        }
        report()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === host && !hostReady {
            hostReady = true
            apply()
        }
        if finishClosing(webView) { return }
        windows.first { $0.web === webView }?.ready = true
        if webView === allNotes.web { report() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if finishClosing(webView) { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            if webView === self.host { return self.loadHost() }
            if self.windows.contains(where: { $0.web === webView }) { self.restartNotes() }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === allNotes.web {
            webView.reload()
            return
        }
        guard webView === host || windows.contains(where: { $0.web === webView }) else { return }
        DispatchQueue.main.async {
            if self.host === webView || self.windows.contains(where: { $0.web === webView }) { self.restartNotes() }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, let link = action.request.url, link.scheme == "http" || link.scheme == "https" {
            NSWorkspace.shared.open(link)
            decisionHandler(.cancel)
            return
        }
        let url = action.request.url
        decisionHandler((url?.host == "127.0.0.1" && url?.port == Int(server.port)) || url?.scheme == "about" ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if body["cmd"] as? String == "typing" {
            if let page = message.webView { typing[ObjectIdentifier(page)] = body["id"] as? String }
            return
        }
        if body["cmd"] as? String == "drag" {
            guard let window = windows.first(where: { $0.web === message.webView }) else { return }
            return startDrag(window, id: body["id"] as? String ?? "", whole: body["whole"] as? Bool ?? false)
        }
        if body["cmd"] as? String == "crumpled" {
            if windows.contains(where: { $0.web === message.webView }) { crumpled[body["id"] as? String ?? ""] = body["kind"] as? String ?? "ball" }
            return
        }
        if body["cmd"] as? String == "resize" {
            guard let window = windows.first(where: { $0.web === message.webView }) else { return }
            return startResize(window, grip: body["grip"] as? String ?? "br")
        }
        guard message.webView === allNotes.web else { return }
        switch body["cmd"] as? String {
        case "state": report()
        case "set": change(body["name"] as? String ?? "", to: body["value"])
        case "gather": gather()
        case "told":
            settings.set(true, forKey: "toldAboutFading")
            report()
        case "demo": NSWorkspace.shared.open(URL(string: "\(address)/demo")!)
        case "extension": NSWorkspace.shared.activateFileViewerSelecting([extensionFolder])
        case "quit": quit()
        case "update": updater?.checkForUpdates(nil)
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
        submenu("Window", [("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = main
    }

    func registerHotKey() {
        if testFolder != nil { return }
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            let delegate = Unmanaged<AppDelegate>.fromOpaque(context!).takeUnretainedValue()
            var pressed = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &pressed)
            let number = pressed.id
            DispatchQueue.main.async { if number == 2 { delegate.openAll() } else { delegate.toggle() } }
            return noErr
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), nil)
        RegisterEventHotKey(UInt32(kVK_ANSI_L), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4C52_4E31), id: 1), GetApplicationEventTarget(), 0, &hotKey)
        RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4C52_4E31), id: 2), GetApplicationEventTarget(), 0, &allKey)
    }

    func watchForTests() {
        guard let folder = testFolder else { return }
        for (number, work) in [(SIGUSR1, { self.describe(into: folder) }), (SIGUSR2, { self.obey(from: folder) })] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler(handler: work)
            source.resume()
            signals.append(source)
        }
    }

    func describe(into folder: URL) {
        let facts: [String: Any] = [
            "windows": windows.map { window in
                ["ids": window.ids, "top": window.topID, "visible": window.panel.isVisible, "level": window.panel.level.rawValue, "ready": window.ready,
                 "process": window.web?.value(forKey: "_webProcessIdentifier") as? Int32 ?? 0,
                 "frame": [window.panel.frame.minX, window.panel.frame.minY, window.panel.frame.width, window.panel.frame.height]] as [String: Any]
            },
            "landed": landed.map { [$0.x, $0.y] },
            "screen": NSScreen.screens.map { [$0.visibleFrame.minX, $0.visibleFrame.minY, $0.visibleFrame.width, $0.visibleFrame.height] },
            "hidden": hidden, "size": size, "onTop": onTop, "open": allNotes.isOpen,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: facts) { try? data.write(to: folder.appendingPathComponent("state.json"), options: .atomic) }
    }

    func obey(from folder: URL) {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("command.json")),
              let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        let id = command["id"] as? String ?? ""
        let window = windows.first { $0.ids.contains(id) }
        func answer(_ value: Any?) {
            let result: [String: Any] = ["result": value ?? NSNull()]
            if let data = try? JSONSerialization.data(withJSONObject: result) { try? data.write(to: folder.appendingPathComponent("result.json"), options: .atomic) }
        }
        switch command["cmd"] as? String {
        case "crash":
            let pid = (window?.web ?? host)?.value(forKey: "_webProcessIdentifier") as? Int32 ?? 0
            if pid > 0 { kill(pid, SIGKILL) }
            answer(Int(pid))
        case "drag":
            guard let window, let x = command["x"] as? Double, let y = command["y"] as? Double else { return answer("missing") }
            pickUp(window, id: id, whole: command["whole"] as? Bool ?? true)
            window.panel.setFrameOrigin(NSPoint(x: x, y: y))
            drop(window, on: Placement.screen(holding: NSPoint(x: x + window.panel.frame.width / 2, y: y + window.panel.frame.height / 2)))
            answer("done")
        case "gather":
            gather()
            answer("done")
        case "lift":
            guard let window else { return answer("missing") }
            pickUp(window, id: id, whole: true)
            answer("done")
        case "release":
            guard let window else { return answer("missing") }
            drop(window, on: Placement.screen(holding: NSPoint(x: window.panel.frame.midX, y: window.panel.frame.midY)))
            answer("done")
        case "key":
            guard let target: NSWindow = id.isEmpty ? allNotes.window : window?.panel else { return answer("missing") }
            target.makeKey()
            answer(target.isKeyWindow)
        case "hover":
            guard let web = window?.web, let over = command["over"] as? Bool else { return answer("missing") }
            web.hover(over)
            answer("done")
        case "wake":
            NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: nil)
            answer("done")
        case "resize":
            guard let window, let scale = command["scale"] as? Double else { return answer("missing") }
            let frame = window.panel.frame
            let shape = Shape(scale: scale, wide: window.shape.wide, tall: window.shape.tall)
            try? library.resize(ids: window.ids, shape: shape, x: Double(frame.minX), y: Double(frame.maxY))
            answer("done")
        case "pull":
            guard let window, let grip = command["grip"] as? String, let x = command["x"] as? Double, let y = command["y"] as? Double else { return answer("missing") }
            puller(window, grip: grip)(NSSize(width: x, height: y))
            keepShape(window)
            answer("done")
        case "open":
            allNotes.open(owner: self, section: command["section"] as? String)
            answer("done")
        case "eval":
            guard let web: WKWebView = id.isEmpty ? allNotes.web : window?.web else { return answer("missing") }
            web.evaluateJavaScript(command["js"] as? String ?? "") { value, error in answer(error.map { "error: \($0.localizedDescription)" } ?? value) }
        default: answer("unknown")
        }
    }
}

if CommandLine.arguments.contains("--serve") {
    do {
        let routes = try makeRoutes()
        let server = Server(routes: routes)
        server.start(port: wantedPort) { ready in
            if !ready {
                FileHandle.standardError.write(Data("Port \(wantedPort) is already in use.\n".utf8))
                exit(1)
            }
            routes.library.tidy()
            routes.library.purge()
            print("Margin service on http://127.0.0.1:\(server.port)")
            fflush(stdout)
        }
        let checking = checkRegularly(routes.library) { routes.library.purge() }
        withExtendedLifetime((server, checking)) { RunLoop.main.run() }
    } catch {
        FileHandle.standardError.write(Data("\((error as? Refused)?.message ?? error.localizedDescription)\n".utf8))
        exit(1)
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

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
signal(SIGINT, SIG_DFL)
app.run()
