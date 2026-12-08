import AppKit

enum Placement {
    static let side: CGFloat = 198
    static var scale: CGFloat = 1
    static var stacking: CGFloat { 30 * scale }

    static func zoom(_ shape: Shape) -> CGFloat { scale * CGFloat(shape.scale) }

    static func size(of shape: Shape) -> NSSize {
        let width: CGFloat = 36 + side * CGFloat(shape.wide)
        let height: CGFloat = 40 + side * CGFloat(shape.tall)
        let factor = CGFloat(shape.scale)
        return NSSize(width: (width * scale * factor).rounded(), height: (height * scale * factor).rounded())
    }

    static func edge(of shape: Shape) -> NSEdgeInsets {
        let k = zoom(shape)
        return NSEdgeInsets(top: (20 * k).rounded(), left: (18 * k).rounded(), bottom: (20 * k).rounded(), right: (18 * k).rounded())
    }

    static func paper(in frame: NSRect, _ shape: Shape) -> NSRect {
        let edge = edge(of: shape)
        return NSRect(x: frame.minX + edge.left, y: frame.minY + edge.bottom, width: frame.width - edge.left - edge.right, height: frame.height - edge.top - edge.bottom)
    }

    static func frame(x: Double, y: Double, _ shape: Shape) -> NSRect {
        let size = size(of: shape)
        return NSRect(x: CGFloat(x), y: CGFloat(y) - size.height, width: size.width, height: size.height)
    }

    static func screen(holding point: NSPoint) -> NSScreen {
        NSScreen.screens.first { NSPointInRect(point, $0.frame.insetBy(dx: -1, dy: -1)) } ?? NSScreen.screens.first ?? NSScreen.main!
    }

    static func fit(_ frame: NSRect, _ shape: Shape, on screen: NSScreen) -> NSRect {
        let area = screen.visibleFrame
        let edge = edge(of: shape)
        var fitted = frame
        fitted.origin.x = min(max(frame.minX, area.minX - edge.left), area.maxX - frame.width + edge.right).rounded()
        fitted.origin.y = min(max(frame.minY, area.minY - edge.bottom), area.maxY - frame.height + edge.top).rounded()
        return fitted
    }

    static func near(_ point: NSPoint, step: Int, _ shape: Shape) -> NSRect {
        let screen = screen(holding: point)
        let area = screen.visibleFrame
        let size = size(of: shape)
        let edge = edge(of: shape)
        let width: CGFloat = size.width - edge.left - edge.right
        let height: CGFloat = size.height - edge.top - edge.bottom
        let gap = 14 + CGFloat(step) * 26
        var left = point.x + gap
        if left + width > area.maxX { left = point.x - gap - width }
        var top = point.y - gap
        if top - height < area.minY { top = point.y + gap + height }
        return fit(frame(x: Double(left - edge.left), y: Double(top + edge.top), shape), shape, on: screen)
    }

    static func free(avoiding taken: [NSRect], on screen: NSScreen, _ shape: Shape) -> NSRect {
        let area = screen.visibleFrame
        let size = size(of: shape)
        let edge = edge(of: shape)
        var x = area.maxX - size.width + 8
        while x >= area.minX - edge.left {
            var y = area.maxY - size.height
            while y >= area.minY - edge.bottom {
                let spot = NSRect(x: x, y: y, width: size.width, height: size.height)
                let room = paper(in: spot, shape).insetBy(dx: -5, dy: -5)
                if !taken.contains(where: { $0.insetBy(dx: -5, dy: -5).intersects(room) }) { return spot }
                y -= 24
            }
            x -= 24
        }
        let step = CGFloat(taken.count % 8) * 26
        return fit(NSRect(x: area.midX - size.width / 2 + step, y: area.midY - size.height / 2 - step, width: size.width, height: size.height), shape, on: screen)
    }

    static func resized(_ was: Shape, in start: NSRect, grip: String, by moved: NSSize, on screen: NSScreen) -> (shape: Shape, frame: NSRect) {
        let left = grip.contains("l")
        let right = grip.contains("r")
        let top = grip.contains("t")
        let bottom = grip.contains("b")
        let across: CGFloat = right ? moved.width : left ? -moved.width : 0
        let down: CGFloat = bottom ? -moved.height : top ? moved.height : 0
        let sideways = left || right
        let corner = sideways && (top || bottom)
        let unit: CGFloat = side * zoom(was)
        let old: Double
        let wanted: Double
        let limits: ClosedRange<Double>
        if corner {
            let ratio: CGFloat = 1 + (across / start.width + down / start.height) / 2
            old = was.scale
            wanted = old * Double(ratio)
            limits = Shape.scales
        } else {
            let pulled: CGFloat = sideways ? across : down
            old = sideways ? was.wide : was.tall
            wanted = old + Double(pulled / unit)
            limits = Shape.stretches
        }
        let held = paper(in: start, was)
        let allowed = screen.visibleFrame.union(held).insetBy(dx: -0.5, dy: -0.5)
        func result(_ value: Double) -> (shape: Shape, frame: NSRect) {
            let shape: Shape
            if corner {
                shape = Shape(scale: value, wide: was.wide, tall: was.tall)
            } else if sideways {
                shape = Shape(scale: was.scale, wide: value, tall: was.tall)
            } else {
                shape = Shape(scale: was.scale, wide: was.wide, tall: value)
            }
            let size = size(of: shape)
            let edge = edge(of: shape)
            let x: CGFloat = left ? held.maxX + edge.right - size.width : held.minX - edge.left
            let y: CGFloat = bottom ? held.maxY + edge.top - size.height : held.minY - edge.bottom
            return (shape, NSRect(x: x, y: y, width: size.width, height: size.height))
        }
        var value = Shape.clamp(wanted, to: limits)
        var next = result(value)
        while value > old && !allowed.contains(paper(in: next.frame, next.shape)) {
            value = max(old, value - 0.01)
            next = result(value)
        }
        return next
    }
}
