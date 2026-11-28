// Earlier versions could take over the Mac's bottom right hot corner. This gives it back.
import AppKit

private let environment = ProcessInfo.processInfo.environment

// The Mac keeps its own corner actions in the Dock's settings. Tests point this elsewhere.
struct MacCorner {
    let domain = environment["LEARN_DOCK_DOMAIN"] ?? "com.apple.dock"
    private let action = "wvous-br-corner"

    private func run(_ path: String, _ arguments: [String]) -> (ok: Bool, out: String) {
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        process.standardOutput = pipe
        process.standardError = Pipe()
        do { try process.run() } catch { return (false, "") }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return (process.terminationStatus == 0, String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
    }

    // nil means the setting was never written, which on a Mac means Quick Note.
    func stored() -> Int? {
        let result = run("/usr/bin/defaults", ["read", domain, action])
        return result.ok ? Int(result.out) : nil
    }

    func set(_ value: Int?) -> Bool {
        let result = value.map { run("/usr/bin/defaults", ["write", domain, action, "-int", String($0)]) }
            ?? run("/usr/bin/defaults", ["delete", domain, action])
        // The Dock only reads its settings when it starts.
        if result.ok && domain == "com.apple.dock" { _ = run("/usr/bin/killall", ["Dock"]) }
        return result.ok
    }
}

final class CornerReturn {
    private let store = UserDefaults(suiteName: environment["LEARN_SETTINGS"] ?? "local.learn.settings")!
    let mac = MacCorner()

    // What the Mac did before Margin took the corner, kept so it can be given back.
    private var before: String? {
        get { store.string(forKey: "cornerBefore") }
        set { store.set(newValue, forKey: "cornerBefore") }
    }

    // False means the corner could not be changed. It is then tried again at the next start.
    func giveBackToMac() -> Bool {
        guard let previous = before else { return true }
        // If the corner was changed since, that newer choice wins.
        if mac.stored() == 1 && !mac.set(Int(previous)) { return false }
        before = nil
        return true
    }

    func explainFailure() {
        let alert = NSAlert()
        alert.messageText = "Margin couldn't change the Mac's corner setting."
        alert.informativeText = "You can change it yourself in System Settings, under Desktop & Dock, then Hot Corners."
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }
}
