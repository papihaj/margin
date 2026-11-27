// Learn runs in a tab only after you click its button there. This checks that, and that
// an on tab behaves on busy, long and scrolling pages. Needs Playwright, like e2e.mjs.
// Set LEARN_ROOT to run the same checks against another build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  browserWith, chromium, click, command, copyExtension, expect, icon, learnElements, listeners, newProfile, relay, scripts, sleep, temp, until,
} from "./browser.mjs";

const root = process.env.LEARN_ROOT ?? fileURLToPath(new URL("..", import.meta.url));
const { startServer } = await import(pathToFileURL(join(root, "server/server.mjs")).href);
const { fakeAi } = await import(pathToFileURL(join(root, "server/ai.mjs")).href);

const PORT = 4791;
const BASE = `http://127.0.0.1:${PORT}`;
const ELSEWHERE = `http://localhost:${PORT}`;
const DEFAULT_TITLE = "Learn is off. Click to turn it on for this tab.";
const extension = temp("ext");
copyExtension(root, extension, PORT);

// What Claude was asked to write a card from, and how long it takes.
const sent = [];
let delay = 100;
const slowAi = () => {
  const ai = fakeAi(0);
  const wait = () => sleep(delay);
  return {
    ...ai,
    draft: async (input) => (sent.push(input), await wait(), ai.draft(input)),
  };
};
const dataDir = temp("data");
const serve = () => startServer({ port: 0, dataDir, ai: slowAi(), extensionDirs: { chrome: extension, moz: extension } });
let server = await serve();
const front = await relay(PORT, () => server.port);
const cards = () => JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8")).cards;

const words = "A long, noisy tool result fills the context window, and the model has less room for the next step.";
const article = (name) => `<title>${name}</title><body style="font:18px/1.6 sans-serif;margin:40px"><h1>${name}</h1>
  <p id="one">One thought about ${name}. ${words}</p><p id="two">Two: names carry the choice between tools that sound alike.</p>
  <p id="three">Three: errors are instructions that say what to try next.</p><div style="height:1400px"></div>`;
front.page("/t/a", article("Article A"));
front.page("/t/b", article("Article B"));
front.page("/demo", article("The demo address"));
front.page("/t/slow", `${article("Slow")}<img src="/never.png">`);
front.slow.set("/never.png", Infinity);
const rows = (count, prefix) => Array.from({ length: count }, (_, i) => `<p id="${prefix}${i}">${prefix} line ${i} says a retry is safe when the step is idempotent.</p>`).join("");
front.page("/t/busy", `<title>Busy</title><style>body{font:16px/1.5 sans-serif;margin:40px}#ticker,#aside,#box{overflow:auto;height:120px;width:520px;border:1px solid #999}
  #ticker{position:fixed;right:0;top:0;width:180px;height:60px}</style>
  <div id="ticker">${rows(200, "news")}</div><div id="aside">${rows(40, "side")}</div><div id="box">${rows(40, "inner")}</div>${rows(60, "main")}
  <script>setInterval(() => (ticker.scrollTop += 2), 100)</script>`);
front.page("/t/long", `<title>Long</title><body><article>${Array.from({ length: 52_000 }, (_, i) =>
  `${i === 50_000 ? "<h2>The far heading</h2>" : ""}<p id="p${i}">Paragraph ${i} says a retry is safe when the operation is idempotent. Marker${i} ends it.</p>`).join("")}</article>`);

let { context, worker } = await browserWith(extension);
const results = [];
const errors = [];
const open = async (path, base = BASE) => {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + path);
  await page.bringToFront();
  return page;
};
const allOff = () => worker.evaluate(async () => {
  if (typeof setOn !== "function") return;
  for (const key of Object.keys(await chrome.storage.session.get(null))) {
    if (key.startsWith("on:")) await setOn(await chrome.tabs.get(Number(key.slice(3))), false);
  }
});
async function step(name, run) {
  delay = 100;
  front.slow.delete("/api/capture");
  if (process.env.LEARN_TRACE) console.error(`... ${name}`);
  try {
    let giveUp;
    const stuck = new Promise((_, fail) => (giveUp = setTimeout(() => fail(new Error("the step never finished")), 60_000)));
    results.push(["PASS", name, (await Promise.race([run(), stuck]).finally(() => clearTimeout(giveUp))) ?? ""]);
  } catch (error) {
    results.push(["FAIL", name, error.message.split("\n")[0].slice(0, 300)]);
  }
  await allOff().catch(() => {});
  for (const page of context.pages().slice(1)) await page.close().catch(() => {});
}

const buttons = (page) => page.evaluate(() => [...(document.querySelector("learn-offer")?.shadowRoot?.querySelectorAll("button") ?? [])].map((b) => b.textContent).join("|"));
const barBox = (page) => page.evaluate(() => document.querySelector("learn-offer")?.shadowRoot?.querySelector("div")?.getBoundingClientRect().toJSON() ?? null);
const toast = (page) => page.evaluate(() => document.querySelector("learn-notes")?.shadowRoot?.querySelector(".toast")?.textContent ?? "");
const card = (page) => page.evaluate(() => {
  const found = document.querySelector("learn-notes")?.shadowRoot?.querySelector(".card");
  return found ? (found.classList.contains("writing") ? "writing" : "ready") : "";
});
// A real drag across the start of an element's words.
async function drag(page, selector, width = 170) {
  await page.evaluate(() => getSelection().removeAllRanges());
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  await sleep(150);
  const box = await target.boundingBox();
  await page.mouse.move(box.x + 1, box.y + Math.min(11, box.height / 2));
  await page.mouse.down();
  await page.mouse.move(box.x + width, box.y + Math.min(11, box.height / 2), { steps: 6 });
  await page.mouse.up();
  await sleep(250);
}
const select = (page, selector, phrase) => page.evaluate(([selector, phrase]) => {
  const node = document.querySelector(selector).firstChild;
  const range = document.createRange();
  range.setStart(node, node.data.indexOf(phrase));
  range.setEnd(node, node.data.indexOf(phrase) + phrase.length);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}, [selector, phrase]);
// Nothing of Learn is left running or showing in the page.
async function nothingIn(page, when) {
  const found = { listeners: await listeners(context, page), elements: await learnElements(page), scripts: await scripts(worker, page) };
  expect(!found.listeners.length && !found.elements && !found.scripts, `${when}: ${JSON.stringify(found)}`);
}
async function works(page, when) {
  await drag(page, "#two");
  await until(async () => (await buttons(page)) === "Save card", `${when}: no buttons`, 4000);
}

await step("off by default: a loaded extension puts nothing in any page and asks the service nothing", async () => {
  const manifest = JSON.parse(readFileSync(join(root, "extension/manifest.json"), "utf8"));
  expect(!manifest.content_scripts && !manifest.optional_host_permissions, "the manifest still runs on pages by itself");
  await sleep(1000);
  // Once for each load, the version of the files is noted.
  const startup = front.asked.splice(0);
  expect(startup.every((path) => path === "/api/extension-version") && startup.length <= 1, `at start: ${startup}`);
  const pages = [await open("/t/a"), await open("/demo")];
  for (const page of pages) {
    await drag(page, "#one");
    await page.keyboard.press("Shift");
    await page.mouse.wheel(0, 400);
  }
  await sleep(7000);
  for (const page of pages) {
    await nothingIn(page, page.url());
    const shown = await icon(worker, page);
    expect(shown.badge === "" && shown.title === DEFAULT_TITLE, JSON.stringify(shown));
  }
  expect(!front.asked.length, `asked the service: ${front.asked}`);
  expect((await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length === 0, "scripts are registered");
});

await step("a click turns on that tab only, with a badge, a title and a note", async () => {
  expect(await worker.evaluate(() => typeof toggle === "function" && chrome.action.onClicked.hasListener(toggle)), "the toolbar button is not wired to the switch");
  const other = await open("/t/b");
  const page = await open("/t/a");
  await click(worker, page);
  const shown = await icon(worker, page);
  expect(shown.on && shown.badge === "on" && shown.title === "Learn is on for this tab. Click to turn it off.", JSON.stringify(shown));
  expect((await toast(page)) === "LearnLearn is on for this tab.", await toast(page));
  await works(page, "after the click");
  expect((await listeners(context, page)).includes("document selectionchange"), "the test cannot see Learn's listeners");
  // A page cannot talk Learn into leaving.
  await page.evaluate(() => dispatchEvent(new Event("learn-retire")));
  await works(page, "after the page sent the leave signal");
  await nothingIn(other, "the other tab");
  expect((await icon(worker, other)).badge === "", "the other tab has a badge");
});

await step("a second click removes everything Learn put in the page", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await works(page, "while on");
  await click(worker, page);
  await nothingIn(page, "after the second click");
  const shown = await icon(worker, page);
  expect(!shown.on && shown.badge === "" && shown.title === DEFAULT_TITLE, JSON.stringify(shown));
  await drag(page, "#three");
  front.asked.length = 0;
  await sleep(1500);
  await nothingIn(page, "after highlighting");
  expect(!front.asked.length, `asked ${front.asked}`);
});

await step("quick clicks are taken one at a time", async () => {
  const page = await open("/t/a");
  await Promise.all([click(worker, page), click(worker, page)]);
  expect(!(await icon(worker, page)).on, "two clicks left it on");
  await nothingIn(page, "after two clicks");
  await Promise.all([click(worker, page), click(worker, page), click(worker, page)]);
  expect((await icon(worker, page)).on, "three clicks left it off");
  await works(page, "after three clicks");
});

await step("with the service stopped it still turns on, and says so", async () => {
  const page = await open("/t/a");
  await server.close();
  await click(worker, page);
  const note = await toast(page);
  server = await serve();
  expect((await icon(worker, page)).on && /is on for this tab\. Learn isn't running\. Start it with \.\/start\.sh/.test(note), note);
});

await step("it stays on across pages, sites and reloads, with its badge", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  for (const [name, go] of [["next page", () => page.goto(`${BASE}/t/b`)], ["another site", () => page.goto(`${ELSEWHERE}/t/a`)], ["reload", () => page.reload()]]) {
    await go();
    await works(page, name);
    await until(async () => { const s = await icon(worker, page); return s.on && s.badge === "on" && /Click to turn it off/.test(s.title); }, `badge lost on ${name}`);
  }
});

await step("a page that is still loading can already be used", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await page.goto(`${BASE}/t/slow`, { waitUntil: "commit" });
  await page.locator("#three").waitFor();
  await works(page, "while loading");
  expect((await page.evaluate(() => document.readyState)) !== "complete", "the page had finished, so nothing was shown");
});

await step("a page brought back by Back or Forward matches the tab as it is now", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await works(page, "page A");
  await page.evaluate(() => (window.marker = "a"));
  await page.goto(`${BASE}/t/b`);
  await works(page, "page B");
  await page.evaluate(() => (window.marker = "b"));
  await click(worker, page);
  await page.goBack({ waitUntil: "commit" });
  await sleep(800);
  expect((await page.evaluate(() => window.marker)) === "a", "the page was loaded afresh, so nothing was shown");
  await nothingIn(page, "restored while off");
  await drag(page, "#three");
  expect(!(await buttons(page)), "buttons on a restored page of an off tab");
  await click(worker, page);
  await works(page, "turned on again");
  await page.goForward({ waitUntil: "commit" });
  await sleep(800);
  expect((await page.evaluate(() => window.marker)) === "b", "page B was loaded afresh");
  await works(page, "restored while on");
});

await step("a page that cannot be read gets the flag, and the tab stays off", async () => {
  const page = await open("/t/a");
  await page.goto("chrome://version");
  await click(worker, page);
  const shown = await icon(worker, page);
  expect(!shown.on && shown.badge === "!" && /can't read this page/.test(shown.title), JSON.stringify(shown));
  await page.goto(`${BASE}/t/a`);
  await sleep(700);
  await nothingIn(page, "on the next page");
  const next = await icon(worker, page);
  expect(next.badge === "" && next.title === DEFAULT_TITLE, JSON.stringify(next));
});

await step("an on tab keeps its state through a page that cannot be read", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await page.goto("chrome://version");
  await sleep(500);
  expect((await icon(worker, page)).on, "forgot it was on");
  await page.goto(`${BASE}/t/b`);
  await works(page, "back on a normal page");
  expect((await icon(worker, page)).badge === "on", "no badge");
});

await step("closing a tab forgets it", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await page.close();
  await until(async () => !Object.keys(await worker.evaluate(() => chrome.storage.session.get(null))).some((key) => key.startsWith("on:")), "still remembered");
});

await step("the shortcut and right-click save work once on an off tab and leave it off", async () => {
  expect((await worker.evaluate(() => chrome.commands.getAll())).map((c) => c.name).filter((n) => n !== "_execute_action").join() === "save", "other shortcuts remain");
  await worker.evaluate(() => chrome.contextMenus.update("save", {}));
  const removed = await worker.evaluate(() => chrome.contextMenus.update("related", {}).then(() => false, () => true));
  expect(removed, "the related cards menu item is still there");
  const page = await open("/t/a");
  await select(page, "#two", "names carry");
  await command(worker, page, "save");
  await until(async () => (await card(page)) === "ready", "no card");
  expect(!(await icon(worker, page)).on && (await icon(worker, page)).badge === "", "the tab was switched on");
  await drag(page, "#three");
  expect(!(await buttons(page)) && (await scripts(worker, page)) === "__learn", `${await buttons(page)} ${await scripts(worker, page)}`);
});

const counters = (page) => worker.evaluate(async (url) => {
  const [{ id }] = (await chrome.tabs.query({})).filter((t) => t.url === url);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: () => {
      if (window.counts === undefined) {
        window.counts = 0;
        for (const [owner, name] of [[Selection.prototype, "toString"], [Range.prototype, "toString"], [Range.prototype, "getClientRects"], [Range.prototype, "getBoundingClientRect"]]) {
          const real = owner[name];
          owner[name] = function (...given) {
            window.counts++;
            return real.apply(this, given);
          };
        }
      }
      const seen = window.counts;
      window.counts = 0;
      return seen;
    },
  });
  return result;
}, page.url());

await step("a changing highlight costs nothing until it is finished, and Shift alone does no work", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await sleep(500);
  await counters(page);
  for (const id of ["#one", "#two", "#three", "#one", "#two"]) {
    await select(page, id, id === "#one" ? "One thought" : id === "#two" ? "Two" : "Three");
    await sleep(60);
  }
  const whileChanging = await counters(page);
  expect(whileChanging === 0, `read the highlight ${whileChanging} times while it changed`);
  await page.keyboard.press("Shift");
  await sleep(150);
  const finished = await counters(page);
  expect(finished > 0 && (await buttons(page)), "no buttons once finished");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+A");
  await sleep(150);
  const again = await counters(page);
  expect(again === 0 && (await buttons(page)), `read an unchanged highlight ${again} times`);
});

const scroll = (page, id, by) => page.evaluate(([id, by]) => (id ? document.getElementById(id).scrollBy(0, by) : window.scrollBy(0, by)), [id, by]);
const under = async (page) => {
  const bar = await barBox(page);
  const line = await page.evaluate(() => [...getSelection().getRangeAt(0).getClientRects()].at(-1).toJSON());
  return Boolean(bar) && Math.abs(bar.top - (line.bottom + 8)) < 7;
};

await step("the buttons stay through scrolling that does not move the highlight", async () => {
  const page = await open("/t/busy");
  await click(worker, page);
  await drag(page, "#main1");
  expect(await buttons(page), "no buttons");
  // The ticker has been moving all along.
  await sleep(900);
  expect(await buttons(page), "a moving ticker elsewhere took the buttons away");
  await scroll(page, "aside", 60);
  await sleep(60);
  expect(await buttons(page), "scrolling another box took the buttons away");
});

await step("when the highlight moves the buttons hide, then come back beside it", async () => {
  const page = await open("/t/busy");
  await click(worker, page);
  await drag(page, "#main6");
  expect(await under(page), "not beside the highlight");
  for (let i = 0; i < 8; i++) {
    await scroll(page, null, 12);
    await sleep(70);
    expect(!(await buttons(page)), "showing while the page moves");
  }
  await until(() => under(page), "did not come back beside the highlight", 1500);
  await scroll(page, null, 2000);
  await sleep(600);
  expect(!(await buttons(page)), "showing for a highlight that is off screen");
  await scroll(page, null, -2000);
  await until(() => under(page), "did not come back with the highlight", 1500);
  await drag(page, "#inner1");
  await scroll(page, "box", 30);
  await sleep(50);
  expect(!(await buttons(page)), "showing while its box moves");
  await until(() => under(page), "did not come back inside the box", 1500);
  await scroll(page, "box", 600);
  await sleep(600);
  expect(!(await buttons(page)), "showing for a highlight scrolled out of its box");
});

await step("Escape keeps the buttons away until the highlight changes", async () => {
  const page = await open("/t/busy");
  await click(worker, page);
  await drag(page, "#main3");
  await page.keyboard.press("Escape");
  await scroll(page, null, 40);
  await sleep(500);
  await page.keyboard.press("Shift");
  await sleep(150);
  expect(!(await buttons(page)), "came back by themselves");
  await drag(page, "#main4");
  expect(await buttons(page), "no buttons for a new highlight");
});

await step("a highlight far down a very long page is sent with the paragraphs around it", async () => {
  const page = await open("/t/long");
  await page.evaluate(() => document.getElementById("p51000").scrollIntoView({ block: "center" }));
  await select(page, "#p51000", "idempotent");
  sent.length = 0;
  const started = Date.now();
  await command(worker, page, "save");
  await until(() => sent.length, "nothing sent", 20_000);
  const took = Date.now() - started;
  const { context: around, highlight } = sent[0];
  expect(highlight === "idempotent" && ["Marker50999", "Marker51000", "Marker51001", "The far heading"].every((part) => around.includes(part)), JSON.stringify(around));
  return `52,000 paragraphs, sent ${around.length} characters ${took}ms after the key`;
});

// Turns the tab off partway through something, and waits longer than that thing takes.
const startCard = async (page) => {
  await click(worker, page);
  await drag(page, "#one");
  await page.locator("learn-offer button", { hasText: "Save card" }).click();
};
const offAndGone = async (page, when) => {
  await click(worker, page);
  await sleep(3500);
  await nothingIn(page, when);
};
const fresh = async (name) => {
  front.page(`/t/${name}`, article(name));
  return open(`/t/${name}`);
};

await step("off while the card is asked for: nothing appears afterwards", async () => {
  const page = await fresh("asked");
  front.slow.set("/api/capture", 1200);
  await startCard(page);
  await sleep(300);
  await offAndGone(page, "asked");
});

await step("off while the card is being written: nothing appears afterwards", async () => {
  const page = await fresh("writing");
  delay = 1500;
  await startCard(page);
  await until(async () => (await card(page)) === "writing", "no card being written");
  await offAndGone(page, "writing");
});

await step("off while a card is shown: it goes, and the words just typed are kept", async () => {
  const page = await fresh("shown");
  await startCard(page);
  await until(async () => (await card(page)) === "ready", "no card");
  await page.locator("learn-notes .card .question").fill("Typed just before switching off?");
  await offAndGone(page, "shown");
  await until(() => cards().some((c) => c.question === "Typed just before switching off?" && c.pending), "words lost");
});

await step("off while the checked card flies away: nothing comes back", async () => {
  const page = await fresh("flying");
  await startCard(page);
  await until(async () => (await card(page)) === "ready", "no card");
  await sleep(500);
  await page.locator("learn-notes .card .check").click();
  await sleep(250);
  await offAndGone(page, "flying");
});

await step("off and on again while a card is being written: the card comes back, once", async () => {
  const page = await fresh("again");
  delay = 1500;
  await startCard(page);
  await until(async () => (await card(page)) === "writing", "no card being written");
  await click(worker, page);
  await click(worker, page);
  await until(async () => (await card(page)) === "ready", "the card did not come back");
  await sleep(1500);
  const shown = await page.evaluate(() => document.querySelector("learn-notes").shadowRoot.querySelectorAll(".card").length);
  expect(shown === 1 && (await page.locator("learn-notes").count()) === 1, `${shown} cards`);
  // The card covers the words the next drag uses.
  await page.locator("learn-notes .card .shut").click();
  await works(page, "on again");
});

await step("reloading the extension turns every tab off", async () => {
  const page = await open("/t/a");
  await click(worker, page);
  await works(page, "before the reload");
  const next = context.waitForEvent("serviceworker");
  await worker.evaluate(() => setTimeout(() => chrome.runtime.reload(), 50)).catch(() => {});
  worker = await next;
  await sleep(1500);
  await nothingIn(page, "after the reload");
  const shown = await icon(worker, page);
  expect(!shown.on && shown.badge === "" && shown.title === DEFAULT_TITLE, JSON.stringify(shown));
  await drag(page, "#three");
  expect(!(await buttons(page)), "buttons after a reload");
});

await context.close();

await step("restarting the browser leaves every tab off", async () => {
  const profile = newProfile();
  const launch = async () => {
    front.asked.length = 0;
    context = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  };
  await launch();
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sleep(800);
  const page = await open("/t/a");
  await click(worker, page);
  await works(page, "before the restart");
  await context.close();
  await launch();
  const after = await open("/t/a");
  // The new run notes the version of its files, which shows the extension is running.
  await until(() => front.asked.includes("/api/extension-version"), "the extension did not start again");
  await drag(after, "#two");
  await sleep(1500);
  const left = { listeners: await listeners(context, after), elements: await learnElements(after) };
  expect(!left.listeners.length && !left.elements, JSON.stringify(left));
  expect(front.asked.every((path) => path === "/api/extension-version"), `asked ${front.asked}`);
  await context.close();
});

await server.close();
await front.close();
for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
const failed = results.filter(([status]) => status === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed, ${errors.length} unexpected page errors`);
if (errors.length) console.log([...new Set(errors)].join("\n"));
process.exit(failed || errors.length ? 1 : 0);
