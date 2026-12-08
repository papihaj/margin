const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { Library, Refused, readPapers, LIMIT, WEEK } = require("./library");

const LARGEST_BODY = 2_000_000;

const PAGES = new Map([
  ["/notes", ["web/all.html", "text/html"]],
  ["/all.js", ["web/all.js", "text/javascript"]],
  ["/all.css", ["web/all.css", "text/css"]],
  ["/row.js", ["web/row.js", "text/javascript"]],
  ["/row.css", ["web/row.css", "text/css"]],
  ["/note", ["web/note.html", "text/html"]],
  ["/note.js", ["web/note.js", "text/javascript"]],
  ["/toss.js", ["web/toss.js", "text/javascript"]],
  ["/note.css", ["web/note.css", "text/css"]],
  ["/types.js", ["extension/types.js", "text/javascript"]],
  ["/paper.js", ["extension/paper.js", "text/javascript"]],
  ["/demo", ["web/demo.html", "text/html"]],
]);

function filesIn(folder, inside = "") {
  return fs.readdirSync(path.join(folder, inside), { withFileTypes: true }).flatMap((entry) => {
    const name = inside ? `${inside}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesIn(folder, name) : [name];
  });
}

function folderVersion(folder) {
  try {
    const mark = crypto.createHash("sha1");
    for (const name of filesIn(folder).sort()) {
      if (name.endsWith(".DS_Store")) continue;
      mark.update(`${name}\n`);
      mark.update(fs.readFileSync(path.join(folder, name)));
    }
    return mark.digest("hex").slice(0, 12);
  } catch {
    return null;
  }
}

function makeRoutes({ environment, resources, dataFolder, extensionFolder, fading, trash }) {
  const testWeek = Number(environment.MARGIN_TEST_WEEK);
  const library = new Library({
    directory: dataFolder,
    papers: readPapers(path.join(resources, "extension/types.js")),
    bin: environment.MARGIN_TRASH || (environment.MARGIN_DATA ? path.join(dataFolder, "Trash") : null),
    trash,
    lifetime: environment.MARGIN_TEST_DIR && testWeek > 0 ? testWeek : WEEK,
    fading,
  });
  return new Routes(library, resources, extensionFolder);
}

function checkRegularly(library, check) {
  return setInterval(check, Math.min(60_000, Math.max(100, library.lifetime / 20_000 * 1_000)));
}

class Routes {
  constructor(library, resources, extensionFolder) {
    this.library = library;
    this.resources = resources;
    this.extensionFolder = extensionFolder;
    this.browserSeen = null;
    this.onBrowser = () => {};
    this.noteLook = () => ({ size: 1, compact: false, dark: false });
  }

  async answer(request, port) {
    try {
      return await this.handle(request, port);
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.message }, error.status);
      return json({ error: "something broke" }, 500);
    }
  }

  async handle({ method, path: wanted, query, headers, body: sent }, port) {
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!hosts.includes(headers.host)) throw new Refused(403, "unexpected host");
    const isApi = wanted.startsWith("/api/");
    if (isApi) {
      const { origin } = headers;
      const allowed = origin === undefined || origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://") || hosts.some((host) => origin === `http://${host}`);
      if (!allowed || headers["x-learn"] !== "1") throw new Refused(403, "not allowed");
      if (headers["x-learn-from"] === "extension") {
        this.browserSeen = Date.now();
        this.onBrowser();
      }
    }
    if (wanted === "/favicon.ico") return { status: 204, type: "image/x-icon", body: "" };
    if (!isApi) {
      const page = method === "GET" && PAGES.get(wanted);
      if (!page) throw new Refused(404, "not found");
      try {
        return { status: 200, type: page[1], body: fs.readFileSync(path.join(this.resources, page[0])) };
      } catch {
        throw new Refused(404, "not found");
      }
    }
    let body = {};
    if (method === "POST") {
      try {
        body = sent.length ? JSON.parse(sent.toString("utf8")) : {};
      } catch {
        body = null;
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Refused(400, "body must be a JSON object");
    }
    const { library } = this;
    switch (`${method} ${wanted}`) {
      case "GET /api/notes":
        await library.purge();
        return json({ notes: library.notes, sites: library.sites, limit: LIMIT });
      case "POST /api/notes/add":
        return json(library.add(body));
      case "POST /api/notes/update":
        library.update(body.id, body.text);
        break;
      case "POST /api/notes/touch":
        library.touch(body.id);
        break;
      case "POST /api/notes/delete":
        await library.delete(body.id);
        break;
      case "POST /api/notes/delete-many":
        return json({ count: await library.deleteMany(body.ids) });
      case "POST /api/notes/place":
        library.place(body);
        break;
      case "POST /api/notes/flip":
        library.flip(body.id);
        break;
      case "POST /api/notes/paper":
        library.choosePaper(body);
        break;
      case "POST /api/sites/customize":
        library.customize(body);
        break;
      case "GET /api/style": {
        const found = library.preview(query.get("url") ?? "");
        return json({ style: found.style, look: found.look ?? null, ...this.noteLook() });
      }
      case "GET /api/extension-version":
        return json({ version: folderVersion(this.extensionFolder) ?? folderVersion(path.join(this.resources, "extension")) });
      default:
        throw new Refused(404, "not found");
    }
    return json({});
  }
}

const json = (value, status = 200) => ({ status, type: "application/json", body: JSON.stringify(value) });

function startServer(routes, wanted) {
  return new Promise((resolve, reject) => {
    const server = http.createServer({ maxHeaderSize: 16_384, requireHostHeader: false });
    const send = (response, { status, type, body }) => {
      response.writeHead(status, {
        "content-type": `${type}; charset=utf-8`,
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        connection: "close",
      });
      response.end(body);
    };
    server.on("request", (request, response) => {
      const length = Number(request.headers["content-length"] ?? 0);
      if (request.headers["transfer-encoding"] !== undefined) return send(response, json({ error: "bad request" }, 400));
      if (length > LARGEST_BODY) {
        request.resume();
        return send(response, json({ error: "too large" }, 413));
      }
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("error", () => response.destroy());
      request.on("end", async () => {
        let address;
        try {
          address = new URL(`http://local${request.url}`);
        } catch {
          return send(response, json({ error: "bad request" }, 400));
        }
        const asked = { method: request.method, path: address.pathname, query: address.searchParams, headers: request.headers, body: Buffer.concat(chunks) };
        send(response, await routes.answer(asked, server.address().port));
      });
    });
    server.requestTimeout = 15_000;
    server.headersTimeout = 15_000;
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: wanted, exclusive: true }, () => resolve(server));
  });
}

module.exports = { makeRoutes, startServer, checkRegularly };
