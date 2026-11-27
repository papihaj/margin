import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { reduce, snapshot, initialSession, newCard, pageKey, cleanSides, holds, isStale, inDeck, upgrade, dayKey, LIMITS } from "./core.mjs";
import { openStore } from "./store.mjs";
import { ankiText, writeNew } from "./anki.mjs";
import { chooseAi } from "./ai.mjs";

const PAGES = {
  "/stack": ["ui/stack.html", "text/html"],
  "/stack.js": ["ui/stack.js", "text/javascript"],
  "/words.js": ["ui/words.js", "text/javascript"],
  "/stack.css": ["ui/stack.css", "text/css"],
  "/demo": ["ui/demo.html", "text/html"],
  "/cards": ["ui/cards.html", "text/html"],
  "/cards.js": ["ui/cards.js", "text/javascript"],
  "/cards.css": ["ui/cards.css", "text/css"],
};

// Events a client may send directly. Everything else is created by the server.
const USER_ACTIONS = ["take", "practice", "flip", "rate", "editStart", "editSave", "resume", "delete", "dismiss"];
const MAX_BODY = 1_200_000;
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
// A short mark that changes whenever any file in a folder changes.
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
// Requests worth a line in the terminal: the ones a person's key press or click causes.
const TRACED = ["POST /api/capture"];

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const text = (value, max, name, { required = true } = {}) => {
  if (typeof value !== "string" || (required && !value.trim())) throw new Refused(400, `${name} is missing`);
  return value.trim().slice(0, max);
};
const webAddress = (value) => {
  const url = text(value, 2_000, "url");
  if (!/^https?:\/\//i.test(url)) throw new Refused(400, "url must start with http or https");
  return url;
};

export async function startServer({
  port, dataDir, ai, dailyCap = 10, log = null,
  // Where an Anki export is written, and how the new file is pointed out. Nothing unless asked for.
  downloadsDir = null, reveal = () => {},
  // The folder each browser loads the extension from, watched so it can update itself.
  extensionDirs = { chrome: here("../extension"), moz: here("../build/firefox") },
}) {
  const store = openStore(dataDir);
  const loaded = store.load();
  const world = { data: upgrade(loaded, Date.now()), session: initialSession() };
  const jobs = new Map();
  // Lets a client tell a restarted service from an old answer arriving late.
  const boot = randomUUID();
  // Read at most once a second, however often it is asked for.
  const marks = new Map();
  function version(folder) {
    const known = marks.get(folder);
    if (known && Date.now() - known.at < 1_000) return known.mark;
    const mark = versionOf(folder);
    marks.set(folder, { mark, at: Date.now() });
    return mark;
  }
  const current = () => ({ ...snapshot(world, Date.now(), { dailyCap }), boot, ai: ai.name, ui: version(here("../ui")) });

  function dispatch(event) {
    const next = reduce(world, event, Date.now(), { dailyCap });
    if (next === world) return;
    if (next.dataChanged) store.save(next.data);
    world.data = next.data;
    world.session = next.session;
  }

  // The green check, or typing before it. Either may carry the reader's own words.
  function fromPage(type, body) {
    const id = text(body.id, 100, "id");
    const card = world.data.cards.find((c) => c.id === id);
    if (!card) throw new Refused(404, "That card is gone.");
    const { question, answer, base } = body;
    if ((question !== undefined || answer !== undefined) && !cleanSides(question, answer)) {
      throw new Refused(400, "Both sides need some words, and they have to fit.");
    }
    // Holding changes only a waiting card, so new words for a checked one are not reported as saved.
    if (isStale(card, body) || (type === "hold" && !card.pending && !holds(card, body))) throw new Refused(409, "That card changed somewhere else.");
    dispatch({ type, id, question, answer, base });
    return { count: current().count };
  }

  async function runDraft(job, input) {
    try {
      const draft = await ai.draft(input);
      if (!draft) {
        job.status = "declined";
        job.message = "Not enough here for a good question.";
        return;
      }
      const card = newCard({ ...draft, id: randomUUID(), source: { url: input.url, title: input.title, highlight: input.highlight } }, Date.now());
      dispatch({ type: "written", card });
      job.cardId = card.id;
      job.status = "added";
    } catch (error) {
      job.status = "failed";
      job.message = error.message;
    }
  }

  const ROUTES = {
    "GET /api/state": current,

    "POST /api/action": (body) => {
      if (!USER_ACTIONS.includes(body.type)) throw new Refused(400, "unknown action");
      // A key pressed on one card must never land on a card that replaced it.
      if (!body.cardId || body.cardId === world.session.view.cardId) dispatch(body);
      if (body.type !== "editSave") return current();
      // The editor keeps the typed words until it hears that the card has them.
      const card = world.data.cards.find((c) => c.id === body.cardId);
      return { ...current(), saved: Boolean(card) && holds(card, body) };
    },

    "POST /api/capture": (body) => {
      const input = {
        url: webAddress(body.url),
        title: text(body.title ?? "", 200, "title", { required: false }) || "Untitled page",
        highlight: text(body.highlight, 500, "highlight").replace(/\s+/g, " "),
        context: text(body.context ?? "", 6_000, "context", { required: false }),
      };
      const key = `${pageKey(input.url)}\n${input.highlight.toLowerCase()}`;
      const saved = world.data.cards.find((c) => `${pageKey(c.source.url)}\n${c.source.highlight.toLowerCase()}` === key);
      // A card still waiting for its check is handed back, to be shown again.
      if (saved?.pending) {
        const job = { id: randomUUID(), key, status: "added", cardId: saved.id };
        jobs.set(job.id, job);
        return { status: "waiting", jobId: job.id };
      }
      const writing = [...jobs.values()].some((j) => j.key === key && j.status === "writing");
      if (saved || writing) return { status: "duplicate", ...(!saved && { writing: true }) };
      if ([...jobs.values()].filter((j) => j.status === "writing").length >= 3) {
        throw new Refused(429, "Still writing earlier cards. Try again in a moment.");
      }
      const job = { id: randomUUID(), key, status: "writing" };
      jobs.set(job.id, job);
      runDraft(job, input);
      return { status: "writing", jobId: job.id };
    },

    "GET /api/job": (_, query) => {
      const job = jobs.get(query.get("id"));
      if (!job) throw new Refused(404, "Learn restarted before that card was written. Save it again.");
      const limits = { question: LIMITS.question, answer: LIMITS.answer };
      const card = world.data.cards.find((c) => c.id === job.cardId);
      if (job.status === "added" && !card) throw new Refused(404, "That card is gone.");
      const shown = card && { id: card.id, question: card.question, answer: card.answer };
      return { status: job.status, message: job.message, card: shown, count: current().count, limits };
    },

    "GET /api/extension-version": (_, query) => ({
      version: version(query.get("browser") === "moz" ? extensionDirs.moz : extensionDirs.chrome),
    }),

    "POST /api/hold": (body) => fromPage("hold", body),

    "POST /api/accept": (body) => fromPage("accept", body),

    "POST /api/new": (body) => {
      const source = { url: webAddress(body.url), title: text(body.title ?? "", 200, "title", { required: false }) || "Untitled page", highlight: "" };
      const sides = cleanSides(body.question, body.answer);
      if (!sides) throw new Refused(400, "Both sides need some words, and they have to fit.");
      const card = newCard({ ...sides, type: "why", id: randomUUID(), source }, Date.now());
      dispatch({ type: "written", card });
      dispatch({ type: "accept", id: card.id });
      return { count: current().count };
    },

    "GET /api/cards": () => ({
      limits: { question: LIMITS.question, answer: LIMITS.answer },
      cards: world.data.cards.map((c) => ({
        id: c.id, question: c.question, answer: c.answer, pending: Boolean(c.pending), createdAt: c.createdAt, url: c.source.url,
      })),
    }),

    // The file is written here, not downloaded, so it works the same in the Mac app and in a browser.
    "POST /api/export": () => {
      if (!downloadsDir) throw new Refused(404, "There is no Downloads folder.");
      const cards = inDeck(world.data.cards);
      if (!cards.length) throw new Refused(400, "There are no checked cards to export yet.");
      let file;
      try {
        file = writeNew(downloadsDir, `learn-anki-${dayKey(Date.now())}`, ".txt", ankiText(cards));
      } catch (error) {
        throw new Refused(500, `Could not write to your Downloads folder. ${error.message}`);
      }
      reveal(file);
      return { file: basename(file), count: cards.length, waiting: world.data.cards.length - cards.length };
    },

    "POST /api/cards/update": (body) => {
      const id = text(body.id, 100, "id");
      const card = world.data.cards.find((c) => c.id === id);
      if (!card) throw new Refused(404, "That card is gone.");
      const { question, answer, base } = body;
      if ((question === undefined && answer === undefined) || !cleanSides(question ?? card.question, answer ?? card.answer)) {
        throw new Refused(400, "Both sides need some words, and they have to fit.");
      }
      if (isStale(card, body)) throw new Refused(409, "That card changed somewhere else.");
      dispatch({ type: "updateCard", id, question, answer, base });
      return {};
    },

    "POST /api/cards/delete": (body) => {
      dispatch({ type: "removeCard", id: text(body.id, 100, "id") });
      return {};
    },

    "POST /api/cards/restore": (body) => {
      const id = text(body.id, 100, "id");
      dispatch({ type: "restoreCard", id });
      if (!world.data.cards.some((c) => c.id === id)) throw new Refused(404, "That card can no longer be brought back.");
      return {};
    },
  };

  async function readBody(request) {
    const chunks = [];
    let size = 0;
    // Read to the end even when it is too large. Cutting off early can lose the reply.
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

  // Only this machine's own pages and the extension may talk to the cards.
  function guard(request, isApi) {
    const actualPort = server.address().port;
    const hosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
    if (!hosts.includes(request.headers.host)) throw new Refused(403, "unexpected host");
    if (!isApi) return;
    const { origin } = request.headers;
    const allowed = !origin || /^(chrome|moz)-extension:\/\//.test(origin) || hosts.some((h) => origin === `http://${h}`);
    // A web page cannot send this header to another origin without permission, which is never given.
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
      const result = await ROUTES[name](body, url.searchParams);
      const from = /^(chrome|moz)-extension:/.exec(request.headers.origin ?? "")?.[1];
      if (log && from && TRACED.includes(name)) log(`${new Date().toLocaleTimeString()} ${from} ${url.pathname} ${result.status ?? "ok"}`);
      reply(200, "application/json", JSON.stringify(result));
    } catch (error) {
      // A window closed halfway through sending is not a fault.
      if (!(error instanceof Refused) && error.code !== "ECONNRESET") console.error(error);
      reply(error.status ?? 500, "application/json", JSON.stringify({ error: error.status ? error.message : "something broke" }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  // Written only once the port is ours, so a second copy that cannot start changes nothing.
  if (world.data !== loaded) store.save(world.data);
  const ticking = setInterval(() => dispatch({ type: "tick" }), 250);
  return {
    port: server.address().port,
    close: () => new Promise((done) => { clearInterval(ticking); server.close(done); server.closeAllConnections(); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const ai = chooseAi(env.LEARN_AI, env.LEARN_FAKE_DELAY ? Number(env.LEARN_FAKE_DELAY) : undefined);
  try {
    const server = await startServer({
      port: Number(env.LEARN_PORT ?? 4777),
      dataDir: env.LEARN_DATA ?? fileURLToPath(new URL("../data", import.meta.url)),
      ai,
      dailyCap: Number(env.LEARN_CAP ?? 10),
      log: console.log,
      // A test data folder never writes into your Downloads folder.
      downloadsDir: env.LEARN_DOWNLOADS ?? (env.LEARN_DATA ? null : join(homedir(), "Downloads")),
      reveal: (file) => spawn("open", ["-R", file], { stdio: "ignore" }).on("error", () => {}),
    });
    console.log(`Learn card service on http://127.0.0.1:${server.port} (cards written by ${ai.name === "fake" ? "a stand-in, not Claude" : "Claude"})`);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? "Port 4777 is already in use. Is Learn already running?" : error.message);
    process.exit(1);
  }
}
