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
    var group: Group?
    var look: Look?
    var deletedAt: Double?
    var mates: [String]?
    var site: String?

    init(id: String, text: String, url: String, title: String, createdAt: Double, style: String) {
        self.id = id
        self.text = text
        self.url = url
        self.title = title
        self.createdAt = createdAt
        self.style = style
        z = 0
    }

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
        scale = (try? values.decode(Double.self, forKey: .scale)).map(Library.sized)
        group = try? values.decode(Group.self, forKey: .group)
        deletedAt = try? values.decode(Double.self, forKey: .deletedAt)
        mates = try? values.decode([String].self, forKey: .mates)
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
        everyday = mixed(families.filter { $0.first as? String != "Holiday" })
        if everyday.isEmpty { throw Refused(500, "The note designs could not be read.") }
    }
}

func siteOf(_ address: String) -> String {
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

func isColour(_ value: Any?) -> Bool {
    guard let text = value as? String else { return false }
    return text.count == 7 && text.hasPrefix("#") && text.dropFirst().allSatisfy { $0.isASCII && $0.isHexDigit }
}

final class Library {
    static let limit = 2_000
    static let longestAddress = 8_000
    static let keptAfterDelete: Double = 24 * 60 * 60 * 1_000
    static let scales = 0.7...2.0
    static func sized(_ scale: Double) -> Double { min(max(scale, scales.lowerBound), scales.upperBound) }
    private static let renamed = ["yellow": "fold", "pink": "washi", "pass": "boarding", "mint": "pin"]

    let file: URL
    let papers: Papers
    var onChange: () -> Void = {}
    private var shelf: Shelf
    private var unwritten = false

    init(directory: URL, papers: Papers) throws {
        self.papers = papers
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
        _ = expire()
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
        let now = (Date().timeIntervalSince1970 * 1_000).rounded()
        for index in shelf.deleted.indices where shelf.deleted[index].deletedAt == nil { shelf.deleted[index].deletedAt = now }
        for (name, site) in shelf.sites { shelf.sites[name]?.style = current(site.style) }
        for name in shelf.sites.keys.sorted() where shelf.sites[name]!.style.isEmpty { shelf.sites[name]!.style = pick(avoiding: shelf.sites) }
        for index in shelf.notes.indices { shelf.notes[index].style = style(for: shelf.notes[index].url) }
        for index in shelf.deleted.indices { shelf.deleted[index].style = style(for: shelf.deleted[index].url) }
        for index in shelf.notes.indices {
            guard var group = shelf.notes[index].group else { continue }
            if group.site.isEmpty { group.site = siteOf(shelf.notes.first { $0.group?.id == group.id }!.url) }
            group.style = current(group.style).isEmpty ? style(for: shelf.notes[index].url) : current(group.style)
            shelf.notes[index].group = group
        }
    }

    private func pick(avoiding sites: [String: Site]) -> String {
        let used = sites.values.map(\.style)
        return papers.everyday.min { a, b in used.filter { $0 == a }.count < used.filter { $0 == b }.count } ?? "fold"
    }

    private func style(for url: String) -> String {
        let name = siteOf(url)
        if let site = shelf.sites[name] { return site.style }
        let chosen = pick(avoiding: shelf.sites)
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

    private func dressed(_ notes: [Note]) -> [Note] {
        notes.map { note in
            var next = note
            next.site = siteOf(note.url)
            next.look = look(of: next.site!)
            if let group = note.group { next.group?.look = look(of: group.site) }
            return next
        }
    }

    var notes: [Note] { dressed(shelf.notes) }
    var deleted: [Note] { dressed(shelf.deleted) }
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
        guard address.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil else { throw Refused(400, "Only web pages can be saved.") }
        let saying = try words(text)
        return try change {
            let name = siteOf(address)
            let chosen = style(for: address)
            if shelf.sites[name]?.look == nil, let colours = look as? [String: Any], isColour(colours["paper"]), isColour(colours["accent"]) {
                shelf.sites[name]?.look = Look(paper: colours["paper"] as! String, accent: colours["accent"] as! String)
            }
            let page = pageKey(address)
            let words = sameWords(saying)
            if let same = shelf.notes.first(where: { pageKey($0.url) == page && sameWords($0.text) == words }) {
                let pile = members(of: same)
                let top = pile.map(\.z).max()! + 1
                for at in shelf.notes.indices where pile.contains(where: { $0.id == shelf.notes[at].id }) {
                    shelf.notes[at].x = nil
                    shelf.notes[at].y = nil
                    if shelf.notes[at].id == same.id { shelf.notes[at].z = top }
                }
                return ("duplicate", dressed([shelf.notes.first { $0.id == same.id }!])[0])
            }
            let note = Note(id: UUID().uuidString.lowercased(), text: saying, url: address, title: String(((title as? String) ?? "").prefix(200)),
                            createdAt: (Date().timeIntervalSince1970 * 1_000).rounded(), style: chosen)
            shelf.notes.append(note)
            return ("saved", dressed([note])[0])
        }
    }

    func update(id: Any?, text: Any?) throws {
        let at = try index(id)
        let sent = ((text as? String) ?? "").replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if sent.utf16.count > max(Library.limit, shelf.notes[at].text.utf16.count) { throw Refused(400, "The note is too long.") }
        if sent.isEmpty { throw Refused(400, "The note is empty.") }
        try change { shelf.notes[at].text = sent }
    }

    private func untie() {
        var highest: [String: Int] = [:]
        let upwards = shelf.notes.indices.sorted { (shelf.notes[$0].z, shelf.notes[$0].createdAt) < (shelf.notes[$1].z, shelf.notes[$1].createdAt) }
        for at in upwards {
            guard let id = shelf.notes[at].group?.id else { continue }
            if let below = highest[id], shelf.notes[at].z <= below { shelf.notes[at].z = below + 1 }
            highest[id] = shelf.notes[at].z
        }
    }

    private func sample(_ ids: [String]) -> [String] {
        ids.count > 20 ? Array(ids.prefix(10) + ids.suffix(10)) : ids
    }

    private func trash(_ ids: [String]) -> Int {
        let leaving = Set(ids)
        let going = shelf.notes.filter { leaving.contains($0.id) }
        let now = (Date().timeIntervalSince1970 * 1_000).rounded()
        for note in going {
            var gone = note
            let others = members(of: note).map(\.id).filter { $0 != note.id }
            gone.mates = sample(others.filter { !leaving.contains($0) }) + sample(others.filter { leaving.contains($0) })
            gone.deletedAt = now
            shelf.deleted.append(gone)
        }
        shelf.notes.removeAll { ids.contains($0.id) }
        dissolve()
        return going.count
    }

    func delete(id: Any?) throws {
        let at = try index(id)
        try change { _ = trash([shelf.notes[at].id]) }
    }

    @discardableResult
    func delete(ids: Any?) throws -> Int {
        guard let ids = ids as? [String] else { throw Refused(400, "Nothing was chosen.") }
        return try change { trash(ids) }
    }

    @discardableResult
    func restore(ids: Any?) throws -> Int {
        guard let ids = ids as? [String] else { throw Refused(400, "Nothing was chosen.") }
        return try change {
            let chosen = Set(ids)
            let back = shelf.deleted.filter { chosen.contains($0.id) }
            shelf.deleted.removeAll { chosen.contains($0.id) }
            for entry in back {
                var note = entry
                note.deletedAt = nil
                note.mates = nil
                if let group = note.group {
                    let still = shelf.notes.filter { $0.group?.id == group.id }
                    if let first = still.first {
                        note.group = first.group
                        note.scale = first.scale
                        note.x = first.x
                        note.y = first.y
                        if still.contains(where: { $0.z == note.z }) { note.z = still.map(\.z).max()! + 1 }
                        let beneath = Set(entry.mates ?? [])
                        for at in shelf.notes.indices where shelf.notes[at].group == nil && beneath.contains(shelf.notes[at].id)
                            && shelf.notes[at].x == first.x && shelf.notes[at].y == first.y {
                            shelf.notes[at].group = first.group
                        }
                    } else if let mate = shelf.notes.firstIndex(where: { (entry.mates ?? []).contains($0.id) && $0.group == nil }) {
                        shelf.notes[mate].group = group
                        note.x = shelf.notes[mate].x
                        note.y = shelf.notes[mate].y
                    }
                }
                shelf.notes.append(note)
            }
            shelf.notes.sort { $0.createdAt < $1.createdAt }
            dissolve()
            untie()
            return back.count
        }
    }

    private func expire() -> Bool {
        let now = Date().timeIntervalSince1970 * 1_000
        let before = shelf.deleted.count
        shelf.deleted.removeAll { now - ($0.deletedAt ?? 0) >= Library.keptAfterDelete }
        return before != shelf.deleted.count
    }

    func purge() {
        let before = shelf
        if !expire() { return }
        do {
            try write(shelf)
            onChange()
        } catch {
            shelf = before
        }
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
    }

    func resize(ids: [String], scale: Double, x: Double, y: Double) throws {
        let chosen = Set(ids)
        guard scale.isFinite, x.isFinite, y.isFinite else { return }
        try change {
            for at in shelf.notes.indices where chosen.contains(shelf.notes[at].id) {
                shelf.notes[at].scale = Library.sized(scale)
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
                for at in shelf.notes.indices where siteOf(shelf.notes[at].url) == name { shelf.notes[at].style = paper }
                for at in shelf.deleted.indices where siteOf(shelf.deleted[at].url) == name { shelf.deleted[at].style = paper }
                for at in shelf.notes.indices where shelf.notes[at].group?.site == name { shelf.notes[at].group?.style = paper }
                for at in shelf.deleted.indices where shelf.deleted[at].group?.site == name { shelf.deleted[at].group?.style = paper }
            }
            if accent is NSNull { shelf.sites[name]?.accent = nil }
            if let colour = accent as? String { shelf.sites[name]?.accent = colour }
        }
    }

    func preview(url: String) -> (style: String, look: Look?) {
        let name = siteOf(url)
        return (shelf.sites[name]?.style ?? pick(avoiding: shelf.sites), look(of: name))
    }
}
