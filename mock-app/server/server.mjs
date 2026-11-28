import { createServer } from "node:http";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { LIMIT, tidy, findSame, styleFor, membersOf, dissolve, siteOf, remember, dressed, cleanLook, trash, restore, purge } from "./core.mjs";
import { openStore } from "./store.mjs";

const PAGES = {
  "/notes": ["ui/all.html", "text/html"],
  "/all.js": ["ui/all.js", "text/javascript"],
  "/all.css": ["ui/all.css", "text/css"],
  "/row.js": ["ui/row.js", "text/javascript"],
  "/row.css": ["ui/row.css", "text/css"],
  "/note": ["ui/note.html", "text/html"],
  "/note.js": ["ui/note.js", "text/javascript"],
  "/note.css": ["ui/note.css", "text/css"],
  "/types.js": ["extension/types.js", "text/javascript"],
  "/paper.js": ["extension/paper.js", "text/javascript"],
  "/demo": ["ui/demo.html", "text/html"],
};
const MAX_BODY = 100_000;
const here = (path) => fileURLToPath(new URL(path, import.meta.url));

function versionOf(folder) {
  const mark = createHash("sha1");
  try {
    for (const name of readdirSync(folder, { recursive: true }).sort()) {
      const info = statSync(join(folder, name));
      if (info.isFile()) mark.update(`${name}\n`).update(readFileSync(join(folder, name)));
    }
  } catch {
    return null;
  }
  return mark.digest("hex").slice(0, 12);
}

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function startServer({
  port, dataDir,
  extensionDirs = { chrome: here("../extension"), moz: here("../build/firefox") },
}) {
  const store = openStore(dataDir);
  const data = store.load();

  const expire = () => { if (purge(data, Date.now())) store.save(data); };
  expire();
  const expiring = setInterval(expire, 60_000);

  const found = (id) => {
    const note = data.notes.find((candidate) => candidate.id === id);
    if (!note) throw new Refused(404, "That note is gone.");
    return note;
  };
  const words = (value) => {
    const text = typeof value === "string" ? tidy(value) : "";
    if (!text) throw new Refused(400, "The note is empty.");
    return text;
  };

  const ROUTES = {
    "GET /api/notes": () => {
      expire();
      return { notes: dressed(data), deleted: dressed(data, data.deleted), limit: LIMIT };
    },

    "POST /api/notes/add": (body) => {
      const url = String(body.url ?? "").slice(0, 2_000);
      if (!/^https?:\/\//i.test(url)) throw new Refused(400, "Only web pages can be saved.");
      const text = words(body.text);
      remember(data, url, body.look);
      const same = findSame(data.notes, url, text);
      if (same) {
        const pile = membersOf(data.notes, same);
        same.z = Math.max(...pile.map((note) => note.z)) + 1;
        for (const note of pile) note.x = note.y = null;
        store.save(data);
        return { status: "duplicate", note: same };
      }
      const note = { id: randomUUID(), text, url, title: String(body.title ?? "").slice(0, 200), createdAt: Date.now(), style: styleFor(data, url), x: null, y: null, z: 0, group: null };
      data.notes.push(note);
      store.save(data);
      return { status: "saved", note };
    },

    "POST /api/notes/update": (body) => {
      const note = found(body.id);
      note.text = words(body.text);
      store.save(data);
      return {};
    },

    "POST /api/notes/delete": (body) => {
      trash(data, [found(body.id)], Date.now());
      store.save(data);
      return {};
    },

    "POST /api/notes/delete-many": (body) => {
      if (!Array.isArray(body.ids)) throw new Refused(400, "Nothing was chosen.");
      const going = data.notes.filter((note) => body.ids.includes(note.id));
      trash(data, going, Date.now());
      store.save(data);
      return { count: going.length };
    },

    "POST /api/notes/restore": (body) => {
      if (!Array.isArray(body.ids)) throw new Refused(400, "Nothing was chosen.");
      const count = restore(data, body.ids);
      store.save(data);
      return { count };
    },

    "POST /api/notes/place": (body) => {
      const { x, y } = body;
      if (!Array.isArray(body.ids) || !Number.isFinite(x) || !Number.isFinite(y)) throw new Refused(400, "A place is missing.");
      const moved = body.ids.map(found).sort((a, b) => a.z - b.z);
      const onto = body.onto && !body.ids.includes(body.onto) ? found(body.onto) : null;
      if (onto) {
        const under = membersOf(data.notes, onto).filter((note) => !moved.includes(note));
        const group = onto.group ?? { id: randomUUID(), style: onto.style, site: siteOf(onto.url) };
        const top = Math.max(...under.map((note) => note.z));
        moved.forEach((note, i) => { note.z = top + 1 + i; });
        for (const note of [...under, ...moved]) Object.assign(note, { group, x, y });
      } else {
        const leaving = moved.filter((note) => membersOf(data.notes, note).some((other) => !moved.includes(other)));
        for (const note of leaving) note.group = null;
        for (const note of moved) Object.assign(note, { x, y });
      }
      dissolve(data.notes);
      store.save(data);
      return {};
    },

    "POST /api/notes/flip": (body) => {
      const note = found(body.id);
      note.z = Math.min(...membersOf(data.notes, note).map((other) => other.z)) - 1;
      store.save(data);
      return {};
    },

    "GET /api/style": (_, query) => {
      const url = query.get("url") ?? "";
      return { style: styleFor({ sites: { ...data.sites } }, url), look: cleanLook(data.sites[siteOf(url)]?.look) };
    },

    "GET /api/extension-version": (_, query) => ({
      version: versionOf(query.get("browser") === "moz" ? extensionDirs.moz : extensionDirs.chrome),
    }),
  };

  async function readBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    }
    if (size > MAX_BODY) throw new Refused(413, "too large");
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
      return body;
    } catch {
      throw new Refused(400, "body must be a JSON object");
    }
  }

  function guard(request, isApi) {
    const actualPort = server.address().port;
    const hosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
    if (!hosts.includes(request.headers.host)) throw new Refused(403, "unexpected host");
    if (!isApi) return;
    const { origin } = request.headers;
    const allowed = !origin || /^(chrome|moz)-extension:\/\//.test(origin) || hosts.some((h) => origin === `http://${h}`);
    if (!allowed || request.headers["x-learn"] !== "1") throw new Refused(403, "not allowed");
  }

  const server = createServer(async (request, response) => {
    const reply = (status, type, content) => {
      response.writeHead(status, {
        "content-type": `${type}; charset=utf-8`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
      });
      response.end(content);
    };
    try {
      const url = new URL(request.url, "http://local");
      const isApi = url.pathname.startsWith("/api/");
      guard(request, isApi);
      if (url.pathname === "/favicon.ico") return reply(204, "image/x-icon", "");
      if (!isApi) {
        const page = request.method === "GET" && Object.hasOwn(PAGES, url.pathname) ? PAGES[url.pathname] : null;
        if (!page) throw new Refused(404, "not found");
        return reply(200, page[1], readFileSync(here(`../${page[0]}`)));
      }
      const name = `${request.method} ${url.pathname}`;
      if (!Object.hasOwn(ROUTES, name)) throw new Refused(404, "not found");
      const body = request.method === "POST" ? await readBody(request) : null;
      reply(200, "application/json", JSON.stringify(ROUTES[name](body, url.searchParams)));
    } catch (error) {
      if (!(error instanceof Refused) && error.code !== "ECONNRESET") console.error(error);
      reply(error.status ?? 500, "application/json", JSON.stringify({ error: error.status ? error.message : "something broke" }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    close: () => new Promise((done) => { clearInterval(expiring); server.close(done); server.closeAllConnections(); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  try {
    const server = await startServer({
      port: Number(env.LEARN_PORT ?? 4777),
      dataDir: env.LEARN_DATA ?? fileURLToPath(new URL("../data", import.meta.url)),
    });
    console.log(`Margin service on http://127.0.0.1:${server.port}`);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? "Port 4777 is already in use. Is Margin already running?" : error.message);
    process.exit(1);
  }
}
