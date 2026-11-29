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
  "/links": html('<p style="font-size:22px;margin:0"><a id="a" href="/other" onclick="window.clicked=true">Words inside a link worth keeping.</a></p>'),
  "/blank": html('<p style="width:800px;margin:0 0 30px"><span id="word">Sentinel</span></p><a id="link" href="#x">a link</a> <button id="button">A button</button> <input id="field">'),
  "/warm": html('<header style="background:#e8590c;height:60px"></header><h1 style="color:#e8590c">Heading</h1><p id="p">Warm page words worth keeping.</p><p id="two">A second sentence on the page.</p><a href="#" style="color:#e8590c">link</a>'),
  "/dark": html('<p id="p">Dark page words.</p><button style="background:#7c3aed;color:#fff">Button</button>', "background:#0f172a;color:#e2e8f0"),
  "/long": html(`<p id="p">${"word ".repeat(900)}</p>`),
  "/fields": html('<input id="secret" type="password" value="hunter2"><input id="plain" value="typed words here"><textarea id="area">area words</textarea><iframe></iframe>'),
  "/strict": html('<p id="p">Strict page words.</p>', "", ""),
  "/code": html('<pre id="p">def add(a, b):\n    if a:\n        return a + b\n\n\n\n    return b</pre><ul id="list"><li>one</li><li>two</li></ul>'),
  "/boxes": html('<input id="email" type="email" value="a@b.co"><input id="number" type="number" value="5">'),
  "/brs": html('<p><span id="p">A line that ends with a break.</span><br>next line</p><textarea id="ro" aria-readonly="true">code view</textarea>'),
  "/other": html('<p id="p">Other page.</p>'),
  "/slow": html('<p id="p">Slow icon page.</p>', "", '<link rel="icon" href="/hang">'),
  "/full": html('<p id="p">Words beside a full screen figure.</p><figure id="figure" style="background:#fff"><p id="inside">Words inside the figure.</p></figure><img id="image" width="300" height="200" src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs="><button id="go" onclick="document.getElementById(this.dataset.of).requestFullscreen()">Full screen</button>'),
  "/indent": html('<pre id="p">    if a:\n        return a\n    else:\n        return b</pre>'),
  "/framed": html('<p>Beside a frame.</p><iframe style="position:fixed;left:20px;bottom:20px;width:300px;height:160px" srcdoc="<p>inside</p>"></iframe>'),
  "/hold": html('<p style="margin:0 0 30px"><span id="p">Hold the command key over these words.</span></p><input id="secret" type="password" value="hunter2hunter2" style="font-size:22px;width:300px"><br><iframe style="margin-top:30px;width:520px;height:90px" srcdoc="<span id=q style=font-size:22px>Words that live inside a frame.</span>"></iframe>'),
  "/gestures": html('<p id="p">Old highlight stays put.</p><canvas id="canvas" width="300" height="40" style="background:#eee;display:block" onmousedown="event.preventDefault()"></canvas><div id="plain" style="user-select:none;height:40px;width:300px">cannot select</div><button id="go">Button</button><br><textarea id="area" style="width:360px;height:28px;font-size:18px">area words to keep</textarea><br><iframe style="width:400px;height:90px" srcdoc="<pre style=margin:0;display:inline-block>    def f():\n        return 1</pre>"></iframe>'),
  "/closed-secret": html('<div id="host"></div><script>const root=document.getElementById("host").attachShadow({mode:"closed"});root.innerHTML=\'<input type="password" value="hunter2">\';window.pick=()=>{const box=root.querySelector("input");box.focus();box.select()}</script>'),
  "/shadow-secret": html('<div id="host"></div><script>const root=document.getElementById("host").attachShadow({mode:"open"});root.innerHTML=\'<input id="s" type="password" value="hunter2">\';</script>'),
  "/keys": html('<p id="p">Keys page.</p><script>window.keys=[];addEventListener("keydown",(e)=>window.keys.push(e.key))</script>'),
};

before(async () => {
  app = await start({ data, env: { MARGIN_EXTENSION_DIR: copy } });
  api = client(app.address);
  api.port = app.port;
  copyExtension(copy);
  const background = join(copy, "background.js");
  writeFileSync(background, readFileSync(background, "utf8").replace("http://127.0.0.1:4777", app.address));
  web = createServer((request, response) => {
    const headers = { "content-type": "text/html" };
    if (request.url === "/strict") headers["content-security-policy"] = "default-src 'none'; require-trusted-types-for 'script'";
    if (request.url === "/hang") return setTimeout(() => response.writeHead(404).end(), 4000);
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

test("the shortcut saves words highlighted inside an embedded frame", async () => {
  await go("/framed");
  const frame = page.frames()[1];
  await frame.locator("p").click();
  await frame.evaluate(() => getSelection().selectAllChildren(document.querySelector("p")));
  await press();
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "inside" && n.url === `${origin}/framed`));
  await api.call("/api/notes/delete", { id: (await notes()).find((n) => n.text === "inside").id });
  await go("/warm");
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

test("keeps line breaks and indentation", async () => {
  await go("/code");
  await choose("p");
  await press();
  assert.ok((await notes()).some((n) => n.text === "def add(a, b):\n    if a:\n        return a + b\n\n    return b"), JSON.stringify((await notes()).at(-1).text));
});

test("saves promptly when a site's icon is slow", async () => {
  await go("/slow");
  await choose("p");
  const began = Date.now();
  await press();
  assert.ok(Date.now() - began < 1500, `${Date.now() - began} ms`);
  assert.ok((await notes()).some((n) => n.text === "Slow icon page."));
});

test("a blank note opens while an email or number box has the cursor", async () => {
  await go("/boxes");
  await page.focus("#email");
  await press();
  await wait(300);
  await page.keyboard.type("note from an email box");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "note from an email box"));
});

test("an unfinished note keeps the cursor at the end, and stays on its own page", async () => {
  await go("/other");
  await press();
  await page.keyboard.type("buy milk");
  await wait(300);
  await page.keyboard.press("Escape");
  await go("/warm");
  await press();
  await wait(300);
  await page.keyboard.type("elsewhere");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "elsewhere" && n.url.endsWith("/warm")), JSON.stringify((await notes()).at(-1)));
  await go("/other");
  await press();
  await wait(300);
  await page.keyboard.type(" and eggs");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "buy milk and eggs" && n.url.endsWith("/other")), JSON.stringify((await notes()).at(-1)));
});

test("pressing the keys again does not wipe a note being typed", async () => {
  await go("/keys");
  await press();
  await page.keyboard.type("keep me");
  await press();
  await wait(300);
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text.endsWith("keep me")), JSON.stringify((await notes()).at(-1).text));
});

test("a typed note that is too long is not cut or lost", async () => {
  await go("/other");
  await press();
  await page.evaluate(() => 0);
  await page.keyboard.insertText("y".repeat(2100));
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok(!(await notes()).some((n) => n.text.startsWith("yyyy")));
  assert.equal(await page.locator("learn-notes").count(), 1);
  for (let i = 0; i < 100; i++) await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "y".repeat(2000)));
});

test("offers Save note on a line that ends in a break, and beside read-only code boxes", async () => {
  await go("/brs");
  await turn(true);
  await page.evaluate(() => { document.getElementById("ro").focus(); const p = document.querySelector("p"); const range = document.createRange(); range.setStart(p.firstChild, 0); range.setEnd(p, 2); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await page.dispatchEvent("body", "mouseup");
  await wait(400);
  assert.equal(await page.locator("learn-offer").count(), 1);
  await turn(false);
});

test("offers Save note for words picked in a read-only code box", async () => {
  await go("/brs");
  await turn(true);
  await page.evaluate(() => { const box = document.getElementById("ro"); box.focus(); box.setSelectionRange(0, 9); });
  const box = await page.locator("#ro").boundingBox();
  await page.evaluate(([x, y]) => dispatchEvent(new MouseEvent("mouseup", { clientX: x, clientY: y, bubbles: true })), [box.x + 20, box.y + 10]);
  await wait(400);
  assert.equal(await page.locator("learn-offer").count(), 1);
  await page.mouse.click(box.x + 20, box.y + 10 + 30);
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "code view"));
  await turn(false);
});

test("a long right-click highlight with emoji is saved up to a whole word", async () => {
  await go("/boxes");
  const picked = `${"word ".repeat(399)}abcd\u{1F600} tail`;
  await worker.evaluate(async (text) => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await handleCommand("save", tab, text); }, picked);
  await wait(600);
  const note = (await notes()).find((n) => n.url.endsWith("/boxes") && n.text.startsWith("word word"));
  assert.ok(note && note.text.endsWith("word"), note?.text.slice(-20));
});

test("right-click does not save what Margin refuses to read", async () => {
  await go("/fields");
  await page.focus("#secret");
  await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await handleCommand("save", tab, "hunter2"); });
  await wait(500);
  assert.ok(!JSON.stringify(await api.all()).includes("hunter2"));
});

const fullScreen = async (id) => {
  await go("/full");
  await page.evaluate((name) => (document.getElementById("go").dataset.of = name), id);
  await page.click("#go");
  await page.waitForFunction(() => document.fullscreenElement);
};

for (const id of ["figure", "image"]) {
  test(`a note can be written while a ${id} fills the screen`, async () => {
    await fullScreen(id);
    await press();
    await wait(700);
    await page.keyboard.type(`written over the ${id}`);
    await page.keyboard.press("Enter");
    await wait(700);
    assert.ok((await notes()).some((n) => n.text.endsWith(`written over the ${id}`)));
  });
}

test("writing a note leaves a whole-page full screen as it is", async () => {
  await go("/full");
  await page.evaluate(() => (document.getElementById("go").onclick = () => document.documentElement.requestFullscreen()));
  await page.click("#go");
  await page.waitForFunction(() => document.fullscreenElement);
  await press();
  await wait(700);
  await page.keyboard.type("written on the full page");
  await page.keyboard.press("Enter");
  await wait(700);
  assert.ok((await notes()).some((n) => n.text.endsWith("written on the full page")));
  assert.equal(await page.evaluate(() => document.fullscreenElement === document.documentElement), true);
  await page.evaluate(() => document.exitFullscreen());
});

test("no dead button shows while something fills the screen, and the keys still save", async () => {
  await fullScreen("figure");
  await turn(true);
  await wait(300);
  await page.locator("#inside").selectText();
  await page.evaluate(() => dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
  await wait(500);
  assert.equal(await page.locator("learn-offer").count(), 0);
  await press();
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "Words inside the figure."));
  await turn(false);
  await page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
});

test("never saves from a password box tucked inside a component", async () => {
  await go("/shadow-secret");
  await page.evaluate(() => { const field = document.getElementById("host").shadowRoot.getElementById("s"); field.focus(); field.select(); });
  const before = (await notes()).length;
  await press();
  await wait(500);
  assert.equal((await notes()).length, before);
});

test("a highlight full of spaces is saved quickly", async () => {
  await go("/code");
  await page.evaluate(() => { const p = document.getElementById("p"); p.textContent = `start${" ".repeat(60000)}end`; getSelection().selectAllChildren(p); });
  const began = Date.now();
  await press();
  assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms`);
});

test("saves a right-click highlight the page cannot report, as in a PDF", async () => {
  await go("/boxes");
  await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await handleCommand("save", tab, "words picked in a document viewer"); });
  await wait(500);
  assert.ok((await notes()).some((n) => n.text === "words picked in a document viewer"));
});

test("after a failed save the typing stays in the note", async () => {
  await go("/keys");
  await press();
  await page.keyboard.type("held");
  await app.stop();
  try {
    await page.keyboard.press("Enter");
    await wait(800);
    await page.evaluate(() => (window.keys = []));
    await page.keyboard.type("on");
    assert.deepEqual(await page.evaluate(() => window.keys), []);
    await page.keyboard.press("Escape");
  } finally {
    app = await start({ data, port: api.port, env: { MARGIN_EXTENSION_DIR: copy } });
  }
});

test("a new line stays where you left it after switching away and back", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  const [first] = [...(await notes())].sort((a, b) => b.createdAt - a.createdAt);
  await words.click();
  await words.evaluate((node) => { getSelection().selectAllChildren(node); getSelection().collapseToEnd(); });
  await page.keyboard.type(" typed");
  await page.keyboard.press("Enter");
  await wait(900);
  await page.evaluate(() => { document.hasFocus = () => false; dispatchEvent(new Event("blur")); });
  await wait(2200);
  await page.evaluate(() => { delete document.hasFocus; });
  await page.keyboard.type("PASTED");
  await wait(900);
  assert.equal((await notes()).find((n) => n.id === first.id).text, `${first.text} typed\nPASTED`);
});

test("keeps indented code lined up when the first line is picked too", async () => {
  await go("/indent");
  await choose("p");
  await press();
  assert.ok((await notes()).some((n) => n.text === "if a:\n    return a\nelse:\n    return b"));
});

test("coming back to an open blank note carries on at the end", async () => {
  await go("/fields");
  await press();
  await wait(200);
  await page.keyboard.type("keep this draft");
  await page.focus("#plain");
  await press();
  await wait(200);
  await page.keyboard.type(" and more");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "keep this draft and more"));
});

test("saved words do not come back in the next blank note when browser storage is slow", async () => {
  await worker.evaluate(() => chrome.storage.local.clear());
  await worker.evaluate(() => {
    const remove = chrome.storage.local.remove.bind(chrome.storage.local);
    chrome.storage.local.remove = async (keys) => {
      if (keys === "own") await new Promise((done) => setTimeout(done, 80));
      return remove(keys);
    };
    globalThis.quicken = () => { chrome.storage.local.remove = remove; };
  });
  await go("/other");
  await press();
  await wait(200);
  await page.keyboard.type("saved while storage was slow");
  await page.keyboard.press("Enter");
  await wait(4000);
  await worker.evaluate(() => globalThis.quicken());
  await press();
  await wait(300);
  await page.keyboard.type("the next one");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "the next one"));
});

test("clicking elsewhere saves a typed note", async () => {
  await go("/other");
  await press();
  await wait(200);
  await page.keyboard.type("saved by clicking away");
  await page.mouse.click(600, 600);
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "saved by clicking away"));
  await press();
  await wait(300);
  await page.keyboard.type("a fresh one");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.ok((await notes()).some((n) => n.text === "a fresh one"));
});

test("clicking elsewhere closes an empty note without saving", async () => {
  await go("/other");
  await press();
  await wait(600);
  const showing = () => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.localName === "learn-notes");
  assert.equal(await showing(), true);
  const total = (await notes()).length;
  await page.mouse.click(600, 600);
  await wait(300);
  assert.equal(await showing(), false);
  await page.keyboard.type("not in a note");
  await page.keyboard.press("Enter");
  await wait(600);
  assert.equal((await notes()).length, total);
});

test("clicking into an embedded frame saves a typed note", async () => {
  await go("/framed");
  await press();
  await wait(200);
  await page.keyboard.type("saved from beside a frame");
  const frame = await page.locator("iframe").boundingBox();
  await page.mouse.click(frame.x + 20, frame.y + 20);
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "saved from beside a frame"));
});

test("a right-click elsewhere leaves the note open", async () => {
  await go("/other");
  await press();
  await wait(200);
  const total = (await notes()).length;
  await page.keyboard.type("still writing");
  await page.mouse.click(600, 600, { button: "right" });
  await wait(500);
  assert.equal((await notes()).length, total);
  await page.keyboard.press("Escape");
});

test("never saves the dots of a password hidden inside a sealed component", async () => {
  await go("/closed-secret");
  await page.evaluate(() => window.pick());
  const total = (await notes()).length;
  await press();
  await wait(400);
  assert.equal((await notes()).length, total);
});

test("a right-click inside a frame saves the words that were clicked", async () => {
  await go("/other");
  await choose("p");
  await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await handleCommand("save", tab, "words inside the frame", true); });
  const texts = (await notes()).map((n) => n.text);
  assert.ok(texts.includes("words inside the frame"));
  assert.ok(!texts.includes("Other page."));
});

const drag = async (box, held) => {
  const y = box.y + box.height / 2;
  if (held) await page.keyboard.down("Meta");
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 8 });
  await page.mouse.up();
  if (held) await page.keyboard.up("Meta");
  await wait(800);
};
const saved = async (words) => (await notes()).some((n) => n.text.includes(words));

test("highlighting without Command saves nothing, and a Command click does not either", async () => {
  await go("/hold");
  const total = (await notes()).length;
  const box = await page.locator("#p").boundingBox();
  await drag(box, false);
  await page.keyboard.down("Meta");
  await page.mouse.click(600, 600);
  await page.keyboard.up("Meta");
  await wait(500);
  assert.equal((await notes()).length, total);
});

const inPage = () => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.localName === "learn-notes");

test("copying with Command C before letting go of the mouse saves nothing", async () => {
  await go("/hold");
  const box = await page.locator("#p").boundingBox();
  const y = box.y + box.height / 2;
  const before = (await notes()).length;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 5 });
  await page.keyboard.down("Meta");
  await page.keyboard.press("c");
  await page.mouse.up();
  await page.keyboard.up("Meta");
  await wait(900);
  assert.equal(await page.evaluate(() => String(getSelection()).includes("command key")), true);
  assert.equal((await notes()).length, before);
});

test("holding Command while highlighting saves straight away, leaving nothing on the page", async () => {
  await go("/hold");
  await drag(await page.locator("#p").boundingBox(), true);
  assert.ok(await saved("command key over these words"));
  assert.equal(await inPage(), false);
  const total = (await notes()).length;
  await page.keyboard.type("not a note");
  await page.keyboard.press("Enter");
  await wait(500);
  assert.equal((await notes()).length, total);
});

test("a Command highlight leaves an unfinished note on that page alone", async () => {
  await go("/hold");
  await press();
  await wait(200);
  await page.keyboard.type("half a thought");
  await page.keyboard.press("Escape");
  await wait(300);
  await page.evaluate(() => { document.getElementById("p").textContent = "Saved beside a draft."; });
  await drag(await page.locator("#p").boundingBox(), true);
  assert.ok(await saved("Saved beside a draft."));
  await page.evaluate(() => getSelection().removeAllRanges());
  await press();
  await wait(300);
  await page.keyboard.press("Enter");
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "half a thought"));
});

test("holding Command while highlighting inside an embedded frame saves it", async () => {
  await go("/hold");
  await drag(await page.frameLocator("iframe").locator("#q").boundingBox(), true);
  assert.ok(await saved("live inside a frame"));
});

test("hidden words and private boxes never end up in a note", async () => {
  const hidden = ["opacity:0", "font-size:0", "color:transparent", "position:absolute;left:-9999px", "position:absolute;width:1px;height:1px;overflow:hidden", "display:none", "visibility:hidden"];
  const boxes = ['type="text" autocomplete="current-password"', 'type="text" autocomplete="one-time-code"', 'type="text" autocomplete="cc-number"', 'type="text" name="password"', 'type="text" style="opacity:0"', 'type="password"'];
  const cases = [
    ...hidden.map((style) => [`<div id="box">Shown start <span style="${style}">SECRET</span> shown end.</div>`, false]),
    ...boxes.map((kind) => [`<input id="box" ${kind} value="SECRET">`, true]),
    ['<input id="box" type="password" value="SECRET"><button onclick="box.type=\'text\'">Show</button>', true, true],
  ];
  for (const [index, [body, boxed, revealed]] of cases.entries()) {
    const path = `/private${index}`;
    pages[path] = html(body);
    await go(path);
    if (revealed) {
      await press();
      await page.focus("#box");
      await page.click("button");
    }
    if (boxed) await page.evaluate(() => { const box = document.getElementById("box"); box.focus(); box.select(); });
    else await choose("box");
    await press();
    await wait(200);
    const saved = (await notes()).filter((note) => note.url === `${origin}${path}`).map((note) => note.text.replace(/\s+/g, " "));
    assert.ok(saved.every((text) => !text.includes("SECRET")), `${body} saved ${saved}`);
    if (!boxed) assert.deepEqual(saved, ["Shown start shown end."], body);
    await page.keyboard.press("Escape");
  }
  pages["/shown"] = html('<div id="box" style="color:#222">Plain words <span style="display:contents">in a wrapper</span> and <b style="background:linear-gradient(red,blue);-webkit-background-clip:text;color:transparent">painted letters</b>.</div>');
  await go("/shown");
  await choose("box");
  await press();
  await wait(200);
  assert.ok((await notes()).some((note) => note.text === "Plain words in a wrapper and painted letters."));
});

test("holding Command over a password saves nothing", async () => {
  await go("/hold");
  const total = (await notes()).length;
  await drag(await page.locator("#secret").boundingBox(), true);
  assert.equal((await notes()).length, total);
});

const command = async (work) => { await page.keyboard.down("Meta"); await work(); await page.keyboard.up("Meta"); await wait(900); };

test("a Command triple click saves the sentence once", async () => {
  await go("/hold");
  await page.evaluate(() => { document.getElementById("p").textContent = "Thrice clicked sentence here."; });
  const total = (await notes()).length;
  const box = await page.locator("#p").boundingBox();
  await command(() => page.mouse.click(box.x + 20, box.y + box.height / 2, { clickCount: 3, delay: 20 }));
  assert.deepEqual((await notes()).slice(total).map((n) => n.text), ["Thrice clicked sentence here."]);
});

test("a Command gesture that highlights nothing leaves an old highlight alone", async () => {
  await go("/gestures");
  await choose("p");
  const total = (await notes()).length;
  for (const id of ["canvas", "plain"]) {
    const box = await page.locator(`#${id}`).boundingBox();
    await command(async () => { await drag({ ...box, height: box.height }, false); });
  }
  await command(async () => page.mouse.dblclick(...(await page.locator("#go").boundingBox().then((b) => [b.x + 10, b.y + 5]))));
  assert.equal((await notes()).length, total);
});

test("Command highlighting in a textarea saves, and indented code in a frame stays lined up", async () => {
  await go("/gestures");
  await drag(await page.locator("#area").boundingBox(), true);
  assert.ok(await saved("area words to keep"));
  const frame = page.frameLocator("iframe");
  await frame.locator("pre").evaluate((n) => { window.picked = n; });
  const box = await frame.locator("pre").boundingBox();
  await command(async () => {
    await page.mouse.move(box.x + 1, box.y + 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 1, box.y + box.height - 2, { steps: 8 });
    await page.mouse.up();
  });
  assert.ok((await notes()).some((n) => n.text === "def f():\n    return 1"), JSON.stringify((await notes()).at(-1)));
});

test("a frame taking focus by itself does not finish a note", async () => {
  await go("/framed");
  await page.mouse.move(600, 100);
  await press();
  await wait(300);
  await page.keyboard.type("half a sent");
  await page.evaluate(() => document.querySelector("iframe").focus());
  await wait(500);
  assert.ok(!(await saved("half a sent")));
});

test("a blank note opens after clicking inside a frame", async () => {
  await go("/framed");
  const box = await page.locator("iframe").boundingBox();
  await page.mouse.click(box.x + 30, box.y + 30);
  await press();
  await wait(300);
  await page.keyboard.type("written after the frame");
  await page.keyboard.press("Enter");
  await wait(700);
  assert.ok(await saved("written after the frame"));
});

test("reaching a tab twice does not make Command highlighting save twice", async () => {
  await go("/hold");
  await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await reach(tab); await reach(tab); });
  await page.evaluate(() => { document.getElementById("p").textContent = "Only one of these."; });
  const total = (await notes()).length;
  await drag(await page.locator("#p").boundingBox(), true);
  assert.deepEqual((await notes()).slice(total).map((n) => n.text), ["Only one of these."]);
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

test("select all and delete work from the keyboard and the buttons", async () => {
  await openWindow();
  const before = await notes();
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await wait(600);
  assert.equal((await notes()).length, 0);
  for (const note of before) await api.add(note.text, note.url);
  await openWindow();
  await page.locator("#notes .delete").first().click();
  await wait(600);
  assert.equal((await notes()).length, before.length - 1);
  assert.equal(await page.getByRole("button", { name: /Deleted|Undo|Restore/ }).count(), 0);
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

test("deleting never takes notes that a search has hidden", async () => {
  await openWindow();
  const total = (await notes()).length;
  await page.click("#all");
  await page.fill("#find", "own thought");
  await page.locator("h1").click();
  await page.keyboard.press("Backspace");
  await wait(600);
  assert.equal((await notes()).length, total);
  await page.fill("#find", "");
  await page.focus("#find");
  await page.keyboard.press("Backspace");
  await wait(600);
  assert.equal((await notes()).length, total);
});

test("words changed elsewhere show after the page loses focus, and are not overwritten", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  const [first] = [...(await notes())].sort((a, b) => b.createdAt - a.createdAt);
  await words.click();
  await page.keyboard.press("End");
  await page.evaluate(() => { document.hasFocus = () => false; dispatchEvent(new Event("blur")); });
  await api.call("/api/notes/update", { id: first.id, text: "changed somewhere else" });
  await wait(2200);
  assert.equal(await words.textContent(), "changed somewhere else");
});

test("an emptied note stays empty while you are away copying new words", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  await words.evaluate((node) => { node.focus(); node.textContent = ""; node.dispatchEvent(new Event("input")); document.hasFocus = () => false; node.dispatchEvent(new FocusEvent("blur")); });
  await wait(1800);
  assert.equal(await words.textContent(), "");
  assert.ok(await words.evaluate((node) => document.activeElement === node));
});

test("an emptied note you left still takes newer words", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  const [first] = [...(await notes())].sort((a, b) => b.createdAt - a.createdAt);
  await words.evaluate((node) => { node.focus(); node.textContent = ""; node.dispatchEvent(new Event("input")); document.hasFocus = () => false; node.dispatchEvent(new FocusEvent("blur")); });
  await api.call("/api/notes/update", { id: first.id, text: "written while you were away" });
  await wait(2200);
  assert.equal(await words.textContent(), "written while you were away");
});

test("an emptied note comes back with its words after reopening", async () => {
  await openWindow();
  const words = page.locator("#notes .words").first();
  const before = await words.textContent();
  await words.evaluate((node) => { node.focus(); node.textContent = ""; node.dispatchEvent(new Event("input")); });
  await openWindow();
  assert.equal(await page.locator("#notes .words").first().textContent(), before);
});

test("an old unsaved draft never replaces newer words", async () => {
  await openWindow();
  const [first] = [...(await notes())].sort((a, b) => b.createdAt - a.createdAt);
  await page.route("**/api/notes/update", (route) => route.abort());
  await page.locator("#notes .words").first().evaluate((node) => { node.focus(); node.textContent = "draft that failed"; node.dispatchEvent(new Event("input")); });
  await wait(800);
  await page.unroute("**/api/notes/update");
  await page.goto("about:blank");
  await page.route("**/api/notes/update", (route) => route.abort());
  await api.call("/api/notes/update", { id: first.id, text: "newer words" });
  await page.unroute("**/api/notes/update");
  await openWindow();
  await wait(1200);
  assert.equal((await notes()).find((n) => n.id === first.id).text, "newer words");
});

test("every paper keeps its delete button clickable", async () => {
  await openWindow();
  const blocked = await page.evaluate(() => {
    const out = [];
    const holder = document.getElementById("notes");
    for (const [, list] of learnTypes.families) {
      for (const [slug] of list) {
        const sheet = learnPaper.build({ text: "words", url: "https://example.com" }, slug).sheet;
        const button = Object.assign(document.createElement("button"), { className: "delete", textContent: "\u2715" });
        sheet.append(button);
        holder.prepend(sheet);
        sheet.scrollIntoView({ block: "center" });
        button.style.opacity = "1";
        const box = button.getBoundingClientRect();
        if (document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== button) out.push(slug);
        sheet.remove();
      }
    }
    return out;
  });
  assert.deepEqual(blocked, []);
});

const noteScreen = async (words) => {
  await page.goto(`${app.address}/note`);
  const made = (await api.add(words, "https://toss.example/a")).note;
  await page.evaluate((note) => window.show([note]), made);
  return made;
};
const has = async (id) => (await notes()).some((n) => n.id === id);

test("note text that looks like code is shown as plain words and never runs", async () => {
  const words = '<img src=x onerror="window.ran=true"><script>window.ran=true</script>';
  await noteScreen(words);
  await wait(500);
  assert.equal(await page.locator("#stage .words").textContent(), words);
  assert.equal(await page.locator("#stage .words *").count(), 0);
  await openWindow();
  assert.equal(await page.locator("#notes .words", { hasText: "onerror" }).textContent(), words);
  assert.equal(await page.locator("#notes .words *").count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.ran)), false);
});

test("the cross crumples a desktop note, then deletes it", async () => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const made = await noteScreen("crumple me");
  await page.click("#stage .delete");
  await wait(200);
  assert.equal(await page.locator(".creases").count(), 1);
  assert.ok(await has(made.id));
  await wait(900);
  assert.ok(!(await has(made.id)));
});

test("with reduced motion the cross deletes at once", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const made = await noteScreen("no animation please");
  await page.click("#stage .delete");
  await wait(400);
  assert.ok(!(await has(made.id)));
  await page.emulateMedia({ reducedMotion: null });
});

test("a note comes back whole if it cannot be deleted", async () => {
  const made = await noteScreen("cannot delete me");
  await api.call("/api/sites/customize", { site: "toss.example", style: "luggage" });
  await page.evaluate((note) => window.show([note]), (await notes()).find((n) => n.id === made.id));
  const shape = () => page.locator("#stage .paper:not(.under)").evaluate((n) => getComputedStyle(n).clipPath + getComputedStyle(n).opacity);
  const whole = await shape();
  await page.route("**/api/notes/delete", (route) => route.abort());
  await page.click("#stage .delete");
  await wait(1900);
  assert.ok(await has(made.id));
  assert.equal(await page.locator(".creases").count(), 0);
  assert.equal(await shape(), whole);
  assert.ok(await page.locator("#stage .delete").isEnabled());
  await page.unroute("**/api/notes/delete");
  await page.locator("#stage .words").fill("typed after the failed delete");
  await page.evaluate(() => window.flush());
  assert.equal((await notes()).find((n) => n.id === made.id).text, "typed after the failed delete");
});

test("setup and settings read well in a browser and fit a narrow window", async () => {
  await openWindow("/notes?tab=setup");
  assert.equal(await page.locator("#tab-setup:visible").count(), 1);
  assert.equal(await page.locator("#folder:visible").count(), 0);
  await page.getByRole("button", { name: "Settings" }).click();
  assert.equal(await page.locator("#size:visible").count(), 0);
  await page.setViewportSize({ width: 480, height: 700 });
  for (const name of [/^Notes/, "Setup", "Settings"]) {
    await page.getByRole("button", { name }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(name));
  }
  await page.setViewportSize({ width: 1000, height: 720 });
});

test("holding Command and double-clicking a blank spot opens an empty note, and nowhere else", async () => {
  const writing = () => page.evaluate(() => Boolean(document.querySelector("learn-notes")));
  const twice = async (x, y) => {
    await page.keyboard.down("Meta");
    await page.mouse.click(x, y);
    await page.mouse.click(x, y, { clickCount: 2 });
    await page.keyboard.up("Meta");
    await wait(900);
  };
  await go("/blank");
  const before = (await notes()).length;
  for (const id of ["link", "button", "field"]) {
    const box = await page.locator(`#${id}`).boundingBox();
    await twice(box.x + box.width / 2, box.y + box.height / 2);
    await go("/blank");
    assert.equal(await writing(), false, id);
  }
  assert.equal((await notes()).length, before);
  const word = await page.locator("#word").boundingBox();
  await twice(word.x + word.width / 2, word.y + word.height / 2);
  assert.ok((await notes()).some((n) => n.text.trim() === "Sentinel" && n.url === `${origin}/blank`));
  await go("/blank");
  const saved = (await notes()).length;
  await page.mouse.click(700, 400);
  await wait(300);
  assert.equal(await writing(), false);
  await twice(700, 400);
  assert.equal(await writing(), true);
  assert.equal((await notes()).length, saved);
  const shape = await (await fetch(`${app.address}/api/style?url=${encodeURIComponent(origin)}`, { headers: { "x-learn": "1" } })).json();
  assert.deepEqual([shape.size, shape.compact], [1, false]);
  await page.keyboard.type("from a double click");
  await page.keyboard.press("Enter");
  await wait(700);
  assert.ok((await notes()).some((n) => n.text === "from a double click" && n.url === `${origin}/blank`));
  await go("/blank");
  await twice(word.x + 600, word.y + word.height / 2);
  assert.equal(await writing(), true, "beside a line of text");
  assert.equal((await notes()).length, saved + 1);
  await page.keyboard.press("Escape");
});

test("holding Command, a highlight that starts on a link is saved and the link stays put", async () => {
  await go("/links");
  const box = await page.locator("#a").boundingBox();
  const y = box.y + box.height / 2;
  const pages = context.pages().length;
  await page.keyboard.down("Meta");
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  await page.mouse.move(box.x + box.width - 1, y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Meta");
  await wait(1200);
  assert.ok((await notes()).some((n) => n.url === `${origin}/links` && n.text.includes("inside a link")));
  assert.equal(page.url(), `${origin}/links`);
  assert.equal(context.pages().length, pages);
  assert.equal(await page.evaluate(() => Boolean(window.clicked)), false);
  await page.evaluate(() => getSelection().removeAllRanges());
  const opened = context.waitForEvent("page", { timeout: 5000 });
  await page.locator("#a").click({ modifiers: ["Meta"] });
  await (await opened).close();
  assert.equal(await page.evaluate(() => Boolean(window.clicked)), true);
});

test("old notes look faded in the Margin window, show in full under the pointer, and a click starts a new week", async () => {
  const week = 600_000;
  const kept = folder();
  const note = (id, age) => ({ id, text: `${id} words`, url: `${origin}/other`, createdAt: 1, touched: Date.now() - age });
  writeFileSync(join(kept, "notes.json"), JSON.stringify({ version: 1, notes: [note("new", 0), note("old", week / 2)] }));
  const other = await start({ data: kept, env: { MARGIN_TEST_DIR: kept, MARGIN_TEST_WEEK: String(week) } });
  try {
    await page.goto(`${other.address}/notes`);
    const sheet = (id) => page.locator("#notes .paper", { hasText: `${id} words` });
    const strength = (id) => sheet(id).evaluate((paper) => Number(getComputedStyle(paper).opacity));
    const settles = async (id, expected) => {
      for (let tries = 0; tries < 40 && Math.abs((await strength(id)) - expected) >= 0.01; tries++) await wait(100);
      assert.ok(Math.abs((await strength(id)) - expected) < 0.01, `${id} is ${await strength(id)}, not ${expected}`);
    };
    const touched = () => JSON.parse(readFileSync(join(kept, "notes.json"), "utf8")).notes.find((n) => n.id === "old").touched;
    await page.mouse.move(0, 0);
    await settles("new", 1);
    await settles("old", 0.675);
    const before = touched();
    await sheet("old").hover();
    await settles("old", 1);
    await sheet("old").click({ modifiers: ["Meta"], position: { x: 8, y: 100 } });
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.mouse.move(0, 0);
    await settles("old", 0.675);
    assert.equal(touched(), before);
    await sheet("old").click({ position: { x: 8, y: 100 } });
    await page.mouse.move(0, 0);
    await settles("old", 1);
    assert.ok(touched() > before);
  } finally {
    await page.goto("about:blank");
    await other.stop();
    remove(kept);
  }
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
