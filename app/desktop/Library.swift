import Foundation

struct Look: Codable, Equatable {
    var paper: String
    var accent: String
}

struct Group: Codable, Equatable {
    var id: String
    var style: String
    var site: String
    var look: Look?

    init(id: String, style: String, site: String) {
        self.id = id
        self.style = style
        self.site = site
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        style = (try? values.decode(String.self, forKey: .style)) ?? "fold"
        site = (try? values.decode(String.self, forKey: .site)) ?? ""
    }
}

struct Shape: Equatable {
    static let scales = 0.7...2.0
    static let stretches = 0.8...2.0
    static func clamp(_ value: Double, to limits: ClosedRange<Double>) -> Double { min(max(value, limits.lowerBound), limits.upperBound) }

    let scale: Double
    let wide: Double
    let tall: Double

    init(scale: Double? = nil, wide: Double? = nil, tall: Double? = nil) {
        self.scale = Shape.clamp(scale ?? 1, to: Shape.scales)
        self.wide = Shape.clamp(wide ?? 1, to: Shape.stretches)
        self.tall = Shape.clamp(tall ?? 1, to: Shape.stretches)
    }
}

struct Spot: Equatable {
    let x: Double?
    let y: Double?
    let scale: Double?
    let wide: Double?
    let tall: Double?
    let group: Group?

    init(_ note: Note) {
        x = note.x
        y = note.y
        scale = note.scale
        wide = note.wide
        tall = note.tall
        group = note.group
    }

    func put(on note: inout Note) {
        note.x = x
        note.y = y
        note.scale = scale
        note.wide = wide
        note.tall = tall
        note.group = group
    }
}

struct Regrouped {
    let was: Note
    let now: Spot
}

struct Note: Codable, Equatable {
    var id: String
    var text: String
    var url: String
    var title: String
    var createdAt: Double
    var style: String
    var x: Double?
    var y: Double?
    var z: Int
    var scale: Double?
    var wide: Double?
    var tall: Double?
    var group: Group?
    var look: Look?
    var deletedAt: Double?
    var site: String?
    var touched: Double?
    var spared: Bool?
    var faded: Double?
    var paper: String?

    init(id: String, text: String, url: String, title: String, createdAt: Double, style: String) {
        self.id = id
        self.text = text
        self.url = url
        self.title = title
        self.createdAt = createdAt
        self.style = style
        z = 0
    }

    var shape: Shape { Shape(scale: scale, wide: wide, tall: tall) }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        text = try values.decode(String.self, forKey: .text)
        url = try values.decode(String.self, forKey: .url)
        title = (try? values.decode(String.self, forKey: .title)) ?? ""
        createdAt = (try? values.decode(Double.self, forKey: .createdAt)) ?? 0
        style = (try? values.decode(String.self, forKey: .style)) ?? ""
        x = try? values.decode(Double.self, forKey: .x)
        y = try? values.decode(Double.self, forKey: .y)
        z = max(-1_000_000_000, min(1_000_000_000, (try? values.decode(Int.self, forKey: .z)) ?? 0))
        scale = (try? values.decode(Double.self, forKey: .scale)).map { Shape.clamp($0, to: Shape.scales) }
        wide = (try? values.decode(Double.self, forKey: .wide)).map { Shape.clamp($0, to: Shape.stretches) }
        tall = (try? values.decode(Double.self, forKey: .tall)).map { Shape.clamp($0, to: Shape.stretches) }
        group = try? values.decode(Group.self, forKey: .group)
        deletedAt = try? values.decode(Double.self, forKey: .deletedAt)
        touched = try? values.decode(Double.self, forKey: .touched)
        spared = try? values.decode(Bool.self, forKey: .spared)
        paper = try? values.decode(String.self, forKey: .paper)
    }
}

struct Site: Codable, Equatable {
    var style: String
    var look: Look?
    var accent: String?

    init(style: String) { self.style = style }

    init(from decoder: Decoder) throws {
        if let style = try? decoder.singleValueContainer().decode(String.self) {
            self.style = style
            return
        }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        style = (try? values.decode(String.self, forKey: .style)) ?? ""
        look = try? values.decode(Look.self, forKey: .look)
        accent = try? values.decode(String.self, forKey: .accent)
    }
}

struct Shelf: Codable {
    var version = 1
    var notes: [Note] = []
    var deleted: [Note] = []
    var sites: [String: Site] = [:]

    init() {}

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        version = try values.decode(Int.self, forKey: .version)
        notes = try values.decode([Note].self, forKey: .notes)
        deleted = try values.decodeIfPresent([Note].self, forKey: .deleted) ?? []
        sites = try values.decodeIfPresent([String: Site].self, forKey: .sites) ?? [:]
    }
}

extension Shelf {
    func differs(from other: Shelf) -> Bool {
        notes != other.notes || deleted != other.deleted || sites != other.sites
    }
}

struct Refused: Error {
    let status: Int
    let message: String
    init(_ status: Int, _ message: String) {
        self.status = status
        self.message = message
    }
}

struct Papers {
    let order: [String]
    let everyday: [String]
    let seasonal: [String: [String]]

    init(file: URL) throws {
        let text = try String(contentsOf: file, encoding: .utf8)
        guard let line = text.split(separator: "\n").first(where: { $0.hasPrefix("  families: ") }),
              let families = try JSONSerialization.jsonObject(with: Data(line.dropFirst("  families: ".count).dropLast().utf8)) as? [[Any]] else {
            throw Refused(500, "The note designs could not be read.")
        }
        func mixed(_ chosen: [[Any]]) -> [String] {
            let slugs = chosen.map { family in (family[1] as? [[Any]] ?? []).compactMap { $0.first as? String } }
            let longest = slugs.map(\.count).max() ?? 0
            return (0..<longest).flatMap { at in slugs.compactMap { at < $0.count ? $0[at] : nil } }
        }
        order = mixed(families)
        everyday = mixed(families.filter { !seasons.contains($0.first as? String ?? "") })
        seasonal = Dictionary(uniqueKeysWithValues: seasons.map { name in (name, mixed(families.filter { $0.first as? String == name })) })
        if everyday.isEmpty { throw Refused(500, "The note designs could not be read.") }
    }
}

// Families that are only used in their season, never in the everyday mix.
let seasons = ["Christmas", "Winter"]

// Out of 5 new websites, how many get a seasonal design, and from which families.
// Christmas designs stop after the 25th; winter ones are common until New Year's Day, then rarer until March.
func season(on day: Date) -> (share: Int, families: [String]) {
    let parts = Calendar(identifier: .gregorian).dateComponents([.month, .day], from: day)
    switch (parts.month!, parts.day!) {
    case (12, ...14): return (1, ["Christmas", "Winter"])
    case (12, ...25): return (3, ["Christmas", "Winter"])
    case (12, _), (1, 1): return (3, ["Winter"])
    case (1, _), (2, _): return (1, ["Winter"])
    default: return (0, [])
    }
}

func today() -> Date {
    guard let text = ProcessInfo.processInfo.environment["MARGIN_TODAY"] else { return Date() }
    let format = DateFormatter()
    format.dateFormat = "yyyy-MM-dd"
    return format.date(from: text) ?? Date()
}

func siteOf(_ address: String) -> String {
    if address.isEmpty { return "Notes" }
    guard let host = URLComponents(string: address)?.host?.lowercased(), !host.isEmpty else { return address }
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
}

func pageKey(_ address: String) -> String {
    guard var parts = URLComponents(string: address) else { return address }
    parts.scheme = parts.scheme?.lowercased()
    parts.host = parts.host?.lowercased()
    if let fragment = parts.fragment, !(fragment.hasPrefix("/") || fragment.hasPrefix("!")) { parts.fragment = nil }
    var key = parts.string ?? address
    if key.hasSuffix("/") { key.removeLast() }
    return key
}

func sameWords(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
}

func milliseconds() -> Double { (Date().timeIntervalSince1970 * 1_000).rounded() }

func isColour(_ value: Any?) -> Bool {
    guard let text = value as? String else { return false }
    return text.count == 7 && text.hasPrefix("#") && text.dropFirst().allSatisfy { $0.isASCII && $0.isHexDigit }
}

final class Library {
    static let limit = 2_000
    static let longestAddress = 8_000
    static let keptAfterDelete: Double = 24 * 60 * 60 * 1_000
    static let week: Double = 604_800_000
    private static let renamed = ["yellow": "fold", "pink": "washi", "pass": "boarding", "mint": "pin"]

    let file: URL
    let papers: Papers
    let bin: URL?
    let lifetime: Double
    private(set) var fading: Bool
    var held: () -> Set<String> = { [] }
    var onChange: () -> Void = {}
    var onTrash: ([String]) -> Void = { _ in }
    private var shelf: Shelf
    private var unwritten = false
    private var checked: Double = 0
    private var grouping: [Regrouped] = []

    init(directory: URL, papers: Papers, bin: URL?, lifetime: Double, fading: Bool) throws {
        self.papers = papers
        self.bin = bin
        self.lifetime = lifetime
        self.fading = fading
        let named = directory.appendingPathComponent("notes.json")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let linked = (try? FileManager.default.destinationOfSymbolicLink(atPath: named.path)) != nil
        file = linked ? named.resolvingSymlinksInPath() : named
        if linked && !FileManager.default.fileExists(atPath: file.path) { throw Refused(500, "\(named.path) could not be read, so nothing was changed. It points to a file that is missing.") }
        if FileManager.default.fileExists(atPath: file.path) {
            do {
                shelf = try JSONDecoder().decode(Shelf.self, from: Data(contentsOf: file))
            } catch {
                throw Refused(500, "\(file.path) could not be read, so nothing was changed. Fix or move the file.")
            }
            if shelf.version != 1 { throw Refused(500, "\(file.path) is from another version, so nothing was changed.") }
        } else {
            shelf = Shelf()
        }
        let loaded = shelf
        arrange()
        _ = forgetDeleted()
        unwritten = shelf.differs(from: loaded) || !FileManager.default.fileExists(atPath: file.path)
    }

    private func current(_ style: String) -> String {
        let name = Library.renamed[style] ?? style
        return papers.order.contains(name) ? name : ""
    }

    func tidy() {
        if unwritten { unwritten = (try? write(shelf)) == nil }
        let folder = file.deletingLastPathComponent()
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasPrefix("\(file.lastPathComponent).sb-") {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    private func arrange() {
        let now = milliseconds()
        for index in shelf.deleted.indices where shelf.deleted[index].deletedAt == nil { shelf.deleted[index].deletedAt = now }
        for index in shelf.notes.indices {
            let note = shelf.notes[index]
            if let touched = note.touched, touched > 0, touched >= note.createdAt { continue }
            shelf.notes[index].touched = now
        }
        for (name, site) in shelf.sites { shelf.sites[name]?.style = current(site.style) }
        for name in shelf.sites.keys.sorted() where shelf.sites[name]!.style.isEmpty { shelf.sites[name]!.style = pick(for: name, avoiding: shelf.sites) }
        for index in shelf.notes.indices { shelf.notes[index] = styled(shelf.notes[index]) }
        for index in shelf.deleted.indices { shelf.deleted[index] = styled(shelf.deleted[index]) }
        for index in shelf.notes.indices {
            guard var group = shelf.notes[index].group else { continue }
            if group.site.isEmpty { group.site = siteOf(shelf.notes.first { $0.group?.id == group.id }!.url) }
            group.style = current(group.style).isEmpty ? shelf.sites[group.site]?.style ?? style(for: shelf.notes.first { $0.group?.id == group.id }!.url) : current(group.style)
            shelf.notes[index].group = group
        }
    }

    private func pick(for name: String, avoiding sites: [String: Site]) -> String {
        let used = Dictionary(sites.values.map { ($0.style, 1) }, uniquingKeysWith: +)
        let now = season(on: today())
        let seasonal = now.families.flatMap { papers.seasonal[$0] ?? [] }
        let choices = !seasonal.isEmpty && Int.random(in: 0..<5) < now.share ? seasonal : papers.everyday
        let fewest = choices.map { used[$0, default: 0] }.min()
        let free = choices.filter { used[$0, default: 0] == fewest }
        return free.min { "\(name) \($0)".hashValue < "\(name) \($1)".hashValue } ?? "fold"
    }

    private func styled(_ note: Note) -> Note {
        var note = note
        let own = current(note.paper ?? "")
        note.paper = own.isEmpty ? nil : own
        note.style = own.isEmpty ? style(for: note.url) : own
        return note
    }

    private func style(for url: String) -> String {
        let name = siteOf(url)
        if let site = shelf.sites[name] { return site.style }
        let chosen = pick(for: name, avoiding: shelf.sites)
        shelf.sites[name] = Site(style: chosen)
        return chosen
    }

    private func write(_ next: Shelf) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(next).write(to: file, options: .atomic)
    }

    private func change<Result>(_ work: () throws -> Result) throws -> Result {
        let before = shelf
        do {
            let result = try work()
            try write(shelf)
            onChange()
            return result
        } catch {
            shelf = before
            if let refused = error as? Refused { throw refused }
            throw Refused(500, "Your notes could not be saved.")
        }
    }

    private func look(of name: String) -> Look? {
        guard let site = shelf.sites[name] else { return nil }
        guard let accent = site.accent else { return site.look }
        return Look(paper: site.look?.paper ?? "#ffffff", accent: accent)
    }

    private func age(of note: Note, at now: Double) -> Double {
        guard fading, let touched = note.touched else { return 0 }
        return max(0, (now - touched) / lifetime)
    }

    private func dressed(_ notes: [Note]) -> [Note] {
        let now = milliseconds()
        return notes.map { note in
            var next = note
            let part: Double = min(age(of: note, at: now), 1.0)
            let faded: Double = (part * 100).rounded(.down) / 100
            next.faded = faded > 0 ? faded : nil
            next.site = siteOf(note.url)
            next.look = look(of: next.site!)
            if let group = note.group { next.group?.look = look(of: group.site) }
            return next
        }
    }

    var notes: [Note] { dressed(shelf.notes) }
    var sites: [String: Site] { shelf.sites }

    private func index(_ id: Any?) throws -> Int {
        guard let id = id as? String, let at = shelf.notes.firstIndex(where: { $0.id == id }) else { throw Refused(404, "That note is gone.") }
        return at
    }

    private func members(of note: Note) -> [Note] {
        guard let group = note.group else { return [note] }
        return shelf.notes.filter { $0.group?.id == group.id }
    }

    private func dissolve() {
        var counts: [String: Int] = [:]
        for note in shelf.notes { if let id = note.group?.id { counts[id, default: 0] += 1 } }
        for at in shelf.notes.indices {
            if let id = shelf.notes[at].group?.id, counts[id]! < 2 { shelf.notes[at].group = nil }
        }
    }

    private func words(_ value: Any?) throws -> String {
        let text = ((value as? String) ?? "").replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { throw Refused(400, "The note is empty.") }
        var kept = Substring(text.prefix(Library.limit))
        while kept.utf16.count > Library.limit { kept.removeLast() }
        if kept.isEmpty { throw Refused(400, "The note is too long.") }
        return String(kept)
    }

    func add(url: Any?, title: Any?, text: Any?, look: Any?) throws -> (status: String, note: Note) {
        let address = String(((url as? String) ?? "").prefix(Library.longestAddress))
        let own = (url as? String) == ""
        guard own || address.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil else { throw Refused(400, "Only web pages can be saved.") }
        let saying = try words(text)
        return try change {
            let name = siteOf(address)
            let chosen = style(for: address)
            if shelf.sites[name]?.look == nil, let colours = look as? [String: Any], isColour(colours["paper"]), isColour(colours["accent"]) {
                shelf.sites[name]?.look = Look(paper: colours["paper"] as! String, accent: colours["accent"] as! String)
            }
            let page = pageKey(address)
            let words = sameWords(saying)
            if !own, let same = shelf.notes.first(where: { pageKey($0.url) == page && sameWords($0.text) == words }) {
                let pile = members(of: same)
                let top = pile.map(\.z).max()! + 1
                for at in shelf.notes.indices where pile.contains(where: { $0.id == shelf.notes[at].id }) {
                    shelf.notes[at].x = nil
                    shelf.notes[at].y = nil
                    if shelf.notes[at].id == same.id {
                        shelf.notes[at].z = top
                        renew(at, milliseconds())
                    }
                }
                return ("duplicate", dressed([shelf.notes.first { $0.id == same.id }!])[0])
            }
            let now = milliseconds()
            var note = Note(id: UUID().uuidString.lowercased(), text: saying, url: address, title: String(((title as? String) ?? "").prefix(200)),
                            createdAt: now, style: chosen)
            note.touched = now
            shelf.notes.append(note)
            return ("saved", dressed([note])[0])
        }
    }

    func update(id: Any?, text: Any?) throws {
        let at = try index(id)
        let sent = ((text as? String) ?? "").replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if sent.utf16.count > max(Library.limit, shelf.notes[at].text.utf16.count) { throw Refused(400, "The note is too long.") }
        if sent.isEmpty { throw Refused(400, "The note is empty.") }
        try change {
            shelf.notes[at].text = sent
            renew(at, milliseconds())
        }
    }

    func touch(id: Any?) throws {
        let at = try index(id)
        try change { renew(at, milliseconds()) }
    }

    private func renew(_ at: Int, _ now: Double) {
        shelf.notes[at].touched = now
        shelf.notes[at].spared = nil
    }

    func setFading(_ on: Bool) throws {
        if on == fading { return }
        if on {
            let now = milliseconds()
            try change { for at in shelf.notes.indices { renew(at, now) } }
        }
        fading = on
        onChange()
    }

    func choosePaper(id: Any?, style: Any?) throws {
        guard let paper = style as? String, papers.order.contains(paper) else { throw Refused(400, "That paper does not exist.") }
        let at = try index(id)
        try change {
            if let group = shelf.notes[at].group?.id {
                for one in shelf.notes.indices where shelf.notes[one].group?.id == group { shelf.notes[one].group?.style = paper }
            }
            shelf.notes[at].paper = paper
            shelf.notes[at].style = paper
        }
    }

    private func free(_ name: String, in folder: URL) -> URL {
        var spot = folder.appendingPathComponent("\(name).txt")
        var number = 2
        while FileManager.default.fileExists(atPath: spot.path) {
            spot = folder.appendingPathComponent("\(name) \(number).txt")
            number += 1
        }
        return spot
    }

    private func discard(_ going: [Note]) throws {
        var name = "Margin - \(going.count) notes"
        if going.count == 1 {
            var first = String(going[0].text.split(whereSeparator: \.isWhitespace).joined(separator: " ").replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-").prefix(40))
            while first.utf8.count > 120 { first.removeLast() }
            name = "Margin note - \(first)"
        }
        let staging = file.deletingLastPathComponent().appendingPathComponent("Trashed")
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        let spot = free(name, in: staging)
        try going.map { "\($0.text)\n\n\($0.url)\n" }.joined(separator: "\n----\n\n").write(to: spot, atomically: true, encoding: .utf8)
        do {
            if let bin {
                try FileManager.default.createDirectory(at: bin, withIntermediateDirectories: true)
                try FileManager.default.moveItem(at: spot, to: free(name, in: bin))
            } else {
                try FileManager.default.trashItem(at: spot, resultingItemURL: nil)
            }
        } catch {
            try? FileManager.default.removeItem(at: spot)
            throw error
        }
    }

    private func trash(_ ids: [String]) throws -> Int {
        let leaving = Set(ids)
        let going = shelf.notes.filter { leaving.contains($0.id) }
        if going.isEmpty { return 0 }
        do {
            try discard(going)
        } catch {
            throw Refused(500, "Your notes could not be moved to the Trash, so nothing was deleted.")
        }
        try change {
            shelf.notes.removeAll { leaving.contains($0.id) }
            dissolve()
        }
        onTrash(going.map(\.id))
        return going.count
    }

    func delete(id: Any?) throws {
        let at = try index(id)
        _ = try trash([shelf.notes[at].id])
    }

    @discardableResult
    func delete(ids: Any?) throws -> Int {
        guard let ids = ids as? [String] else { throw Refused(400, "Nothing was chosen.") }
        return try trash(ids)
    }

    private func forgetDeleted() -> Bool {
        let now = Date().timeIntervalSince1970 * 1_000
        let before = shelf.deleted.count
        shelf.deleted.removeAll { now - ($0.deletedAt ?? 0) >= Library.keptAfterDelete }
        return before != shelf.deleted.count
    }

    func purge() {
        let before = shelf
        if forgetDeleted() {
            do {
                try write(shelf)
                onChange()
            } catch {
                shelf = before
            }
        }
        if !spareMissed() { return }
        trashFaded()
    }

    private func spareMissed() -> Bool {
        let now = milliseconds()
        let away: Double = min(3_600_000, lifetime / 2)
        let returning = now - checked > away
        checked = now
        let missed = shelf.notes.indices.filter { age(of: shelf.notes[$0], at: now) >= 1 && shelf.notes[$0].spared != true }
        if !returning || missed.isEmpty { return true }
        let day: Double = lifetime / 7
        do {
            try change {
                for at in missed {
                    shelf.notes[at].touched = now - lifetime + day
                    shelf.notes[at].spared = true
                }
            }
            return true
        } catch {
            checked = 0
            return false
        }
    }

    private func trashFaded() {
        let now = milliseconds()
        let inUse = held()
        let over = shelf.notes.filter { age(of: $0, at: now) >= 1 && !inUse.contains($0.id) }.map(\.id)
        if over.isEmpty || (try? write(shelf)) == nil { return }
        _ = try? trash(over)
    }

    func place(ids: Any?, x: Any?, y: Any?, onto: Any?) throws {
        func finite(_ value: Any?) -> Double? {
            guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue.isFinite else { return nil }
            return number.doubleValue
        }
        guard let ids = ids as? [String], let x = finite(x), let y = finite(y) else { throw Refused(400, "A place is missing.") }
        var seen = Set<String>()
        let moved = try ids.filter { seen.insert($0).inserted }.map { shelf.notes[try index($0)] }.sorted { $0.z < $1.z }
        let moving = Set(moved.map(\.id))
        let target: Note? = try (onto as? String).flatMap { moving.contains($0) ? nil : shelf.notes[try index($0)] }
        let earlier = shelf.notes
        try change {
            if let target {
                let under = members(of: target).filter { !moving.contains($0.id) }
                let group = target.group ?? Group(id: UUID().uuidString.lowercased(), style: target.style, site: siteOf(target.url))
                var top = under.map(\.z).max()!
                for note in moved {
                    top += 1
                    shelf.notes[try index(note.id)].z = top
                }
                for note in under + moved {
                    let at = try index(note.id)
                    shelf.notes[at].group = group
                    shelf.notes[at].scale = target.scale
                    shelf.notes[at].wide = target.wide
                    shelf.notes[at].tall = target.tall
                    shelf.notes[at].x = x
                    shelf.notes[at].y = y
                }
            } else {
                let leaving = moved.filter { note in members(of: note).contains { !moving.contains($0.id) } }
                for note in leaving { shelf.notes[try index(note.id)].group = nil }
                for note in moved {
                    let at = try index(note.id)
                    shelf.notes[at].x = x
                    shelf.notes[at].y = y
                }
            }
            dissolve()
        }
        if target != nil { remember(since: earlier) }
    }

    private func remember(since earlier: [Note]) {
        let changed: [Regrouped] = shelf.notes.compactMap { note in
            guard let was = earlier.first(where: { $0.id == note.id }), Spot(was) != Spot(note) else { return nil }
            return Regrouped(was: was, now: Spot(note))
        }
        if !changed.isEmpty { grouping = changed }
    }

    private func stillThere(_ step: Regrouped) -> Bool {
        shelf.notes.contains { $0.id == step.was.id && Spot($0) == step.now }
    }

    func ungroup() -> Bool {
        let last = grouping
        if last.isEmpty || !last.allSatisfy(stillThere) { return false }
        do {
            try change {
                for step in last {
                    let at = try index(step.was.id)
                    Spot(step.was).put(on: &shelf.notes[at])
                    shelf.notes[at].z = step.was.z
                }
                dissolve()
            }
        } catch {
            return false
        }
        grouping = []
        return true
    }

    func resize(ids: [String], shape: Shape, x: Double, y: Double) throws {
        let chosen = Set(ids)
        guard x.isFinite, y.isFinite else { return }
        try change {
            for at in shelf.notes.indices where chosen.contains(shelf.notes[at].id) {
                shelf.notes[at].scale = shape.scale
                shelf.notes[at].wide = shape.wide == 1 ? nil : shape.wide
                shelf.notes[at].tall = shape.tall == 1 ? nil : shape.tall
                shelf.notes[at].x = x
                shelf.notes[at].y = y
            }
        }
    }

    func flip(id: Any?) throws {
        let at = try index(id)
        try change { shelf.notes[at].z = members(of: shelf.notes[at]).map(\.z).min()! - 1 }
    }

    func customize(site name: Any?, style: Any?, accent: Any?) throws {
        guard let name = name as? String, shelf.sites[name] != nil else { throw Refused(404, "That website has no notes yet.") }
        if let style, !(style is NSNull), !papers.order.contains(style as? String ?? "") { throw Refused(400, "That paper does not exist.") }
        if let accent, !(accent is NSNull), !isColour(accent) { throw Refused(400, "That is not a colour.") }
        try change {
            if let paper = style as? String {
                shelf.sites[name]?.style = paper
                for at in shelf.notes.indices where siteOf(shelf.notes[at].url) == name {
                    shelf.notes[at].style = paper
                    shelf.notes[at].paper = nil
                }
                for at in shelf.deleted.indices where siteOf(shelf.deleted[at].url) == name {
                    shelf.deleted[at].style = paper
                    shelf.deleted[at].paper = nil
                }
                for at in shelf.notes.indices where shelf.notes[at].group?.site == name { shelf.notes[at].group?.style = paper }
                for at in shelf.deleted.indices where shelf.deleted[at].group?.site == name { shelf.deleted[at].group?.style = paper }
            }
            if accent is NSNull { shelf.sites[name]?.accent = nil }
            if let colour = accent as? String { shelf.sites[name]?.accent = colour }
        }
    }

    func preview(url: String) -> (style: String, look: Look?) {
        let name = siteOf(url)
        return (shelf.sites[name]?.style ?? pick(for: name, avoiding: shelf.sites), look(of: name))
    }
}
