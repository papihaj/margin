import AppKit

enum Placement {
    static var scale: CGFloat = 1
    static var size: NSSize { size(by: 1) }
    static func size(by factor: CGFloat) -> NSSize { NSSize(width: (234 * scale * factor).rounded(), height: (238 * scale * factor).rounded()) }
    static var edge: NSEdgeInsets { edge(of: size) }
    static func edge(of size: NSSize) -> NSEdgeInsets {
        let k = size.width / 234
        return NSEdgeInsets(top: (20 * k).rounded(), left: (18 * k).rounded(), bottom: (20 * k).rounded(), right: (18 * k).rounded())
    }
    static var stacking: CGFloat { 30 * scale }

    static func paper(in frame: NSRect) -> NSRect {
        let edge = edge(of: frame.size)
        return NSRect(x: frame.minX + edge.left, y: frame.minY + edge.bottom, width: frame.width - edge.left - edge.right, height: frame.height - edge.top - edge.bottom)
    }

    static func frame(x: Double, y: Double, by factor: CGFloat = 1) -> NSRect {
        let size = size(by: factor)
        return NSRect(x: CGFloat(x), y: CGFloat(y) - size.height, width: size.width, height: size.height)
    }

    static func screen(holding point: NSPoint) -> NSScreen {
        NSScreen.screens.first { NSPointInRect(point, $0.frame.insetBy(dx: -1, dy: -1)) } ?? NSScreen.screens.first ?? NSScreen.main!
    }

    static func fit(_ frame: NSRect, on screen: NSScreen) -> NSRect {
        let area = screen.visibleFrame
        let edge = edge(of: frame.size)
        var fitted = frame
        fitted.origin.x = min(max(frame.minX, area.minX - edge.left), area.maxX - frame.width + edge.right).rounded()
        fitted.origin.y = min(max(frame.minY, area.minY - edge.bottom), area.maxY - frame.height + edge.top).rounded()
        return fitted
    }

    static func near(_ point: NSPoint, step: Int) -> NSRect {
        let screen = screen(holding: point)
        let area = screen.visibleFrame
        let paper = size.width - edge.left - edge.right
        let gap = 14 + CGFloat(step) * 26
        var left = point.x + gap
        if left + paper > area.maxX { left = point.x - gap - paper }
        var top = point.y - gap
        if top - paper < area.minY { top = point.y + gap + paper }
        return fit(frame(x: Double(left - edge.left), y: Double(top + edge.top)), on: screen)
    }

    static func free(avoiding taken: [NSRect], on screen: NSScreen, by factor: CGFloat = 1) -> NSRect {
        let area = screen.visibleFrame
        let size = size(by: factor)
        let edge = edge(of: size)
        var x = area.maxX - size.width + 8
        while x >= area.minX - edge.left {
            var y = area.maxY - size.height
            while y >= area.minY - edge.bottom {
                let spot = NSRect(x: x, y: y, width: size.width, height: size.height)
                let room = paper(in: spot).insetBy(dx: -5, dy: -5)
                if !taken.contains(where: { paper(in: $0).insetBy(dx: -5, dy: -5).intersects(room) }) { return spot }
                y -= 24
            }
            x -= 24
        }
        let step = CGFloat(taken.count % 8) * 26
        return fit(NSRect(x: area.midX - size.width / 2 + step, y: area.midY - size.height / 2 - step, width: size.width, height: size.height), on: screen)
    }
}
