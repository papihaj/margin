import AppKit

final class Flight {
    private static var airborne: [ObjectIdentifier: Flight] = [:]
    private let panel: NSPanel
    private let ball = CALayer()
    private let kind: String
    private var timer: Timer?

    static func trash(near point: NSPoint) -> NSPoint {
        typealias Ask = @convention(c) (UnsafeMutablePointer<CGRect>) -> Void
        var dock = CGRect.zero
        if let found = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CoreDockGetRect") { unsafeBitCast(found, to: Ask.self)(&dock) }
        let screens = NSScreen.screens
        if dock.width > 0, dock.height > 0, let primary = screens.first {
            let thick = min(dock.width, dock.height)
            let across = dock.width >= dock.height
            let spot = NSPoint(x: across ? dock.maxX - thick * 0.43 : dock.midX, y: primary.frame.height - (across ? dock.midY : dock.maxY - thick * 0.43))
            func away(_ screen: NSScreen) -> CGFloat {
                hypot(spot.x - min(max(spot.x, screen.frame.minX), screen.frame.maxX), spot.y - min(max(spot.y, screen.frame.minY), screen.frame.maxY))
            }
            let home = screens.min { away($0) < away($1) }!.frame
            return NSPoint(x: min(max(spot.x, home.minX + 12), home.maxX - 12), y: min(max(spot.y, home.minY + 12), home.maxY - 12))
        }
        let area = Placement.screen(holding: point).frame
        return NSPoint(x: area.maxX - 40, y: area.minY + 20)
    }

    private static func paper(_ diameter: CGFloat) -> NSImage {
        NSImage(size: NSSize(width: diameter, height: diameter), flipped: false) { box in
            func at(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: box.minX + x * diameter / 100, y: box.minY + y * diameter / 100) }
            func fill(_ points: [NSPoint], _ shade: CGFloat) {
                let path = NSBezierPath()
                path.move(to: points[0])
                points.dropFirst().forEach { path.line(to: $0) }
                path.close()
                NSColor(srgbRed: shade, green: shade, blue: shade * 0.98, alpha: 1).setFill()
                path.fill()
            }
            let rim = [at(34, 96), at(55, 90), at(76, 95), at(83, 77), at(98, 62), at(89, 45), at(95, 24), at(72, 17), at(60, 3), at(41, 11), at(18, 6), at(15, 27), at(2, 44), at(13, 60), at(7, 80), at(27, 82)]
            let fold = [at(44, 71), at(70, 66), at(73, 38), at(50, 27), at(28, 44), at(49, 51)]
            fill(rim, 0.95)
            let facets: [([NSPoint], CGFloat)] = [
                ([rim[0], rim[1], fold[0]], 0.99), ([rim[1], fold[1], fold[0]], 0.87), ([rim[1], rim[2], rim[3], fold[1]], 0.97),
                ([rim[3], rim[4], fold[1]], 0.83), ([rim[4], rim[5], fold[2], fold[1]], 0.93), ([rim[5], rim[6], fold[2]], 1.0),
                ([rim[6], rim[7], fold[2]], 0.8), ([rim[7], rim[8], fold[3], fold[2]], 0.89), ([rim[8], rim[9], fold[3]], 0.97),
                ([rim[9], rim[10], fold[4], fold[3]], 0.84), ([rim[10], rim[11], fold[4]], 0.94), ([rim[11], rim[12], fold[4]], 0.78),
                ([rim[12], rim[13], fold[4]], 0.91), ([rim[13], rim[14], rim[15], fold[0]], 1.0), ([rim[13], fold[0], fold[4]], 0.86),
                ([rim[15], rim[0], fold[0]], 0.82), ([fold[0], fold[1], fold[5]], 0.98), ([fold[1], fold[2], fold[5]], 0.9),
                ([fold[2], fold[3], fold[5]], 0.96), ([fold[3], fold[4], fold[5]], 0.88), ([fold[4], fold[0], fold[5]], 0.93),
            ]
            facets.forEach { fill($0.0, $0.1) }
            return true
        }
    }

    private static func shape(_ diameter: CGFloat, _ draw: @escaping ((CGFloat, CGFloat) -> NSPoint) -> Void) -> NSImage {
        NSImage(size: NSSize(width: diameter, height: diameter), flipped: false) { box in
            draw { NSPoint(x: box.minX + $0 * diameter / 100, y: box.minY + $1 * diameter / 100) }
            return true
        }
    }

    private static func polygon(_ points: [NSPoint], _ colour: NSColor) {
        let path = NSBezierPath()
        path.move(to: points[0])
        points.dropFirst().forEach { path.line(to: $0) }
        path.close()
        colour.setFill()
        path.fill()
    }

    private static func dot(_ centre: NSPoint, _ radius: CGFloat, _ colour: NSColor) {
        colour.setFill()
        NSBezierPath(ovalIn: NSRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2)).fill()
    }

    private static func plane(_ diameter: CGFloat) -> NSImage {
        shape(diameter) { at in
            polygon([at(0, 85), at(100, 50), at(22, 50)], NSColor(white: 0.98, alpha: 1))
            polygon([at(22, 50), at(100, 50), at(0, 15)], NSColor(white: 0.84, alpha: 1))
            polygon([at(22, 50), at(100, 50), at(14, 34)], NSColor(white: 0.74, alpha: 1))
        }
    }

    private static func snow(_ diameter: CGFloat) -> NSImage {
        shape(diameter) { at in
            dot(at(50, 50), diameter * 0.46, NSColor(srgbRed: 0.77, green: 0.85, blue: 0.92, alpha: 1))
            dot(at(46, 55), diameter * 0.39, NSColor(srgbRed: 0.93, green: 0.96, blue: 0.98, alpha: 1))
            dot(at(38, 64), diameter * 0.2, .white)
        }
    }

    private static func flakes(_ diameter: CGFloat) -> NSImage {
        shape(diameter) { at in
            for flake in 0..<9 {
                let angle = CGFloat(flake) / 9 * 2 * .pi
                let reach: CGFloat = flake % 2 == 1 ? 40 : 24
                dot(at(50 + reach * cos(angle), 50 + reach * sin(angle)), diameter * (flake % 3 == 0 ? 0.09 : 0.06), .white)
            }
        }
    }

    static func start(from: NSPoint, diameter: CGFloat, kind: String, sound: Bool, landed: @escaping (NSPoint) -> Void) {
        let flight = Flight(diameter: diameter, kind: kind)
        airborne[ObjectIdentifier(flight)] = flight
        flight.go(from: from, to: trash(near: from), diameter: diameter, sound: sound, landed: landed)
    }

    private init(diameter: CGFloat, kind: String) {
        self.kind = kind
        let side = (diameter * 1.5).rounded()
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: side, height: side), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.level = .popUpMenu
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        let view = NSView(frame: NSRect(x: 0, y: 0, width: side, height: side))
        view.wantsLayer = true
        ball.frame = NSRect(x: (side - diameter) / 2, y: (side - diameter) / 2, width: diameter, height: diameter)
        ball.contents = kind == "plane" ? Flight.plane(diameter) : kind == "snowball" ? Flight.snow(diameter) : Flight.paper(diameter)
        ball.shadowOpacity = 0.3
        ball.shadowRadius = 5
        ball.shadowOffset = CGSize(width: 0, height: -3)
        view.layer?.addSublayer(ball)
        panel.contentView = view
    }

    private func go(from: NSPoint, to: NSPoint, diameter: CGFloat, sound: Bool, landed: @escaping (NSPoint) -> Void) {
        let lift = min(max(hypot(to.x - from.x, to.y - from.y) * 0.22, 90), 260)
        let top = NSPoint(x: (from.x + to.x) / 2, y: max(from.y, to.y) + lift)
        let began = CACurrentMediaTime()
        let half = panel.frame.width / 2
        panel.setFrameOrigin(NSPoint(x: from.x - half, y: from.y - half))
        panel.orderFrontRegardless()
        timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [self] timer in
            let t = CGFloat(min((CACurrentMediaTime() - began) / 0.75, 1))
            let u: CGFloat = pow(t, 1.2)
            let near: CGFloat = (1 - u) * (1 - u)
            let middle: CGFloat = 2 * (1 - u) * u
            let far: CGFloat = u * u
            let x: CGFloat = near * from.x + middle * top.x + far * to.x
            let y: CGFloat = near * from.y + middle * top.y + far * to.y
            let at = NSPoint(x: x, y: y)
            panel.setFrameOrigin(NSPoint(x: at.x - half, y: at.y - half))
            let end: CGFloat = kind == "plane" || kind == "snowball" ? 30 : 18
            let size = 1 - (1 - min(end / diameter, 1)) * u
            let across: CGFloat = (1 - u) * (top.x - from.x) + u * (to.x - top.x)
            let up: CGFloat = (1 - u) * (top.y - from.y) + u * (to.y - top.y)
            let turn: CGFloat = kind == "plane" ? atan2(up, across) + sin(u * 4 * .pi) * 0.12 : -u * (kind == "snowball" ? 2 : 3.6) * .pi
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            ball.setAffineTransform(CGAffineTransform(rotationAngle: turn).scaledBy(x: size, y: size))
            ball.opacity = Float(kind != "snowball" && t > 0.92 ? (1 - t) / 0.08 : 1)
            if kind == "snowball" && t == 1 {
                let burst = CGFloat(min((CACurrentMediaTime() - began - 0.75) / 0.25, 1))
                ball.contents = Flight.flakes(diameter)
                ball.setAffineTransform(CGAffineTransform(scaleX: 0.35 + burst * 0.65, y: 0.35 + burst * 0.65))
                ball.opacity = Float(1 - burst)
            }
            CATransaction.commit()
            if t < 1 || (kind == "snowball" && CACurrentMediaTime() - began < 1) { return }
            timer.invalidate()
            panel.close()
            if sound && UserDefaults.standard.object(forKey: "com.apple.sound.uiaudio.enabled") as? Int != 0 {
                NSSound(contentsOfFile: "/System/Library/Components/CoreAudio.component/Contents/SharedSupport/SystemSounds/dock/drag to trash.aif", byReference: true)?.play()
            }
            Flight.airborne[ObjectIdentifier(self)] = nil
            landed(to)
        }
        RunLoop.main.add(timer!, forMode: .common)
    }
}
