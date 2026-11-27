// Drives the Firefox build in the real Zen browser, with a throwaway profile and the
// real keyboard shortcuts. Your own Zen profile and windows are not used.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { launch } from "./bidi.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const shots = join(root, "test-output");
mkdirSync(shots, { recursive: true });
const PORT = 4789;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), "learn-zen-"));
const saved = () => JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// A copy of the real build, pointed at the test service, with a blank page the test can run code in.
const sources = mkdtempSync(join(tmpdir(), "learn-zen-src-"));
cpSync(join(root, "extension"), sources, { recursive: true });
const extension = mkdtempSync(join(tmpdir(), "learn-zen-ext-"));
const build = () => execFileSync("node", [join(sources, "build-firefox.mjs"), extension], { stdio: "ignore" });
const rewrite = (file, from, to, folder = sources) => {
  const source = readFileSync(join(folder, file), "utf8");
  if (!source.includes(from)) throw new Error(`${file} no longer contains ${from}`);
  writeFileSync(join(folder, file), source.replace(from, to));
};
rewrite("background.js", "http://127.0.0.1:4777", BASE);
rewrite("content.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
rewrite("offer.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
build();
// A blank page the test can run extension code in.
const addHook = () => rewrite("manifest.json", '"background.js"', '"background.js", "hook.js"', extension);
addHook();

writeFileSync(join(extension, "hook.js"), '(globalThis.browser ?? chrome).tabs.create({ url: "hook.html", active: false });\n');
writeFileSync(join(extension, "hook.html"), '<!doctype html><meta charset="utf-8"><title>test hook</title>\n');

const watched = { moz: extension, chrome: extension };
const server = await startServer({ port: PORT, dataDir, ai: fakeAi(500), extensionDirs: watched });
const api = (path, body) =>
  fetch(BASE + path, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }) }).then((r) => r.json());
const state = () => api("/api/state");
const calm = async () => {
  for (let i = 0; i < 3 && (await state()).view.kind !== "rest"; i++) await api("/api/action", { type: "dismiss" });
};
const zen = await launch({ port: 9557, id: "learn@local.mock", uuid: "99999999-2222-4333-8444-555555555555" });

const results = [];
async function step(name, run) {
  try {
    results.push(["PASS", name, (await run()) ?? ""]);
  } catch (error) {
    const view = (await state().catch(() => null))?.view;
    results.push(["FAIL", name, `${error.message.split("\n")[0]} | view ${JSON.stringify(view)}`]);
    await calm().catch(() => {});
  }
}
const expect = (ok, message) => { if (!ok) throw new Error(message); };
async function until(check, message, timeout = 9000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(150);
  }
  throw new Error(`${message} (last: ${JSON.stringify(last)})`);
}

const run = async (context, expression) => {
  const reply = await zen.send("script.evaluate", { expression, target: { context }, awaitPromise: true });
  if (reply.type === "exception") throw new Error(reply.exceptionDetails.text);
  return reply.result.value;
};
const contexts = async (scope) => (await zen.send("browsingContext.getTree", scope ? { "moz:scope": scope } : {})).contexts;
const windowContext = async () => (await contexts("chrome")).find((c) => c.url.includes("browser.xhtml")).context;
// The blank test page counts once the extension's own functions exist in it.
const hook = async () =>
  until(async () => {
    const found = (await contexts()).find((c) => c.url.endsWith("/hook.html"));
    return found && (await run(found.context, "typeof browser")) === "object" && found.context;
  }, "no hook page");
const ext = async (expression) => run(await hook(), expression);

const KEYS = { Alt: "", Shift: "", Enter: "", Escape: "", Tab: "\uE004" };
async function press(...names) {
  const values = names.map((n) => KEYS[n] ?? n);
  const actions = [...values.map((value) => ({ type: "keyDown", value })), ...[...values].reverse().map((value) => ({ type: "keyUp", value }))];
  await zen.send("input.performActions", { context: await windowContext(), actions: [{ type: "key", id: "keyboard", actions }] });
}

const web = (await zen.send("browsingContext.create", { type: "tab" })).context;
const focusPage = async () => run(await windowContext(), "window.focus(), gBrowser.selectedBrowser.focus(), true");
const go = async (url, context = web) => {
  await zen.send("browsingContext.navigate", { context, url, wait: "complete" });
  await zen.send("browsingContext.activate", { context });
  await ext(`browser.tabs.query({}).then(tabs => { const tab = tabs.find(t => t.url === ${JSON.stringify(url)}); return tab ? browser.tabs.update(tab.id, { active: true }).then(() => true) : false; })`);
  await focusPage();
  await sleep(300);
};
const page = (expression, context = web) => run(context, expression);
const toast = (context = web) => page('document.querySelector("learn-notes")?.shadowRoot?.querySelector(".toast")?.textContent ?? ""', context);
const toastIs = (pattern) => until(async () => pattern.test(await toast()), `note did not show ${pattern}`);
const SHOWN = 'document.querySelector("learn-notes")?.shadowRoot?.querySelector(".card")';
const cardText = () => page(`${SHOWN}?.textContent ?? ""`);
// Waits for the card with its green check, then clicks the check with the real mouse.
const approve = async () => {
  await until(() => page(`Boolean(${SHOWN}?.querySelector(".check"))`), "no card with a check");
  await sleep(500);
  const [x, y] = JSON.parse(await page(`(() => { const b = ${SHOWN}.querySelector(".check").getBoundingClientRect(); return JSON.stringify([Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]); })()`));
  const count = (await state()).count;
  await zen.send("input.performActions", { context: web, actions: [{ type: "pointer", id: "mouse", actions: [{ type: "pointerMove", x, y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }] });
  await until(async () => (await state()).count === count + 1, "not added");
  await until(() => page(`!${SHOWN}`), "card stayed on the page");
  expect(await page('!document.querySelector("learn-notes")?.shadowRoot?.querySelector(".deck")'), "a deck showed on the page");
};
const select = (phrase) =>
  page(`(() => { for (const el of document.querySelectorAll("article p, article h2")) { const node = [...el.childNodes].find(n => n.nodeType === 3 && n.data.includes(${JSON.stringify(phrase)}));
    if (!node) continue; const r = document.createRange(); r.setStart(node, node.data.indexOf(${JSON.stringify(phrase)})); r.setEnd(node, node.data.indexOf(${JSON.stringify(phrase)}) + ${phrase.length});
    getSelection().removeAllRanges(); getSelection().addRange(r); el.scrollIntoView({ block: "center" }); return true; } throw new Error("text not found"); })()`);
const picture = async (context, name) => {
  const { data } = await zen.send("browsingContext.captureScreenshot", { context });
  writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
};
// Pins Learn's button and clicks it.
const toggle = async () => {
  const chrome = await windowContext();
  await run(chrome, 'CustomizableUI.addWidgetToArea("learn_local_mock-browser-action", "nav-bar"), true');
  await sleep(800);
  const [x, y] = JSON.parse(await run(chrome, `(() => { const r = document.getElementById("learn_local_mock-BAP").getBoundingClientRect(); return JSON.stringify([Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]); })()`));
  await zen.send("input.performActions", { context: chrome, actions: [{ type: "pointer", id: "mouse", actions: [{ type: "pointerMove", x, y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }] });
  await sleep(1200);
};
const OFFER = 'document.querySelector("learn-offer")?.shadowRoot?.querySelector("button")';
const nothing = () => page('!document.querySelector("learn-notes, learn-offer")');
// Highlights the start of a paragraph and ends it the way a mouse does.
const highlight = (words) =>
  page(`(() => { const p = [...document.querySelectorAll("article p")].find(e => e.textContent.includes(${JSON.stringify(words)})); getSelection().removeAllRanges(); const r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 12); getSelection().addRange(r); p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); return true; })()`);

try {
  await zen.send("webExtension.install", { extensionData: { type: "path", path: extension } });

  await step("installs in Zen and registers the shortcut", async () => {
    const commands = await ext("browser.commands.getAll().then(c => c.map(x => x.name + '=' + x.shortcut).join(' '))");
    expect(/save=Alt\+S/.test(commands) && !/explore|recall/.test(commands), commands);
    return `${commands} | ${(await run(await hook(), "navigator.userAgent")).replace(/.*\) /, "")}`;
  });

  await step("off by default: nothing on the page, even after highlighting", async () => {
    await go(`${BASE}/demo`);
    await highlight("When two tools");
    await sleep(1200);
    expect(await nothing(), "Learn is on without a click");
  });

  await step("the toolbar button turns this tab on, with a note and the Save card button", async () => {
    await toggle();
    await toastIs(/Learn is on for this tab/);
    await highlight("When two tools");
    await until(() => page(`Boolean(${OFFER})`), "no Save card button");
  });

  await step("Learn adds no font to the page and asks for Avenir Next", async () => {
    const found = await page(`JSON.stringify([document.fonts.size, getComputedStyle(${OFFER}).fontFamily])`);
    const [added, family] = JSON.parse(found);
    expect(added === 0 && /Avenir Next/.test(family), found);
  });

  await step("Alt+S saves the highlight with the text around it", async () => {
    await calm();
    await select("context window");
    await press("Alt", "s");
    await until(() => saved().cards.some((c) => c.source.highlight === "context window" && /room for the next step/.test(c.answer)), "not saved");
    await until(async () => /room for the next step/.test(await cardText()), "card not shown");
    await sleep(500);
    await picture(web, "zen-card-with-check");
    await approve();
  });

  await step("right-clicking a highlight offers Save to Learn, and it saves", async () => {
    await calm();
    await select("teammate");
    await sleep(900);
    const [x, y] = JSON.parse(await page('(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return JSON.stringify([Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]); })()'));
    await zen.send("input.performActions", { context: web, actions: [{ type: "pointer", id: "mouse", actions: [{ type: "pointerMove", x, y }, { type: "pointerDown", button: 2 }, { type: "pointerUp", button: 2 }] }] });
    await sleep(900);
    const chrome = await windowContext();
    const items = await run(chrome, `(() => { const menu = document.getElementById("contentAreaContextMenu");
      const mine = [...menu.children].filter((i) => /Learn/.test(i.label ?? "") && !i.hidden);
      const found = JSON.stringify({ open: menu.state, items: mine.map((i) => i.localName + ":" + i.label) });
      const save = mine.find((i) => i.localName === "menuitem" && i.label === "Save to Learn");
      if (save) menu.activateItem(save); else menu.hidePopup();
      return found; })()`);
    await until(() => saved().cards.some((c) => c.source.highlight === "teammate"), `menu showed ${items}`);
    await approve();
    return items;
  });

  await step("dragging across words on another site shows Save card, and clicking it saves", async () => {
    await calm();
    await go(`http://localhost:${PORT}/demo`);
    const [x1, y1, x2] = JSON.parse(await page(`(() => { const p = [...document.querySelectorAll("article p")].find(e => e.textContent.includes("Larger systems")); p.scrollIntoView({ block: "center" }); const r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 24); const b = r.getBoundingClientRect(); getSelection().removeAllRanges(); return JSON.stringify([Math.round(b.left + 1), Math.round(b.top + b.height / 2), Math.round(b.right)]); })()`));
    const mouse = (actions) => zen.send("input.performActions", { context: web, actions: [{ type: "pointer", id: "mouse", actions }] });
    const button = 'document.querySelector("learn-offer")?.shadowRoot?.querySelector("button")';
    expect(!(await page(`Boolean(${button})`)), "button showed before anything was highlighted");
    await mouse([{ type: "pointerMove", x: x1, y: y1 }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: x2, y: y1, duration: 250 }, { type: "pointerUp", button: 0 }]);
    await until(() => page(`Boolean(${button})`), "no Save card button");
    const picked = await page("getSelection().toString()");
    await picture(web, "zen-save-button");
    const count = saved().cards.length;
    await sleep(900);
    expect(saved().cards.length === count, "highlighting alone saved a card");
    const [bx, by] = JSON.parse(await page(`(() => { const b = ${button}.getBoundingClientRect(); return JSON.stringify([Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]); })()`));
    await mouse([{ type: "pointerMove", x: bx, y: by }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await until(() => saved().cards.some((c) => c.source.highlight === picked.trim()), `"${picked}" not saved`);
    await approve();
    expect(!(await page(`Boolean(${button})`)), "button stayed after saving");
    await calm();
    await go(`${BASE}/demo`);
    return `highlighted "${picked.trim()}"`;
  });

  await step("the button beside a highlight is Save card alone, real keys type on the card, and Escape closes it", async () => {
    await calm();
    await go(`${BASE}/demo`);
    const [x1, y, x2] = JSON.parse(await page(`(() => { const p = [...document.querySelectorAll("article p")].find(e => e.textContent.includes("Descriptions help")); p.scrollIntoView({ block: "center" }); const r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 17); const b = r.getBoundingClientRect(); getSelection().removeAllRanges(); return JSON.stringify([Math.round(b.left + 1), Math.round(b.top + b.height / 2), Math.round(b.right)]); })()`));
    const mouse = (actions) => zen.send("input.performActions", { context: web, actions: [{ type: "pointer", id: "mouse", actions }] });
    const click = async (element) => {
      const [x, y] = JSON.parse(await page(`(() => { const b = ${element}.getBoundingClientRect(); return JSON.stringify([Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]); })()`));
      await mouse([{ type: "pointerMove", x, y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    };
    await mouse([{ type: "pointerMove", x: x1, y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: x2, y, duration: 250 }, { type: "pointerUp", button: 0 }]);
    await until(() => page(`Boolean(${OFFER})`), "no Save card button");
    const labels = await page('[...document.querySelector("learn-offer").shadowRoot.querySelectorAll("button")].map(b => b.textContent).join("|")');
    expect(labels === "Save card", `buttons: ${labels}`);
    await page('(window.keys = [], document.addEventListener("keydown", (e) => window.keys.push(e.key)), true)');
    await click(OFFER);
    await until(() => page(`Boolean(${SHOWN}?.querySelector(".check"))`), "no card");
    await sleep(500);
    const answer = `${SHOWN}.querySelector(".answer")`;
    await click(answer);
    const type = (values) => zen.send("input.performActions", { context: web, actions: [{ type: "key", id: "keyboard", actions: values.flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]) }] });
    await type([..."say when"]);
    await until(() => saved().cards.some((c) => c.answer.includes("say when")), "typed words not saved");
    await picture(web, "zen-card-typed");
    expect((await page("window.keys.length")) === 0, `the page heard ${await page("window.keys.join()")}`);
    await type([KEYS.Escape, KEYS.Escape]);
    await until(() => page(`!${SHOWN}`), "Escape did not close the card");
  });

  await step("changed extension files are picked up when Learn is switched on", async () => {
    await go(`${BASE}/demo`);
    // Off first, because the files are only looked at while no tab is on.
    await toggle();
    await until(nothing, "Learn did not switch off");
    // The same two steps as a real change: edit the source, then build.
    rewrite("offer.js", 'createElement("i"), "Save card")', 'createElement("i"), "Save this card")');
    build();
    addHook();
    await sleep(1500);
    await page("(window.stayed = true)");
    const started = Date.now();
    await toggle();
    await until(async () => {
      await highlight("When two tools");
      await sleep(300);
      return (await page(`${OFFER}?.textContent ?? ""`)) === "Save this card";
    }, "the new version did not appear", 25_000);
    expect(await page("window.stayed === true"), "the page was reloaded");
    await page("(getSelection().removeAllRanges(), true)");
    return `new version live in ${((Date.now() - started) / 1000).toFixed(1)}s`;
  });

  await step("Alt+S with nothing highlighted opens a blank card, and Tab and Enter add the typed words", async () => {
    await calm();
    await page("getSelection().removeAllRanges()");
    await focusPage();
    const count = saved().cards.length;
    await press("Alt", "s");
    await until(() => page(`Boolean(${SHOWN}?.querySelector(".question"))`), "no blank card");
    await sleep(500);
    const empty = await page(`[...${SHOWN}.querySelectorAll("[role=textbox]")].map(f => f.ariaLabel + "=" + f.textContent).join("|")`);
    expect(empty === "Question=|Answer=", empty);
    const keys = [..."what is mine", KEYS.Tab, ..."these words", KEYS.Enter];
    await zen.send("input.performActions", { context: web, actions: [{ type: "key", id: "keyboard", actions: keys.flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]) }] });
    await until(() => saved().cards.length === count + 1, "not added");
    const made = saved().cards.at(-1);
    expect(made.question === "what is mine" && made.answer === "these words" && !made.pending && made.source.url === `${BASE}/demo`, JSON.stringify(made));
    await until(() => page(`!${SHOWN}`), "card stayed on the page");
    await picture(web, "zen-blank-card-added");
  });

  await step("a page that cannot be read gets a warning on the icon, not a crash", async () => {
    await ext("browser.tabs.getCurrent().then(t => browser.tabs.update(t.id, { active: true })).then(() => true)");
    await press("Alt", "s");
    await until(async () => (await ext("browser.tabs.query({}).then(async t => (await Promise.all(t.map(x => browser.action.getBadgeText({ tabId: x.id })))).join(''))")).includes("!"), "no warning");
    await go("about:blank");
  });

  await step("a private field is never read", async () => {
    await go(`${BASE}/demo`);
    await page('(() => { document.body.innerHTML = "<input type=password value=hunter2secret>"; const i = document.querySelector("input"); i.focus(); i.select(); return true; })()');
    await sleep(1200);
    const count = saved().cards.length;
    // With the cursor in a box, Zen types the key instead of running the shortcut.
    await press("Alt", "s");
    await sleep(2000);
    const typedInstead = (await page('document.querySelector("input").value')) !== "hunter2secret";
    // Even if the shortcut does run, the page script refuses to read the field.
    await page('(() => { const i = document.querySelector("input"); i.value = "hunter2secret"; i.focus(); i.select(); return true; })()');
    const reply = await ext(`browser.tabs.query({ active: true }).then(([t]) => browser.scripting.executeScript({ target: { tabId: t.id }, files: ["content.js"] }).then(() => browser.tabs.sendMessage(t.id, { type: "selection" }))).then(JSON.stringify)`);
    expect(!/hunter2/.test(reply) && /private fields/.test(reply), reply);
    expect(saved().cards.length === count, "a card was made");
    return typedInstead ? "the shortcut does not run while typing in a box" : "the shortcut ran and refused";
  });

  await step("a second click removes everything from the page", async () => {
    await go(`${BASE}/demo`);
    await highlight("When two tools");
    await until(() => page(`Boolean(${OFFER})`), "not on");
    await toggle();
    await until(nothing, "Learn is still on the page");
    await highlight("When two tools");
    await sleep(800);
    expect(await nothing(), "came back");
  });
} finally {
  await zen.close();
  await server.close();
}
for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
const failed = results.filter(([status]) => status === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
