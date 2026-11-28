import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { start, client, folder, remove, wait, apart } from "./helpers.mjs";

const data = folder();
const control = folder();
const suite = `local.margin.test.${process.pid}`;
const env = { MARGIN_TEST_DIR: control, MARGIN_SETTINGS: suite, MARGIN_EXTENSION_DIR: join(control, "Margin Extension") };
let app;
let api;
const program = apart(folder());
const open = async () => { app = await start({ data, args: [], env, program }); api = client(app.address); };

async function file(name) {
  const path = join(control, name);
  for (let tries = 0; tries < 80; tries++) {
    await wait(50);
    if (existsSync(path)) {
      const value = JSON.parse(readFileSync(path, "utf8"));
      rmSync(path);
      return value;
    }
  }
  throw new Error(`no ${name}`);
}
async function look() {
  rmSync(join(control, "state.json"), { force: true });
  app.child.kill("SIGUSR1");
  return file("state.json");
}
async function tell(command) {
  rmSync(join(control, "result.json"), { force: true });
  writeFileSync(join(control, "command.json"), JSON.stringify(command));
  app.child.kill("SIGUSR2");
  return (await file("result.json")).result;
}
async function until(check, message, attempts = 60) {
  let last;
  for (let tries = 0; tries < attempts; tries++) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await wait(100);
  }
  throw new Error(`${message} ${last?.message ?? ""}`);
}
const inNote = (id, js) => tell({ cmd: "eval", id, js });
const inWindow = (js) => tell({ cmd: "eval", js });
async function settings() {
  await inWindow("(window.beforeOpening = true)");
  await tell({ cmd: "open", section: "settings" });
  await until(async () => (await inWindow("!window.beforeOpening && document.readyState === 'complete' && !!document.getElementById('quit') && document.body.classList.contains('native')")) === true, "settings open");
}
const windowOf = (state, id) => state.windows.find((w) => w.ids.includes(id));
const shows = (id, text) => until(async () => (await inNote(id, "document.querySelector('#stage .words')?.textContent")) === text, `note window shows ${text}`);

before(open);
after(async () => {
  await app.stop();
  remove(data);
  remove(join(program, "../../../.."));
  remove(control);
  try {
    execFileSync("defaults", ["delete", suite], { stdio: "ignore" });
  } catch {}
});

let a;
let b;

test("the first start opens the setup page and installs the extension folder", async () => {
  assert.equal((await look()).open, true);
  await until(async () => (await inWindow("document.querySelector('nav [aria-pressed=true]')?.textContent")) === "Setup", "setup tab");
  const manifest = JSON.parse(readFileSync(join(env.MARGIN_EXTENSION_DIR, "manifest.json"), "utf8"));
  assert.equal(manifest.name, "Margin");
  for (const name of ["background.js", "content.js", "offer.js", "paper.js", "types.js", "icons/128.png"]) assert.ok(existsSync(join(env.MARGIN_EXTENSION_DIR, name)), name);
});

test("a saved note appears on screen, inside the screen", async () => {
  a = (await api.add("first note", "https://one.com", { paper: "#ffffff", accent: "#ff8800" })).note;
  await shows(a.id, "first note");
  const state = await look();
  const { frame, visible, level } = windowOf(state, a.id);
  assert.equal(visible, true);
  assert.ok(level > 0);
  assert.ok(state.screen.some(([x, y, w, h]) => frame[0] >= x - 20 && frame[1] >= y - 22 && frame[0] + frame[2] <= x + w + 20 && frame[1] + frame[3] <= y + h + 22), `${frame} in ${state.screen}`);
  const saved = (await api.all()).notes[0];
  assert.equal(saved.x, frame[0]);
  assert.equal(saved.y, frame[1] + frame[3]);
});

test("notes placed close or partly overlapping stay separate", async () => {
  b = (await api.add("second note", "https://two.com", { paper: "#ffffff", accent: "#2255ff" })).note;
  await shows(b.id, "second note");
  const [x, y] = windowOf(await look(), a.id).frame;
  await tell({ cmd: "drag", id: a.id, x: 200, y: 200 });
  await tell({ cmd: "drag", id: b.id, x: 245, y: 200 });
  await wait(300);
  const state = await look();
  assert.equal(state.windows.length, 2);
  assert.ok((await api.all()).notes.every((n) => !n.group));
  assert.ok(x !== undefined && y !== undefined);
});

test("a note dropped right on top joins it in one group", async () => {
  await tell({ cmd: "drag", id: b.id, x: 210, y: 190 });
  await until(async () => (await look()).windows.length === 1, "one window");
  const [window] = (await look()).windows;
  assert.deepEqual([...window.ids].sort(), [a.id, b.id].sort());
  assert.equal(window.top, b.id);
  assert.deepEqual(window.frame.slice(0, 2), [200, 200]);
  await until(async () => (await inNote(b.id, "document.getElementById('badge')?.textContent")) === "2", "badge");
});

test("dragging a group moves every note in it", async () => {
  await tell({ cmd: "drag", id: b.id, x: 320, y: 260, whole: true });
  await wait(300);
  const { notes } = await api.all();
  assert.ok(notes.every((n) => n.group && n.x === 320));
  assert.equal((await look()).windows.length, 1);
});

test("clicking the count shows the next note", async () => {
  await inNote(b.id, "(() => { const badge = document.getElementById('badge').getBoundingClientRect(); const stage = document.getElementById('stage'); const at = { bubbles: true, button: 0, clientX: badge.x + 2, clientY: badge.y + 2 }; document.getElementById('badge').dispatchEvent(new PointerEvent('pointerdown', at)); dispatchEvent(new PointerEvent('pointerup', at)); return true; })()");
  await until(async () => (await look()).windows[0].top === a.id, "next note on top");
  await shows(a.id, "first note");
});

test("the top note can be taken out of a group", async () => {
  await tell({ cmd: "drag", id: a.id, x: 700, y: 260, whole: false });
  await until(async () => (await look()).windows.length === 2, "two windows");
  assert.ok((await api.all()).notes.every((n) => !n.group));
  await shows(a.id, "first note");
  await shows(b.id, "second note");
});

test("editing the words on a note saves them", async () => {
  await inNote(a.id, "(() => { const words = document.querySelector('#stage .words'); words.focus(); words.textContent = 'first note, edited'; words.dispatchEvent(new Event('input')); return true; })()");
  await until(async () => (await api.all()).notes.some((n) => n.text === "first note, edited"), "edit saved");
});

test("a change of paper or colour reaches the note on screen", async () => {
  await api.call("/api/sites/customize", { site: "one.com", style: "receipt", accent: "#00aa55" });
  await until(async () => (await inNote(a.id, "document.querySelector('#stage .paper:not(.under)').className + document.querySelector('#stage .paper:not(.under)').style.getPropertyValue('--accent')"))?.includes("style-receipt"), "paper changed");
});

test("one click on the cross moves a note to the trash", async () => {
  await inNote(b.id, "(document.querySelector('#stage .delete').click(), true)");
  await until(async () => (await look()).windows.length === 1, "window gone");
  assert.deepEqual(readdirSync(join(data, "Trash")), ["Margin note - second note.txt"]);
  b = (await api.add("second note", "https://two.com")).note;
  await shows(b.id, "second note");
});

test("gather lines the notes up without overlap", async () => {
  await tell({ cmd: "gather" });
  await wait(500);
  const [first, second] = (await look()).windows.map((w) => w.frame);
  assert.ok(Math.abs(first[1] - second[1]) >= 190 || Math.abs(first[0] - second[0]) >= 190, `${first} / ${second}`);
  assert.ok((await api.all()).notes.every((n) => !n.group));
});

test("the settings change size, layering and visibility", async () => {
  await settings();
  await until(async () => (await inWindow("document.querySelector('#size [aria-pressed=true]')?.dataset.size")) === "medium", "size shown");
  const click = (selector) => inWindow(`(document.querySelector('${selector}').click(), true)`);
  await click('#size [data-size="small"]');
  await until(async () => (await look()).windows.every((w) => w.frame[2] === 199 && w.frame[3] === 202), "small");
  await click('#size [data-size="large"]');
  await until(async () => (await look()).windows.every((w) => w.frame[2] === 281), "large");
  await click("#onTop");
  await until(async () => (await look()).windows.every((w) => w.level === 0), "not on top");
  await click("#shown");
  await until(async () => (await look()).windows.every((w) => !w.visible), "hidden");
  await until(async () => (await inWindow("document.getElementById('shown').getAttribute('aria-checked')")) === "false", "switch off");
});

test("a new note still shows while the others are hidden", async () => {
  const c = (await api.add("third note", "https://three.com")).note;
  await until(async () => windowOf(await look(), c.id)?.visible, "new note visible");
  const state = await look();
  assert.ok(state.windows.filter((w) => !w.ids.includes(c.id)).every((w) => !w.visible));
});

test("a note dropped over a hidden group does not join it", async () => {
  const hidden = (await look()).windows.find((w) => !w.visible);
  const shown = (await look()).windows.find((w) => w.visible);
  await tell({ cmd: "drag", id: shown.ids[0], x: hidden.frame[0], y: hidden.frame[1] });
  await wait(400);
  assert.ok((await api.all()).notes.every((n) => !n.group));
  assert.ok(windowOf(await look(), shown.ids[0]).visible);
});

test("places and settings are kept after a restart, and setup does not open again", async () => {
  const places = (await api.all()).notes.map((n) => [n.id, n.x, n.y]);
  await app.stop();
  await open();
  await until(async () => (await look()).windows.length === 3, "windows back");
  const state = await look();
  assert.equal(state.open, false);
  assert.equal(state.size, "large");
  assert.equal(state.onTop, false);
  assert.equal(state.hidden, true);
  assert.deepEqual((await api.all()).notes.map((n) => [n.id, n.x, n.y]), places);
});

test("setup shows when the browser has connected", async () => {
  await tell({ cmd: "open", section: "setup" });
  await until(async () => (await inWindow("document.getElementById('connected')?.textContent")) === "Not connected yet", "not connected");
  await api.request("/api/extension-version", undefined, { "x-learn": "1", "x-learn-from": "extension" });
  await until(async () => (await inWindow("document.getElementById('connected').textContent")) === "Connected", "connected");
});

test("updates its own extension folder, and leaves any other folder alone", async () => {
  const target = env.MARGIN_EXTENSION_DIR;
  const manifest = join(target, "manifest.json");
  await app.stop();
  writeFileSync(join(target, "content.js"), "old");
  writeFileSync(join(target, "mine.txt"), "mine");
  await open();
  await until(async () => readFileSync(join(target, "content.js"), "utf8").length > 100, "updated");
  assert.equal(readFileSync(join(target, "mine.txt"), "utf8"), "mine");
  await app.stop();
  writeFileSync(manifest, JSON.stringify({ name: "Someone else's" }));
  writeFileSync(join(target, "content.js"), "theirs");
  await open();
  await wait(500);
  assert.equal(readFileSync(join(target, "content.js"), "utf8"), "theirs");
  await app.stop();
  rmSync(target, { recursive: true });
  mkdirSync(target);
  await open();
  await until(async () => existsSync(manifest), "empty folder filled");
});

test("a note saved off every screen is brought back into view", async () => {
  const [note] = (await api.all()).notes;
  await api.place([note.id], null, 90_000, -90_000);
  await wait(500);
  const state = await until(async () => { const seen = await look(); return windowOf(seen, note.id) && seen; }, "note window");
  const [x, y, w] = windowOf(state, note.id).frame;
  assert.ok(state.screen.some(([sx, sy, sw, sh]) => x >= sx - 30 && x + w <= sx + sw + 30 && y >= sy - 30 && y <= sy + sh), `${[x, y]} in ${state.screen}`);
});

test("words typed a moment before quitting are kept, every time", async () => {
  await settings();
  const [note] = (await api.all()).notes;
  for (const [round, delay] of [0, 50, 200, 450].entries()) {
    await until(async () => (await inNote(note.id, "!!document.querySelector('#stage .words')")) === true, "note");
    await settings();
    await wait(300);
    const words = `typed before quit ${round}`;
    assert.equal(await inNote(note.id, `(() => { const w = document.querySelector('#stage .words'); w.focus(); w.textContent = ${JSON.stringify(words)}; w.dispatchEvent(new Event('input')); return true; })()`), true);
    await wait(delay);
    const gone = new Promise((done) => app.child.once("exit", done));
    await inWindow("(document.getElementById('quit').click(), true)").catch(() => {});
    await gone;
    const saved = JSON.parse(readFileSync(join(data, "notes.json"), "utf8")).notes.find((n) => n.id === note.id);
    assert.equal(saved.text, words, `after ${delay} ms`);
    await open();
  }
});

test("a note page that stops answering does not leave every note stuck", async () => {
  const state = await until(async () => { const seen = await look(); return seen.windows.length > 0 && seen.windows.every((w) => w.ready) && seen; }, "notes ready");
  const id = state.windows[0].ids[0];
  inNote(id, "(() => { const end = Date.now() + 9000; setTimeout(() => { while (Date.now() < end) {} }, 0); return true; })()").catch(() => {});
  await wait(500);
  await settings();
  await inWindow(`(document.querySelector('#size [data-size="small"]').click(), true)`);
  await wait(3500);
  const [first] = (await api.all()).notes;
  await until(async () => (await inNote(first.id, "document.querySelector('#stage .words')?.textContent")) === first.text, "notes answer again");
  assert.throws(() => process.kill(state.windows[0].process, 0), { code: "ESRCH" });
});

test("new notes still appear after the only note on screen froze and was deleted", async () => {
  await settings();
  await api.call("/api/notes/delete-many", { ids: (await api.all()).notes.map((n) => n.id) });
  const lone = (await api.add("about to freeze", "https://freeze.example")).note;
  await shows(lone.id, "about to freeze");
  inNote(lone.id, "(setTimeout(() => { for (;;) {} }, 0), true)").catch(() => {});
  await wait(500);
  await api.call("/api/notes/delete", { id: lone.id });
  const next = (await api.add("after the freeze", "https://after-freeze.example")).note;
  await settings();
  await inWindow(`(document.querySelector('#size [data-size="large"]').click(), true)`);
  await wait(3500);
  await shows(next.id, "after the freeze");
});

test("a note that is reloaded shows its words again", async () => {
  const [first] = (await api.all()).notes;
  await shows(first.id, first.text);
  await inNote(first.id, "(window.beforeReload = true, setTimeout(() => location.reload()), true)");
  await until(async () => (await inNote(first.id, "!window.beforeReload && document.querySelector('#stage .words')?.textContent")) === first.text, "words after reload");
});

test("a note can be resized, within limits, and keeps its size", async () => {
  const [first] = (await api.all()).notes;
  await shows(first.id, first.text);
  const width = async () => windowOf(await look(), first.id).frame[2];
  const was = await width();
  await tell({ cmd: "resize", id: first.id, scale: 1.5 });
  await until(async () => Math.abs((await width()) - was * 1.5) <= 1, "bigger");
  await tell({ cmd: "resize", id: first.id, scale: 9 });
  await until(async () => Math.abs((await width()) - was * 2) <= 1, "largest");
  assert.equal(await inNote(first.id, "document.querySelectorAll('.corner').length"), 4);
  await app.stop();
  await open();
  await until(async () => Math.abs((await width()) - was * 2) <= 1, "kept after restart");
  await tell({ cmd: "resize", id: first.id, scale: 1 });
});

test("compact text applies to the notes on screen", async () => {
  const [first] = (await api.all()).notes;
  await shows(first.id, first.text);
  await settings();
  const compact = () => inNote(first.id, "document.body.classList.contains('compact')");
  assert.equal(await compact(), false);
  await inWindow("(document.getElementById('compact').click(), true)");
  await until(async () => (await compact()) === true, "compact");
  await inWindow("(document.getElementById('compact').click(), true)");
  await until(async () => (await compact()) === false, "regular");
});

test("a crumpled note flies to the Trash when that is switched on", async () => {
  const note = (await api.add("watch me fly", "https://fly.example")).note;
  await settings();
  const on = () => inWindow("document.getElementById('toss').getAttribute('aria-checked')");
  if ((await on()) !== "true") await inWindow("(document.getElementById('toss').click(), true)");
  await until(async () => (await inNote(note.id, "window.tossing")) === true, "switched on");
  const before = (await look()).landed.length;
  await inNote(note.id, "(document.querySelector('#stage .delete').click(), true)");
  await until(async () => (await look()).landed.length === before + 1, "landed");
  assert.ok(!(await api.all()).notes.some((n) => n.id === note.id));
  await inWindow("(document.getElementById('toss').click(), true)");
});

test("many notes share one web process, and all come back if it crashes", async () => {
  for (let i = 0; i < 20; i++) await api.add(`many ${i}`, `https://many${i}.example`);
  const total = (await api.all()).notes.length;
  const ready = (not) => until(async () => { const state = await look(); return state.windows.length === total && state.windows.every((w) => w.ready && w.process !== not) && state; }, "ready", 200);
  const state = await ready();
  assert.equal(new Set(state.windows.map((w) => w.process)).size, 1);
  const killed = await tell({ cmd: "crash", id: state.windows[0].ids[0] });
  await wait(500);
  await ready(killed);
  const added = (await api.add("after the crash", "https://after.example")).note;
  await shows(added.id, "after the crash");
});
