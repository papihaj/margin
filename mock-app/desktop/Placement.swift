// Where the stack sits.
import AppKit

private let environment = ProcessInfo.processInfo.environment

// The stack is placed by its bottom right corner, so it grows up and to the left.
final class Placement {
    private let store = UserDefaults(suiteName: environment["LEARN_SETTINGS"] ?? "local.learn.settings")!
    // Dropping the stack this close to its home corner puts it back there.
    let snap: CGFloat = 60

    // nil means the home corner: the bottom right of the main screen.
    var spot: NSPoint? {
        get { store.string(forKey: "spot").map(NSPointFromString) }
        set { store.set(newValue.map(NSStringFromPoint), forKey: "spot") }
    }
    static func screen(holding point: NSPoint) -> NSScreen? {
        NSScreen.screens.first { NSPointInRect(point, $0.frame.insetBy(dx: -1, dy: -1)) }
    }

    var home: NSPoint {
        let visible = (NSScreen.screens.first ?? NSScreen.main!).visibleFrame
        return NSPoint(x: visible.maxX, y: visible.minY)
    }

    // Keeps a window of this size wholly on one screen.
    static func fit(_ frame: NSRect, into area: NSRect) -> NSRect {
        var fitted = frame
        fitted.origin.x = min(max(frame.minX, area.minX), area.maxX - frame.width)
        fitted.origin.y = min(max(frame.minY, area.minY), area.maxY - frame.height)
        return fitted
    }

    func frame(for size: NSSize) -> NSRect {
        var corner = home
        if let saved = spot {
            // A screen that has been unplugged sends the stack home.
            if NSScreen.screens.contains(where: { $0.frame.intersects(NSRect(x: saved.x - size.width / 2, y: saved.y, width: 1, height: size.height / 2)) }) {
                corner = saved
            }
        }
        let wanted = NSRect(x: corner.x - size.width, y: corner.y, width: size.width, height: size.height)
        let probe = NSPoint(x: wanted.midX, y: wanted.minY + 1)
        let area = (Placement.screen(holding: probe) ?? NSScreen.screens.first ?? NSScreen.main!).visibleFrame
        return Placement.fit(wanted, into: area)
    }

    // Remembers where a drag ended, on whichever screen the pointer was.
    func drop(_ frame: NSRect, pointer: NSPoint) {
        let area = (Placement.screen(holding: pointer) ?? NSScreen.screens.first ?? NSScreen.main!).visibleFrame
        let fitted = Placement.fit(frame, into: area)
        let corner = NSPoint(x: fitted.maxX, y: fitted.minY)
        spot = hypot(corner.x - home.x, corner.y - home.y) < snap ? nil : corner
    }
}
