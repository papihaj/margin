import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { start, client, folder, remove, wait, copyExtension } from "./helpers.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href : "playwright");

const data = folder();
const copy = folder();
const profile = folder();
let app;
let api;
let web;
let context;
let worker;
let page;
let origin;
const errors = [];

const html = (body, style = "background:#fdf6ec;color:#222", head = "") =>
  `<!doctype html><meta charset="utf-8"><title>A test page</title>${head}<body style="margin:0;padding:40px;min-height:100vh;font:18px sans-serif;${style}">${body}</body>`;
const pages = {
  "/warm": html('<header style="background:#e8590c;height:60px"></header><h1 style="color:#e8590c">Heading</h1><p id="p">Warm page words worth keeping.</p><p id="two">A second sentence on the page.</p><a href="#" style="color:#e8590c">link</a>'),
  "/dark": html('<p id="p">Dark page words.</p><button style="background:#7c3aed;color:#fff">Button</button>', "background:#0f172a;color:#e2e8f0"),
  "/long": html(`<p id="p">${"word ".repeat(900)}</p>`),
  "/fields": html('<input id="secret" type="password" value="hunter2"><input id="plain" value="typed words here"><textarea id="area">area words</textarea><iframe></iframe>'),
  "/strict": html('<p id="p">Strict page words.</p>', "", ""),
  "/keys": html('<p id="p">Keys page.</p><script>window.keys=[];addEventListener("keydown",(e)=>window.keys.push(e.key))</script>'),
};

before(async () => {
  app = await start({ data, env: { MARGIN_EXTENSION_DIR: copy } });
  api = client(app.address);
  copyExtension(copy);
  const background = join(copy, "background.js");
  writeFileSync(background, readFileSync(background, "utf8").replace("http://127.0.0.1:4777", app.address));
  web = createServer((request, response) => {
    const headers = { "content-type": "text/html" };
    if (request.url === "/strict") headers["content-security-policy"] = "default-src 'none'; require-trusted-types-for 'script'";
    response.writeHead(200, headers).end(pages[request.url] ?? "");
  });
  await new Promise((done) => web.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${web.address().port}`;
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    viewport: { width: 1000, height: 720 },
    args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 15_000 }));
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${page.url()} ${error.message}`));
});
after(async () => {
  await context?.close();
  web?.close();
  await app?.stop();
  [data, copy, profile].forEach(remove);
});

const press = () => worker.evaluate(async () => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  await handleCommand("save", tab);
  await new Promise((done) => setTimeout(done, 300));
  return chrome.action.getBadgeText({ tabId: tab.id });
});
const turn = (on) => worker.evaluate(async (value) => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  await setOn(tab, value, { checkFiles: false });
  return chrome.action.getBadgeText({ tabId: tab.id });
}, on);
const choose = (id) => page.evaluate((name) => getSelection().selectAllChildren(document.getElementById(name)), id);
const notes = async () => (await api.all()).notes;
const go = async (path) => { await page.goto(origin + path); await page.bringToFront(); };

test("saves a highlight with the page's address, title and colour", async () => {
  await go("/warm");
  await choose("p");
  await press();
  const [note] = await notes();
  assert.equal(note.text, "Warm page words worth keeping.");
  assert.equal(note.url, `${origin}/warm`);
  assert.equal(note.title, "A test page");
  assert.equal(note.look.accent, "#e8590c");
});

test("saving the same words again does not make a copy", async () => {
  await choose("p");
  await press();
  assert.equal((await notes()).length, 1);
});

test("a deleted note can be saved again", async () => {
  await api.call("/api/notes/delete", { id: (await notes())[0].id });
  await choose("p");
  await press();
  assert.equal((await notes()).length, 1);
});

test("a blank note opens when nothing is highlighted, and Enter saves it", async () => {
  await page.evaluate(() => getSelection().removeAllRanges());
  await press();
  await page.keyboard.type("my own thought");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "my own thought" && n.url === `${origin}/warm`));
});

test("Escape closes a blank note, and the words come back next time", async () => {
  await go("/warm");
  await press();
  await page.keyboard.type("half written");
  await wait(300);
  await page.keyboard.press("Escape");
  await wait(200);
  assert.ok(!(await notes()).some((n) => n.text === "half written"));
  await press();
  await wait(300);
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text.includes("half written")));
});

test("typing on a blank note does not reach the page's own shortcuts", async () => {
  await go("/keys");
  await press();
  await wait(200);
  await page.keyboard.type("abc");
  assert.deepEqual(await page.evaluate(() => window.keys), []);
  await page.keyboard.press("Escape");
});

test("the toolbar button shows a Save note button by a highlight", async () => {
  await go("/warm");
  assert.equal(await turn(true), "on");
  await page.locator("#two").selectText();
  await page.dispatchEvent("body", "mouseup");
  await page.waitForSelector("learn-offer", { state: "attached" });
  const box = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getClientRects(); const last = r[r.length - 1]; return { x: last.right, y: last.bottom }; });
  const before = (await notes()).length;
  await page.mouse.click(box.x, box.y + 24);
  await wait(900);
  assert.equal((await notes()).length, before + 1);
});

test("turning the tab off removes everything Margin added", async () => {
  assert.equal(await turn(false), "");
  await page.waitForTimeout(5000);
  assert.equal(await page.locator("learn-offer").count(), 0);
  assert.equal(await page.locator("learn-notes").count(), 0);
});

test("keeps a dark page's note colour readable", async () => {
  await go("/dark");
  await choose("p");
  await press();
  const note = (await notes()).find((n) => n.text === "Dark page words.");
  assert.match(note.look.accent, /^#[0-9a-f]{6}$/);
});

test("saves only the first part of a very long highlight", async () => {
  await go("/long");
  await choose("p");
  await press();
  const note = (await notes()).find((n) => n.url.endsWith("/long"));
  assert.ok(note.text.length <= 2000 && note.text.length > 1800);
  assert.ok(note.text.endsWith("word"));
});

test("never reads a password, but reads ordinary boxes", async () => {
  await go("/fields");
  await page.evaluate(() => { const field = document.getElementById("secret"); field.focus(); field.select(); });
  await press();
  assert.ok(!JSON.stringify(await api.all()).includes("hunter2"));
  await page.evaluate(() => { const field = document.getElementById("plain"); field.focus(); field.setSelectionRange(0, 11); });
  await press();
  assert.ok((await notes()).some((n) => n.text === "typed words"));
});

test("works on a page with strict security rules", async () => {
  await go("/strict");
  await choose("p");
  await press();
  assert.ok((await notes()).some((n) => n.text === "Strict page words."));
});

test("marks a page it cannot read", async () => {
  await page.goto("chrome://version");
  await page.bringToFront();
  assert.equal(await press(), "!");
});

test("the practice page works", async () => {
  await page.goto(`${app.address}/demo`);
  await page.bringToFront();
  await page.locator("article p").first().selectText();
  await press();
  assert.ok((await notes()).some((n) => n.url.endsWith("/demo")));
});

const openWindow = async (path = "/notes") => { await page.goto(app.address + path); await page.waitForSelector("nav"); await wait(500); };
const shown = () => page.locator("#notes > .paper:visible").count();

test("the window lists, searches and filters notes", async () => {
  await openWindow();
  const all = await notes();
  assert.equal(await shown(), all.length);
  await page.fill("#find", "own thought");
  assert.equal(await shown(), 1);
  await page.fill("#find", "zzzz");
  assert.equal(await shown(), 0);
  assert.equal(await page.locator("#none strong").textContent(), "No matching notes");
  await page.fill("#find", "");
  const site = new URL(origin).hostname;
  await page.locator("#sites button", { hasText: site }).click();
  assert.equal(await shown(), all.length);
});

test("a site's colour and paper can be changed from the window", async () => {
  await page.getByRole("button", { name: "Use colour #8b6fd6" }).click();
  await wait(500);
  assert.ok((await notes()).every((n) => n.look.accent === "#8b6fd6"));
  await page.getByRole("button", { name: "Change paper" }).click();
  await page.getByRole("button", { name: "Receipt", exact: true }).click();
  await wait(500);
  assert.ok((await notes()).every((n) => n.style === "receipt"));
  assert.equal(await page.locator("#notes > .paper.style-receipt").count(), (await notes()).length);
  await page.getByRole("button", { name: "From the site" }).click();
  await wait(500);
  assert.ok((await notes()).every((n) => n.look?.accent !== "#8b6fd6"));
});

test("select all, delete, undo and restore work from the keyboard and the buttons", async () => {
  await openWindow();
  const total = (await notes()).length;
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await wait(600);
  assert.equal((await notes()).length, 0);
  await page.keyboard.press("Meta+z");
  await wait(600);
  assert.equal((await notes()).length, total);
  await page.locator("#notes .delete").first().click();
  await wait(600);
  assert.equal((await notes()).length, total - 1);
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await wait(400);
  assert.equal((await notes()).length, total - 1);
  const gone = await page.locator("#gone figure").count();
  await page.locator("#gone button").first().click();
  await wait(600);
  assert.equal(await page.locator("#gone figure").count(), gone - 1);
  assert.equal((await notes()).length, total);
});

test("words can be edited in the window", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  await words.click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("rewritten in the window");
  await wait(900);
  assert.ok((await notes()).some((n) => n.text === "rewritten in the window"));
});

test("setup and settings read well in a browser and fit a narrow window", async () => {
  await openWindow("/notes?tab=setup");
  assert.equal(await page.locator("#tab-setup:visible").count(), 1);
  assert.equal(await page.locator("#folder:visible").count(), 0);
  await page.getByRole("button", { name: "Settings" }).click();
  assert.equal(await page.locator("#size:visible").count(), 0);
  await page.setViewportSize({ width: 480, height: 700 });
  for (const name of [/^Notes/, /^Deleted/, "Setup", "Settings"]) {
    await page.getByRole("button", { name }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(name));
  }
  await page.setViewportSize({ width: 1000, height: 720 });
});

test("says so when Margin is not running, without losing the page", async () => {
  await openWindow();
  await app.stop();
  await wait(2500);
  assert.equal(await page.locator("#none strong").textContent(), "Margin isn't running");
  await go("/warm");
  await choose("two");
  await press();
  assert.equal(await page.locator("learn-notes").count(), 1);
});

test("no page or extension error was raised along the way", () => {
  assert.deepEqual(errors, []);
});
