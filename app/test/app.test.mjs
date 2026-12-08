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
const open = async (more = {}) => { app = await start({ data, args: [], env: { ...env, ...more }, program }); api = client(app.address); };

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

before(async () => {
  execFileSync("defaults", ["write", suite, "toldAboutFading", "-bool", "true"]);
  await open();
});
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

const edges = (k) => ({ side: Math.round(18 * k), end: Math.round(20 * k) });
const sizeOf = (k, wide = 1, tall = 1) => [Math.round((36 + 198 * wide) * k), Math.round((40 + 198 * tall) * k)];
const measure = "(() => { const paper = document.querySelector('#stage .paper:not(.under)'); const words = paper.querySelector('.words'); return [paper.offsetWidth, paper.offsetHeight, words.offsetWidth, getComputedStyle(words).fontSize, getComputedStyle(paper).transform]; })()";
const centre = async (id, dx = 0, dy = 0) => {
  const [x, y, w, h] = (await look()).screen[0];
  await tell({ cmd: "drag", id, x: Math.round(x + w / 2 + dx), y: Math.round(y + h / 2 + dy) });
  await wait(300);
};
const near = (actual, expected, message) => assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= 1), `${message}: ${actual} is not ${expected}`);

test("dragging a side changes only the width or the height, and the opposite side stays", async () => {
  const [first] = (await api.all()).notes;
  await shows(first.id, first.text);
  await settings();
  await inWindow(`(document.querySelector('#size [data-size="medium"]').click(), true)`);
  await until(async () => windowOf(await look(), first.id)?.frame[2] === 234, "medium");
  await centre(first.id, -300, -200);
  const frame = async () => windowOf(await look(), first.id).frame;
  const pull = async (grip, x, y) => {
    await tell({ cmd: "pull", id: first.id, grip, x, y });
    await wait(300);
    return frame();
  };
  const [x, y, w, h] = await frame();
  assert.deepEqual([w, h], [234, 238]);
  const [, , squareWords] = await until(() => inNote(first.id, measure), "square paper");

  near(await pull("r", 99, 55), [x, y, w + 99, h], "right side");
  await until(async () => (await inNote(first.id, measure))?.[0] === 297, "wider paper");
  const [width, height, wordsWidth, font, transform] = await inNote(first.id, measure);
  assert.deepEqual([width, height, font, transform], [297, 198, "13px", "none"]);
  assert.equal(wordsWidth - squareWords, 99);

  near(await pull("b", 70, -99), [x, y - 99, w + 99, h + 99], "bottom");
  near(await pull("l", -40, 33), [x - 40, y - 99, w + 139, h + 99], "left side");
  near(await pull("t", 12, 20), [x - 40, y - 99, w + 139, h + 119], "top");
  await until(async () => (await inNote(first.id, measure))?.[1] === 317, "taller paper");

  for (const [grip, js] of [["l", "[18, 20 + p.offsetHeight / 2]"], ["r", "[18 + p.offsetWidth, 20 + p.offsetHeight / 2]"], ["t", "[18 + p.offsetWidth / 2, 20]"], ["b", "[18 + p.offsetWidth / 2, 20 + p.offsetHeight]"], ["br", "[16 + p.offsetWidth, 18 + p.offsetHeight]"], ["tr", "[16 + p.offsetWidth, 20]"], ["bl", "[19, 18 + p.offsetHeight]"], ["tl", "[10, 12]"]]) {
    assert.equal(await inNote(first.id, `(() => { const p = document.querySelector('#stage .paper:not(.under)'); return document.elementFromPoint(...${js})?.classList[1] ?? 'nothing'; })()`), grip);
  }

  const saved = (await api.all()).notes.find((n) => n.id === first.id);
  near([saved.wide * 198, saved.tall * 198, saved.scale], [337, 317, 1], "saved");
  const kept = await frame();
  await app.stop();
  await open();
  await until(async () => String(windowOf(await look(), first.id)?.frame) === String(kept), "kept after restart");
  await until(async () => (await inNote(first.id, measure))?.[0] === 337, "shape after restart");
});

test("a corner keeps the shape, and a side stops at the limits", async () => {
  const [first] = (await api.all()).notes;
  await shows(first.id, first.text);
  const stored = async () => (await api.all()).notes.find((n) => n.id === first.id);
  const frame = async () => windowOf(await look(), first.id).frame;
  const pull = async (grip, x, y) => {
    await tell({ cmd: "pull", id: first.id, grip, x, y });
    await wait(300);
  };
  const before = await stored();
  const [x, y, w, h] = await frame();
  await pull("br", w / 5, -h / 5);
  const bigger = await stored();
  assert.ok(Math.abs(bigger.scale - 1.2) < 0.01, `${bigger.scale}`);
  assert.deepEqual([bigger.wide, bigger.tall], [before.wide, before.tall]);
  const grown = await frame();
  near(grown.slice(2), sizeOf(bigger.scale, bigger.wide, bigger.tall), "same shape, bigger");
  near([grown[0], grown[1] + grown[3]], [x + edges(1).side - edges(1.2).side, y + h - edges(1).end + edges(1.2).end], "top left paper corner stays");

  await pull("br", -w / 5, h / 5);
  await pull("r", -5000, 0);
  await pull("b", 0, 5000);
  const small = await stored();
  assert.deepEqual([small.wide, small.tall], [0.8, 0.8]);
  near((await frame()).slice(2), sizeOf(small.scale, 0.8, 0.8), "smallest");
  await pull("r", 5000, 0);
  assert.equal((await stored()).wide, 2);
  const { screen } = await look();
  await pull("b", 0, -5000);
  const [fx, fy, fw, fh] = await frame();
  const k = (await stored()).scale;
  assert.ok(screen.some(([sx, sy, sw, sh]) => fx + edges(k).side >= sx - 1 && fy + edges(k).end >= sy - 1 && fx + fw - edges(k).side <= sx + sw + 1 && fy + fh - edges(k).end <= sy + sh + 1), `${[fx, fy, fw, fh]} in ${screen}`);
});

test("wide and tall notes gather without overlap, pile together and fly to the Trash", async () => {
  await api.call("/api/notes/delete-many", { ids: (await api.all()).notes.map((n) => n.id) });
  const made = [];
  for (const name of ["wide", "tall", "plain"]) made.push((await api.add(`${name} note`, `https://${name}.example`)).note);
  const [wideNote, tallNote, plain] = made;
  for (const note of made) await shows(note.id, note.text);
  await centre(wideNote.id, -450, 0);
  await centre(tallNote.id, 150, 0);
  await centre(plain.id, 150, -300);
  await tell({ cmd: "pull", id: wideNote.id, grip: "r", x: 180, y: 0 });
  await tell({ cmd: "pull", id: tallNote.id, grip: "b", x: 0, y: -150 });
  await tell({ cmd: "gather" });
  await wait(600);
  const { windows, screen } = await look();
  const papers = windows.map(({ frame: [x, y, w, h] }) => [x + 18, y + 20, x + w - 18, y + h - 20]);
  assert.equal(papers.length, 3);
  for (const [i, p] of papers.entries()) {
    assert.ok(screen.some(([sx, sy, sw, sh]) => p[0] >= sx - 1 && p[1] >= sy - 1 && p[2] <= sx + sw + 1 && p[3] <= sy + sh + 1), `on screen ${p}`);
    for (const q of papers.slice(i + 1)) assert.ok(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], `${p} overlaps ${q}`);
  }

  await centre(wideNote.id, -450, 0);
  await centre(plain.id, 150, 0);
  const under = windowOf(await look(), wideNote.id).frame;
  const moving = windowOf(await look(), plain.id).frame;
  await tell({ cmd: "drag", id: plain.id, x: under[0] + (under[2] - moving[2]) / 2 + 8, y: under[1] + (under[3] - moving[3]) / 2 - 8 });
  await until(async () => (await look()).windows.length === 2, "piled");
  await wait(300);
  const pile = windowOf(await look(), plain.id);
  assert.deepEqual(pile.frame, under);
  const notes = (await api.all()).notes;
  assert.equal(notes.find((n) => n.id === plain.id).wide, notes.find((n) => n.id === wideNote.id).wide);
  await until(async () => (await inNote(plain.id, measure))?.[0] > 350, "pile page is wide");

  await tell({ cmd: "drag", id: plain.id, x: under[0] + 450, y: under[1], whole: false });
  await until(async () => (await look()).windows.length === 3, "taken out");
  assert.deepEqual(windowOf(await look(), plain.id).frame.slice(2), under.slice(2));

  await settings();
  const on = () => inWindow("document.getElementById('toss').getAttribute('aria-checked')");
  if ((await on()) !== "true") await inWindow("(document.getElementById('toss').click(), true)");
  await until(async () => (await inNote(tallNote.id, "window.tossing")) === true, "switched on");
  const before = (await look()).landed.length;
  await inNote(tallNote.id, "(document.querySelector('#stage .delete').click(), true)");
  await until(async () => (await look()).landed.length === before + 1, "landed");
  assert.ok(!(await api.all()).notes.some((n) => n.id === tallNote.id));
  await inWindow("(document.getElementById('toss').click(), true)");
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

const WEEK = 1_000_000;
const kept = () => JSON.parse(readFileSync(join(data, "notes.json"), "utf8")).notes;
const stored = (id) => kept().find((n) => n.id === id);
const aged = (id, age, extra = {}) => ({ id, text: `${id} words`, url: `https://${id}.example`, createdAt: 1, touched: Date.now() - age, ...extra });
const middle = async () => { const [x, y, w, h] = (await look()).screen[0]; return { x: Math.round(x + w / 2), y: Math.round(y + h / 2) }; };
async function reopen(notes, week = WEEK) {
  await app.stop();
  if (notes) writeFileSync(join(data, "notes.json"), JSON.stringify({ version: 1, notes }));
  await open({ MARGIN_TEST_WEEK: String(week) });
}
const onScreen = (...ids) => until(async () => {
  const state = await look();
  return ids.every((id) => windowOf(state, id)?.ready) && (await inNote(ids[0], "!!document.querySelector('#stage .words')")) === true;
}, "notes on screen");
const strength = (id) => inNote(id, "(() => { const stage = document.getElementById('stage'); stage.style.transition = 'none'; return Number(getComputedStyle(stage).opacity); })()");
const shownAt = (id, expected) => until(async () => Math.abs((await strength(id)) - expected) < 0.01, `strength ${expected}`);
const press = (id, selector, move = 0) => inNote(id, `(() => { const target = document.querySelector('${selector}'); const box = target.getBoundingClientRect(); const at = { bubbles: true, button: 0, clientX: box.x + 4, clientY: box.y + 4, screenX: 100, screenY: 100 }; target.dispatchEvent(new PointerEvent('pointerdown', at)); if (${move}) dispatchEvent(new PointerEvent('pointermove', { ...at, screenX: 100 + ${move} })); dispatchEvent(new PointerEvent('pointerup', at)); return true; })()`);
const PAPER = "#stage .paper:not(.under)";

test("an old note is faded on screen, and in full under the pointer", async () => {
  const at = await middle();
  await reopen([aged("fresh", 0, { x: at.x - 400, y: at.y }), aged("half", WEEK / 2, { x: at.x - 100, y: at.y }), aged("last", WEEK - 8000, { x: at.x + 200, y: at.y })]);
  await onScreen("fresh", "half", "last");
  await shownAt("fresh", 1);
  await shownAt("half", 0.75);
  await shownAt("last", 0.505);
  await tell({ cmd: "hover", id: "half", over: true });
  await shownAt("half", 1);
  await tell({ cmd: "hover", id: "half", over: false });
  await shownAt("half", 0.75);
});

test("a note keeps fading while it is on screen", async () => {
  await reopen([aged("slow", 0)], 40_000);
  await onScreen("slow");
  const first = await until(async () => { const now = await strength("slow"); return now < 0.97 && now; }, "starts to fade", 100);
  await until(async () => (await strength("slow")) < first - 0.03, "fades further", 100);
});

test("a pile shows the age of its top note", async () => {
  const at = await middle();
  const group = { id: "g", style: "fold", site: "top.example" };
  await reopen([aged("top", WEEK / 2, { x: at.x, y: at.y, z: 1, group }), aged("below", 0, { x: at.x, y: at.y, z: 0, group })]);
  await onScreen("top");
  await shownAt("top", 0.75);
  await press("top", "#badge");
  await until(async () => (await look()).windows[0].top === "below", "flipped");
  await shownAt("below", 1);
  assert.ok(Date.now() - stored("top").touched >= WEEK / 2);
});

test("clicking a note starts its week again, and dragging or resizing does not", async () => {
  await reopen([aged("click", WEEK / 2)]);
  await onScreen("click");
  const old = stored("click").touched;
  await press("click", PAPER, 40);
  await press("click", "#stage .words", 40);
  const at = await middle();
  await tell({ cmd: "drag", id: "click", x: at.x, y: at.y });
  await tell({ cmd: "pull", id: "click", grip: "r", x: 60, y: 0 });
  await wait(500);
  assert.equal(stored("click").touched, old);
  for (const selector of [PAPER, "#stage .words", "#stage .words"]) {
    const before = Date.now();
    await press("click", selector);
    await until(async () => stored("click").touched >= before, `clicked ${selector}`);
  }
  await shownAt("click", 1);
});

test("a note being typed in or dragged is not removed", async () => {
  const at = await middle();
  const week = 5000;
  await reopen([aged("typed", 0, { x: at.x - 300, y: at.y }), aged("held", 0, { x: at.x + 100, y: at.y }), aged("left", 0, { x: at.x - 100, y: at.y - 250 })], week);
  await onScreen("typed", "held", "left");
  assert.equal(await tell({ cmd: "key", id: "typed" }), true);
  await inNote("typed", "(document.querySelector('#stage .words').focus(), true)");
  await until(async () => !stored("left"), "the note nobody is using is gone", 100);
  await wait(500);
  assert.ok(stored("typed"), "typed in");
  await inNote("typed", "(document.activeElement.blur(), true)");
  await until(async () => !stored("typed"), "gone after typing");

  await reopen([aged("held", 0, { x: at.x, y: at.y }), aged("left", 0, { x: at.x - 300, y: at.y })], week);
  await onScreen("held", "left");
  assert.equal(await tell({ cmd: "lift", id: "held" }), "done");
  await wait(week + 1500);
  assert.deepEqual(kept().map((n) => n.id).sort(), ["held", "left"]);
  await tell({ cmd: "release", id: "held" });
  await until(async () => kept().length === 0, "gone after the drag");
});

test("a note being typed in is kept when another window takes the keys", async () => {
  const at = await middle();
  await reopen([aged("typed", 0, { x: at.x - 300, y: at.y }), aged("other", 0, { x: at.x + 100, y: at.y })], 5000);
  await onScreen("typed", "other");
  await tell({ cmd: "key", id: "typed" });
  await inNote("typed", "(document.querySelector('#stage .words').focus(), true)");
  await wait(6000);
  assert.deepEqual(kept().map((n) => n.id), ["typed"]);
  await tell({ cmd: "key", id: "typed" });
  await settings();
  await until(async () => kept().length === 0, "gone once the keys moved away");
});

test("a note being typed in the Margin window is not removed", async () => {
  await reopen([aged("listed", 0)], 5000);
  await settings();
  await inWindow("(document.querySelector('nav [data-tab=notes]').click(), true)");
  await until(async () => (await inWindow("!!document.querySelector('#notes .words')")) === true, "row");
  assert.equal(await tell({ cmd: "key" }), true);
  await inWindow("(document.querySelector('#notes .words').focus(), true)");
  await wait(6500);
  assert.ok(stored("listed"));
  await inWindow("(document.activeElement.blur(), true)");
  await until(async () => !stored("listed"), "gone after typing");
});

test("old notes are checked again when the Mac wakes", async () => {
  await reopen([aged("asleep", 2_000_000 - 4000)], 2_000_000);
  await onScreen("asleep");
  await wait(4500);
  assert.ok(stored("asleep"));
  await tell({ cmd: "wake" });
  await until(async () => !stored("asleep"), "gone after waking");
  assert.ok(readdirSync(join(data, "Trash")).includes("Margin note - asleep words.txt"));
});

test("the switch stops fading, and turning it on starts a new week", async () => {
  await reopen([aged("half", WEEK / 2)]);
  await onScreen("half");
  await shownAt("half", 0.75);
  const state = () => inWindow("document.getElementById('fading').getAttribute('aria-checked')");
  const flip = () => inWindow("(document.getElementById('fading').click(), true)");
  await settings();
  await until(async () => (await state()) === "true", "on to begin with");
  await flip();
  await until(async () => (await state()) === "false", "off");
  await shownAt("half", 1);
  await reopen([aged("half", WEEK / 2), aged("over", WEEK * 3)]);
  await onScreen("half", "over");
  await shownAt("over", 1);
  assert.equal(kept().length, 2);
  await settings();
  await until(async () => (await state()) === "false", "still off after a restart");
  const before = Date.now();
  await flip();
  await until(async () => (await state()) === "true", "on again");
  assert.ok(kept().length === 2 && kept().every((n) => n.touched >= before));
  await shownAt("over", 1);
  await reopen();
  await onScreen("half", "over");
  assert.equal(kept().length, 2);
  await settings();
  await until(async () => (await state()) === "true", "still on after a restart");
});

test("after the update, the Margin window says once that notes fade", async () => {
  const shown = () => inWindow("!!document.getElementById('notice') && !document.getElementById('notice').hidden");
  await app.stop();
  execFileSync("defaults", ["delete", suite, "toldAboutFading"]);
  await open();
  await until(async () => (await shown()) === true, "notice shown");
  await inWindow("(document.getElementById('told').click(), true)");
  await until(async () => (await shown()) === false, "notice closed");
  await app.stop();
  await open();
  await settings();
  await wait(500);
  assert.equal(await shown(), false);
});
