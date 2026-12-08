import CryptoKit
import Foundation
import Network

struct Request {
    let method: String
    let path: String
    let query: [String: String]
    let headers: [String: String]
    let body: Data
}

struct Response {
    var status = 200
    var type = "application/json"
    var body = Data()

    static func json(_ value: Any, status: Int = 200) -> Response {
        Response(status: status, body: (try? JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes])) ?? Data("{}".utf8))
    }
}

func encoded<Value: Encodable>(_ value: Value) -> Any {
    guard let data = try? JSONEncoder().encode(value), let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { return NSNull() }
    return object
}

func folderVersion(_ folder: URL) -> String? {
    guard let names = try? FileManager.default.subpathsOfDirectory(atPath: folder.path) else { return nil }
    var mark = Insecure.SHA1()
    for name in names.sorted() where !name.hasSuffix(".DS_Store") {
        let file = folder.appendingPathComponent(name)
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isFolder), !isFolder.boolValue, let data = try? Data(contentsOf: file) else { continue }
        mark.update(data: Data("\(name)\n".utf8))
        mark.update(data: data)
    }
    return mark.finalize().map { String(format: "%02x", $0) }.joined().prefix(12).description
}

final class Routes {
    private static let pages: [String: (String, String)] = [
        "/notes": ("web/all.html", "text/html"),
        "/all.js": ("web/all.js", "text/javascript"),
        "/all.css": ("web/all.css", "text/css"),
        "/row.js": ("web/row.js", "text/javascript"),
        "/row.css": ("web/row.css", "text/css"),
        "/note": ("web/note.html", "text/html"),
        "/note.js": ("web/note.js", "text/javascript"),
        "/toss.js": ("web/toss.js", "text/javascript"),
        "/note.css": ("web/note.css", "text/css"),
        "/types.js": ("extension/types.js", "text/javascript"),
        "/paper.js": ("extension/paper.js", "text/javascript"),
        "/demo": ("web/demo.html", "text/html"),
    ]

    let library: Library
    let resources: URL
    let extensionFolder: URL
    private(set) var browserSeen: Date?
    var onBrowser: () -> Void = {}
    var noteLook: () -> (size: Double, compact: Bool, dark: Bool) = { (1, false, false) }

    init(library: Library, resources: URL, extensionFolder: URL) {
        self.library = library
        self.resources = resources
        self.extensionFolder = extensionFolder
    }

    func answer(_ request: Request, port: UInt16) -> Response {
        do {
            return try handle(request, port: port)
        } catch let refused as Refused {
            return .json(["error": refused.message], status: refused.status)
        } catch {
            return .json(["error": "something broke"], status: 500)
        }
    }

    private func handle(_ request: Request, port: UInt16) throws -> Response {
        let hosts = ["127.0.0.1:\(port)", "localhost:\(port)"]
        guard hosts.contains(request.headers["host"] ?? "") else { throw Refused(403, "unexpected host") }
        let isApi = request.path.hasPrefix("/api/")
        if isApi {
            let origin = request.headers["origin"]
            let allowed = origin == nil || origin!.hasPrefix("chrome-extension://") || origin!.hasPrefix("moz-extension://") || hosts.contains { origin == "http://\($0)" }
            guard allowed, request.headers["x-learn"] == "1" else { throw Refused(403, "not allowed") }
            if request.headers["x-learn-from"] == "extension" {
                browserSeen = Date()
                onBrowser()
            }
        }
        if request.path == "/favicon.ico" { return Response(status: 204, type: "image/x-icon") }
        if !isApi {
            guard request.method == "GET", let (file, type) = Routes.pages[request.path],
                  let data = try? Data(contentsOf: resources.appendingPathComponent(file)) else { throw Refused(404, "not found") }
            return Response(type: type, body: data)
        }
        var body: [String: Any] = [:]
        if request.method == "POST" {
            let data = request.body.isEmpty ? Data("{}".utf8) : request.body
            guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { throw Refused(400, "body must be a JSON object") }
            body = object
        }
        switch "\(request.method) \(request.path)" {
        case "GET /api/notes":
            library.purge()
            return .json(["notes": encoded(library.notes), "sites": encoded(library.sites), "limit": Library.limit])
        case "POST /api/notes/add":
            let result = try library.add(url: body["url"], title: body["title"], text: body["text"], look: body["look"])
            return .json(["status": result.status, "note": encoded(result.note)])
        case "POST /api/notes/update":
            try library.update(id: body["id"], text: body["text"])
        case "POST /api/notes/touch":
            try library.touch(id: body["id"])
        case "POST /api/notes/delete":
            try library.delete(id: body["id"])
        case "POST /api/notes/delete-many":
            return .json(["count": try library.delete(ids: body["ids"])])
        case "POST /api/notes/place":
            try library.place(ids: body["ids"], x: body["x"], y: body["y"], onto: body["onto"])
        case "POST /api/notes/flip":
            try library.flip(id: body["id"])
        case "POST /api/notes/paper":
            try library.choosePaper(id: body["id"], style: body["style"])
        case "POST /api/sites/customize":
            try library.customize(site: body["site"], style: body["style"], accent: body["accent"])
        case "GET /api/style":
            let found = library.preview(url: request.query["url"] ?? "")
            let shape = noteLook()
            return .json(["style": found.style, "look": found.look.map { encoded($0) } ?? NSNull(), "size": shape.size, "compact": shape.compact, "dark": shape.dark])
        case "GET /api/extension-version":
            let version = folderVersion(extensionFolder) ?? folderVersion(resources.appendingPathComponent("extension"))
            return .json(["version": version.map { $0 as Any } ?? NSNull()])
        default:
            throw Refused(404, "not found")
        }
        return .json([String: Any]())
    }
}

final class Server {
    private static let largestHead = 16_384
    private static let largestBody = 2_000_000
    private static let drain = 4_000_000

    private let routes: Routes
    private var listener: NWListener?
    private(set) var port: UInt16 = 0

    init(routes: Routes) { self.routes = routes }

    func start(port wanted: UInt16, ready: @escaping (Bool) -> Void) {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: wanted)!)
        parameters.allowLocalEndpointReuse = true
        guard let listener = try? NWListener(using: parameters) else { return ready(false) }
        self.listener = listener
        var answered = false
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                self?.port = listener.port?.rawValue ?? wanted
                if !answered { answered = true; ready(true) }
            case .failed, .waiting:
                listener.cancel()
                if !answered { answered = true; ready(false) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { connection.cancel() }
            self?.read(connection, held: Data())
        }
        listener.start(queue: .main)
    }

    private func read(_ connection: NWConnection, held: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, done, error in
            guard let self else { return }
            var all = held
            if let data { all.append(data) }
            guard let split = all.range(of: Data("\r\n\r\n".utf8)) else {
                if done || error != nil || all.count > Server.largestHead { return connection.cancel() }
                return self.read(connection, held: all)
            }
            var lines = String(decoding: all[..<split.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
            let first = lines.removeFirst().split(separator: " ").map(String.init)
            var headers: [String: String] = [:]
            for line in lines {
                guard let colon = line.firstIndex(of: ":") else { continue }
                headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
            let length = Int(headers["content-length"] ?? "0") ?? -1
            guard first.count == 3, length >= 0, headers["transfer-encoding"] == nil, length <= Server.drain else {
                return self.send(.json(["error": "bad request"], status: length > Server.drain ? 413 : 400), on: connection)
            }
            let body = all[split.upperBound...]
            if body.count < length {
                if done || error != nil { return connection.cancel() }
                return self.read(connection, held: all)
            }
            if length > Server.largestBody { return self.send(.json(["error": "too large"], status: 413), on: connection) }
            let parts = URLComponents(string: "http://local\(first[1])")
            var query: [String: String] = [:]
            for item in parts?.queryItems ?? [] { query[item.name] = item.value ?? "" }
            let request = Request(method: first[0], path: parts?.path ?? "/", query: query, headers: headers, body: Data(body.prefix(length)))
            self.send(self.routes.answer(request, port: self.port), on: connection)
        }
    }

    private func send(_ response: Response, on connection: NWConnection) {
        let reasons = [200: "OK", 204: "No Content", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 413: "Payload Too Large", 500: "Internal Server Error"]
        var head = "HTTP/1.1 \(response.status) \(reasons[response.status] ?? "Error")\r\n"
        head += "content-type: \(response.type); charset=utf-8\r\ncontent-length: \(response.body.count)\r\n"
        head += "cache-control: no-store\r\nx-content-type-options: nosniff\r\nx-frame-options: DENY\r\nconnection: close\r\n\r\n"
        connection.send(content: Data(head.utf8) + response.body, completion: .contentProcessed { _ in connection.cancel() })
    }
}
