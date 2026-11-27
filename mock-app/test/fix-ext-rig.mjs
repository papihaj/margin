// Shared by the fix-ext-*.mjs browser tests. Set LEARN_ROOT to run them against another build.
// LEARN_ONLY=text runs the steps whose names contain that text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { browserWith, click, command, copyExtension, expect, learnElements, listeners, relay, scripts, sleep, temp, until } from "./browser.mjs";

export { click, command, expect, learnElements, listeners, scripts, sleep, until };
export const root = process.env.LEARN_ROOT ?? fileURLToPath(new URL("..", import.meta.url));
const { startServer } = await import(pathToFileURL(join(root, "server/server.mjs")).href);
const { fakeAi } = await import(pathToFileURL(join(root, "server/ai.mjs")).href);

export const words = "A long, noisy tool result fills the context window, and the model has less room for the next step.";
export const article = (extra = "") => `<title>Article</title><body style="font:18px/1.6 sans-serif;margin:40px">${extra}<h1>Article</h1>
<p id="one">One thought about tools. ${words}</p><p id="two">Two: names carry the choice between tools that sound alike.</p>
<p id="three">Three: errors are instructions that say what to try next.</p><div style="height:1400px"></div>`;

export async function rig(port, { closed = false } = {}) {
  const extension = temp("fix-ext");
  copyExtension(root, extension, port);
  if (closed) {
    const { cpSync } = await import("node:fs");
    for (const file of ["content.js", "offer.js"]) cpSync(join(root, "extension", file), join(extension, file));
  }
  const dataDir = temp("fix-data");
  const r = { base: `http://127.0.0.1:${port}`, delay: 100, errors: [], drafts: 0 };
  const ai = () => {
    const fake = fakeAi(0);
    return { ...fake, draft: async (input) => (r.drafts++, await sleep(r.delay), fake.draft(input)) };
  };
  r.serve = async () => (r.server = await startServer({ port: 0, dataDir, ai: ai(), extensionDirs: { chrome: extension, moz: extension } }));
  r.stop = () => r.server.close();
  await r.serve();
  r.front = await relay(port, () => r.server.port);
  Object.assign(r, await browserWith(extension));
  r.cards = () => { try { return JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8")).cards; } catch { return []; } };
  r.card = (id) => r.cards().find((card) => card.id === id);
  // What the Learn window does.
  r.api = async (path, body) =>
    (await fetch(r.base + path, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }) })).json();
  r.kept = () => r.worker.evaluate(async () => Object.entries(await chrome.storage.local.get(null)).filter(([k]) => k.startsWith("draft:")).map(([, d]) => d));
  r.open = async (path, viewport) => {
    const page = await r.context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    page.on("pageerror", (error) => r.errors.push(error.message));
    await page.goto(r.base + path);
    await page.bringToFront();
    return page;
  };
  r.on = async (page) => {
    await click(r.worker, page);
    await until(() => page.evaluate(() => Boolean(document.querySelector("learn-notes"))), "not on");
  };
  r.fresh = async (path = "/a", viewport) => {
    const page = await r.open(path, viewport);
    await r.on(page);
    return page;
  };
  // A card, ready on the page, for a highlight of its own.
  let saved = 0;
  r.saveCard = async (page, selector = "#one") => {
    const phrase = `highlight${++saved}`;
    await page.evaluate(([selector, phrase]) => {
      const target = document.querySelector(selector);
      target.append(` ${phrase}`);
      const range = document.createRange();
      range.setStart(target.lastChild, 1);
      range.setEnd(target.lastChild, phrase.length + 1);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, [selector, phrase]);
    await command(r.worker, page, "save");
    await ready(page);
    await sleep(450);
    return { phrase, id: r.cards().find((card) => card.source.highlight === phrase).id };
  };

  const results = [];
  r.step = async (name, run) => {
    if (process.env.LEARN_ONLY && !name.includes(process.env.LEARN_ONLY)) return;
    r.delay = 100;
    r.front.slow.clear();
    try {
      let giveUp;
      const stuck = new Promise((_, fail) => (giveUp = setTimeout(() => fail(new Error("the step never finished")), 30_000)));
      const note = await Promise.race([run(), stuck]).finally(() => clearTimeout(giveUp));
      results.push(["PASS", name, note ?? ""]);
    } catch (error) {
      results.push(["FAIL", name, error.message.split("\n")[0].slice(0, 220)]);
    }
    await r.serve().catch(() => {});
    await r.worker.evaluate(async () => {
      for (const key of Object.keys(await chrome.storage.session.get(null))) {
        if (key.startsWith("on:") && typeof setOn === "function") await setOn(await chrome.tabs.get(Number(key.slice(3))), false).catch(() => {});
      }
    }).catch(() => {});
    for (const page of r.context.pages().slice(1)) await page.close().catch(() => {});
    await sleep(100);
    await r.worker.evaluate(() => chrome.storage.local.clear()).catch(() => {});
    await r.worker.evaluate(() => chrome.storage.session.clear()).catch(() => {});
  };
  // serve() starts a second service if one is running, so steps stop it before starting it again.
  const serve = r.serve;
  let running = true;
  r.serve = async () => { if (!running) { await serve(); running = true; } };
  r.stop = async () => { if (running) { running = false; await r.server.close(); } };
  r.finish = async () => {
    await r.context.close().catch(() => {});
    await r.front.close();
    await r.stop();
    for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
    const failed = results.filter(([status]) => status === "FAIL").length;
    console.log(`\n${results.length - failed} passed, ${failed} failed, ${r.errors.length} unexpected page errors`);
    if (r.errors.length) console.log([...new Set(r.errors)].join("\n"));
    process.exit(failed || r.errors.length ? 1 : 0);
  };
  return r;
}

export const ui = (page) =>
  page.evaluate(() => {
    const root = document.querySelector("learn-notes")?.shadowRoot;
    const q = (selector) => root?.querySelector(selector);
    const card = q(".card");
    return {
      toast: q(".toast")?.textContent ?? "",
      cards: root?.querySelectorAll(".card").length ?? 0,
      card: !card ? "" : card.classList.contains("writing") ? "writing" : "ready",
      question: q(".card .question")?.textContent ?? "",
      answer: q(".card .answer")?.textContent ?? "",
      hint: q(".card footer small")?.textContent ?? "",
      earlier: q(".card .earlier")?.innerText ?? "",
      deck: Boolean(q(".deck")),
    };
  });
export const ready = (page, ms = 8000) => until(async () => (await ui(page)).card === "ready", "no ready card", ms);
export const offered = (page) =>
  page.evaluate(() => [...(document.querySelector("learn-offer")?.shadowRoot?.querySelectorAll("button") ?? [])].map((b) => b.textContent).join("|"));
export const select = (page, selector, phrase) =>
  page.evaluate(([selector, phrase]) => {
    const node = [...document.querySelector(selector).childNodes].find((n) => n.nodeType === 3 && n.data.includes(phrase));
    const range = document.createRange();
    range.setStart(node, node.data.indexOf(phrase));
    range.setEnd(node, node.data.indexOf(phrase) + phrase.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, [selector, phrase]);
export async function drag(page, selector, width = 170) {
  await page.evaluate(() => getSelection().removeAllRanges());
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  await sleep(100);
  const box = await target.boundingBox();
  const y = box.y + Math.min(11, box.height / 2);
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + width, y, { steps: 6 });
  await page.mouse.up();
  await sleep(250);
}
// Would the mouse reach this part of Learn at its middle?
export const reachable = (page, host, selector) =>
  page.evaluate(([host, selector]) => {
    const owner = document.querySelector(host);
    const part = owner?.shadowRoot?.querySelector(selector);
    if (!part) return "missing";
    const box = part.getBoundingClientRect();
    if (!box.width || getComputedStyle(part).visibility !== "visible") return "invisible";
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return `off screen at ${Math.round(x)},${Math.round(y)}`;
    const top = document.elementFromPoint(x, y);
    return top === owner && owner.shadowRoot.elementFromPoint(x, y)?.closest(selector.split(" ").at(-1)) ? "yes" : `covered by ${top?.tagName}`;
  }, [host, selector]);
// Replaces a field's words with real typing.
export async function retype(page, side, text, delay = 0) {
  await page.locator(`learn-notes .card .${side}`).click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type(text, { delay });
}
