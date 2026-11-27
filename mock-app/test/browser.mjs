// Shared by the browser tests of switching Learn on and off, and of its self-update.
// A copy of the extension is loaded the way "Load unpacked" does it, and talks to the
// card service through a small relay, so the tests can see, delay or stall its requests.
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href : "playwright");
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const temp = (name) => mkdtempSync(join(tmpdir(), `learn-${name}-`));
export const expect = (condition, message) => { if (!condition) throw new Error(message); };
export async function until(check, message, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(50);
  }
  throw new Error(`${message} (last: ${JSON.stringify(last)})`);
}

export function rewrite(folder, file, from, to) {
  const source = readFileSync(join(folder, file), "utf8");
  if (!source.includes(from)) throw new Error(`${file} no longer contains ${from}`);
  writeFileSync(join(folder, file), source.replace(from, to));
}

// Copies a build's extension into `folder`, pointed at the relay and with its page layers open to the test.
export function copyExtension(root, folder, port) {
  cpSync(join(root, "extension"), folder, { recursive: true });
  rewrite(folder, "background.js", "http://127.0.0.1:4777", `http://127.0.0.1:${port}`);
  rewrite(folder, "content.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
  rewrite(folder, "offer.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
}

// Serves the test's own pages and passes everything else to the card service.
export async function relay(port, target) {
  const pages = new Map();
  const asked = [];
  const slow = new Map();
  const server = createServer((incoming, reply) => {
    const path = incoming.url.split("?")[0];
    if (pages.has(path)) {
      const { html, headers } = pages.get(path);
      reply.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
      return reply.end(html);
    }
    if (path.startsWith("/api/")) asked.push(path);
    const delay = slow.get(path) ?? 0;
    // A service that is stuck never answers.
    if (delay === Infinity) return;
    setTimeout(() => {
      const onward = request(
        { host: "127.0.0.1", port: target(), path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: `127.0.0.1:${target()}` } },
        (back) => { reply.writeHead(back.statusCode, back.headers); back.pipe(reply); },
      );
      onward.on("error", () => reply.destroy());
      incoming.pipe(onward);
    }, delay);
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  const page = (path, html, headers = {}) => pages.set(path, { html: `<!doctype html><meta charset="utf-8">${html}`, headers });
  return { page, asked, slow, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };
}

export function newProfile() {
  const profile = temp("profile");
  mkdirSync(join(profile, "Default"));
  writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  return profile;
}

export async function browserWith(extension, profile = newProfile()) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1200, height: 760 },
    // Playwright turns the back and forward cache off, which real browsers do not.
    ignoreDefaultArgs: ["--disable-extensions", "--disable-back-forward-cache"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  const session = await context.browser().newBrowserCDPSession();
  await session.send("Extensions.loadUnpacked", { path: extension });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return { context, worker, profile };
}

// Every event listener that Learn's page scripts have on a page right now, including
// copies left over from before a reload, which run apart from the current ones.
export async function listeners(context, page) {
  const cdp = await context.newCDPSession(page);
  const worlds = [];
  cdp.on("Runtime.executionContextCreated", ({ context: world }) => worlds.push(world));
  await cdp.send("Runtime.enable");
  const found = [];
  for (const world of worlds.filter((w) => w.name === "Learn (mock)")) {
    for (const expression of ["window", "document"]) {
      const { result } = await cdp.send("Runtime.evaluate", { expression, contextId: world.id });
      const reply = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
      found.push(...reply.listeners.map((l) => `${expression} ${l.type}`));
    }
  }
  await cdp.detach();
  return found.sort();
}

// What the toolbar does and shows for the tab of a page. A build without an on/off switch
// ignores the clicks, so that these tests can show how it behaved.
// The browser does not tell an extension the address of its own pages, so those are
// found by bringing them to the front.
const tabId = async (worker, page) => {
  if (!page.url().startsWith("http")) await page.bringToFront();
  return worker.evaluate(async (url) => {
    const query = url.startsWith("http") ? {} : { active: true, lastFocusedWindow: true };
    const found = (await chrome.tabs.query(query)).filter((t) => !url.startsWith("http") || t.url === url);
    if (found.length !== 1) throw new Error(`${found.length} tabs show ${url}`);
    return found[0].id;
  }, page.url());
};
export const click = async (worker, page) =>
  worker.evaluate(async (id) => {
    if (typeof toggle === "function") await toggle(await chrome.tabs.get(id));
  }, await tabId(worker, page));
export const icon = async (worker, page) =>
  worker.evaluate(async (id) => {
    const on = Boolean((await chrome.storage.session.get(`on:${id}`))[`on:${id}`]);
    return { on, badge: await chrome.action.getBadgeText({ tabId: id }), title: await chrome.action.getTitle({ tabId: id }) };
  }, await tabId(worker, page));
export const command = async (worker, page, name) =>
  worker.evaluate(async ([name, id]) => handleCommand(name, await chrome.tabs.get(id)), [name, await tabId(worker, page)]);
// Which of Learn's two page scripts this copy of the extension has running in a page.
export const scripts = async (worker, page) =>
  worker.evaluate(async (id) => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => ["__learn", "__learnOffer"].filter((name) => window[name]) });
    return result.join();
  }, await tabId(worker, page));

export const learnElements = (page) => page.evaluate(() => [...document.querySelectorAll("learn-notes, learn-offer")].map((e) => e.localName).join());
