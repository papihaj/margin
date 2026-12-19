import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, lstatSync, readdirSync, renameSync, statSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
import { start, client, folder, remove, types, wait } from "./helpers.mjs";

let data;
let app;
let api;
const open = async () => { app = await start({ data }); api = client(app.address); };
const file = () => join(data, "notes.json");
const stored = () => JSON.parse(readFileSync(file(), "utf8"));
const bin = () => join(data, "Trash");
const families = JSON.parse(/ {2}families: (.*),\n/.exec(types())[1]);
const papers = families.flatMap(([, list]) => list.map(([slug]) => slug));
const family = (wanted) => families.find(([name]) => name === wanted)[1].map(([slug]) => slug);
const christmas = family("Christmas");
const winter = family("Winter");
const holiday = [...christmas, ...winter];

beforeEach(async () => {
  data = folder();
  await open();
});
afterEach(async () => {
  await app.stop();
  remove(data);
});

const raw = (text, pause) => new Promise((done, fail) => {
  const socket = connect(app.port, "127.0.0.1");
  let answer = "";
  socket.on("data", (chunk) => (answer += chunk));
  socket.on("end", () => done(answer));
  socket.on("error", fail);
  socket.setTimeout(5000, () => { socket.destroy(); done(answer); });
  socket.on("connect", async () => {
    for (const part of [text].flat()) { socket.write(part); await wait(pause ?? 0); }
  });
});

test("saves the exact text with its link, once for each page", async () => {
  assert.equal((await api.add("  Keep this  ")).status, "saved");
  assert.equal((await api.add("keep this")).status, "duplicate");
  assert.equal((await api.add("keep this", "https://example.com/a#part")).status, "duplicate");
  assert.equal((await api.add("keep this", "https://example.com/a/")).status, "duplicate");
  assert.equal((await api.add("keep this", "https://example.com/b")).status, "saved");
  assert.equal((await api.add("keep this", "https://example.com/a#/route")).status, "saved");
  const { notes } = await api.all();
  assert.deepEqual(notes.map((n) => n.text), ["Keep this", "keep this", "keep this"]);
  assert.equal(notes[0].url, "https://example.com/a");
});

test("a duplicate comes back to be placed again", async () => {
  const { note } = await api.add("again");
  await api.place([note.id], null, 40, 50);
  const second = await api.add("again");
  assert.equal(second.note.id, note.id);
  assert.ok((await api.all()).notes[0].x == null);
});

test("keeps unicode and line breaks, and cuts very long text", async () => {
  await api.add("café 日本語 👩🏽‍💻\r\nsecond \"line\" <b>not html</b>");
  await api.add("é".repeat(5000), "https://example.com/long");
  const { notes } = await api.all();
  assert.equal(notes[0].text, "café 日本語 👩🏽‍💻\nsecond \"line\" <b>not html</b>");
  assert.equal(notes[1].text.length, 2000);
});

test("refuses an edit that is too long instead of cutting it", async () => {
  const { note } = await api.add("short");
  assert.equal((await api.request("/api/notes/update", { id: note.id, text: "x".repeat(2001) })).status, 400);
  assert.equal((await api.all()).notes[0].text, "short");
  assert.equal((await api.request("/api/notes/update", { id: note.id, text: "x".repeat(2000) })).status, 200);
});

test("keeps long page addresses whole", async () => {
  const base = `https://example.com/?q=${"a".repeat(3000)}&page=`;
  assert.equal((await api.add("same words", `${base}1`)).status, "saved");
  assert.equal((await api.add("same words", `${base}2`)).status, "saved");
  assert.deepEqual((await api.all()).notes.map((n) => n.url), [`${base}1`, `${base}2`]);
});

test("counts length the way the browser does", async () => {
  const flags = "🇨🇦".repeat(600);
  const { note } = await api.add(flags);
  assert.ok(note.text.length <= 2000 && note.text.length > 1990, String(note.text.length));
  assert.equal((await api.request("/api/notes/update", { id: note.id, text: "🇨🇦".repeat(501) })).status, 400);
  assert.equal((await api.request("/api/notes/update", { id: note.id, text: "🇨🇦".repeat(500) })).status, 200);
});

test("knows the same passage when only the spacing differs", async () => {
  await api.add("def add(a, b): return a + b");
  assert.equal((await api.add("def add(a, b):\n    return a + b")).status, "duplicate");
});

test("refuses empty notes and addresses that are not web pages", async () => {
  for (const body of [{ url: "https://example.com", text: "  " }, { url: "file:///etc/passwd", text: "x" }, { url: "javascript:alert(1)", text: "x" }, { text: "x" }, { url: 5, text: {} }]) {
    assert.equal((await api.request("/api/notes/add", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await api.all()).notes.length, 0);
});

test("only this computer's pages and the browser extension may read the notes", async () => {
  assert.equal((await api.request("/api/notes", undefined, {})).status, 403);
  assert.equal((await api.request("/api/notes", undefined, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
  assert.equal((await api.request("/api/notes", undefined, { "x-learn": "1", origin: "null" })).status, 403);
  assert.equal((await api.request("/api/notes", undefined, { "x-learn": "1", origin: "chrome-extension://abc" })).status, 200);
  assert.equal((await api.request("/api/notes", undefined, { "x-learn": "1", origin: app.address })).status, 200);
  assert.match(await raw("GET /api/notes HTTP/1.1\r\nhost: evil.example\r\nx-learn: 1\r\n\r\n"), /^HTTP\/1.1 403/);
  assert.match(await raw("GET /demo HTTP/1.1\r\n\r\n"), /^HTTP\/1.1 403/);
});

test("serves its own pages and nothing else", async () => {
  for (const [path, type] of [["/notes", "text/html"], ["/note", "text/html"], ["/demo", "text/html"], ["/all.js", "text/javascript"], ["/all.css", "text/css"], ["/row.js", "text/javascript"], ["/row.css", "text/css"], ["/note.js", "text/javascript"], ["/note.css", "text/css"], ["/types.js", "text/javascript"], ["/paper.js", "text/javascript"]]) {
    const response = await api.request(path, undefined, {});
    assert.equal(response.status, 200, path);
    assert.ok(response.headers.get("content-type").startsWith(type), path);
    assert.ok((await response.text()).length > 50, path);
  }
  for (const path of ["/", "/notes.json", "/../Info.plist", "/%2e%2e/Info.plist", "/web/all.html", "/extension/manifest.json", "/api/nothing"]) {
    assert.equal((await api.request(path)).status, 404, path);
  }
});

test("survives broken and oversized requests", async () => {
  for (const body of ["{nope", "[1,2]", "\"text\"", "5"]) assert.equal((await api.request("/api/notes/add", body)).status, 400, body);
  assert.equal((await api.request("/api/notes/add", { url: "https://example.com", text: "x".repeat(3_000_000) })).status, 413);
  assert.match(await raw("nonsense\r\n\r\n"), /^HTTP\/1.1 400/);
  assert.match(await raw("POST /api/notes/add HTTP/1.1\r\ncontent-length: -4\r\n\r\n"), /^HTTP\/1.1 400/);
  assert.match(await raw("POST /api/notes/add HTTP/1.1\r\ncontent-length: 99999999\r\n\r\n"), /^HTTP\/1.1 413/);
  await raw("G".repeat(40_000));
  assert.equal((await api.add("still working")).status, "saved");
});

test("reads a request that arrives in pieces", async () => {
  const body = JSON.stringify({ url: "https://example.com", text: "in pieces" });
  const head = `POST /api/notes/add HTTP/1.1\r\nhost: 127.0.0.1:${app.port}\r\nx-learn: 1\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n`;
  const answer = await raw([head.slice(0, 20), head.slice(20), body.slice(0, 7), body.slice(7)], 60);
  assert.match(answer, /^HTTP\/1.1 200/);
  assert.equal((await api.all()).notes[0].text, "in pieces");
});

test("keeps every note when many are saved at once", async () => {
  await Promise.all(Array.from({ length: 80 }, (_, i) => api.add(`note ${i}`)));
  assert.equal((await api.all()).notes.length, 80);
  assert.equal(stored().notes.length, 80);
});

test("notes from one site share a paper and colour, and another site gets another", async () => {
  const look = { paper: "#ffffff", accent: "#ff8800" };
  const a = (await api.add("one", "https://www.one.com/x", look)).note;
  const b = (await api.add("two", "https://one.com/y", { paper: "#000000", accent: "#00ff00" })).note;
  const c = (await api.add("three", "https://two.com", { paper: "red", accent: "url(x)" })).note;
  assert.equal(a.style, b.style);
  assert.notEqual(a.style, c.style);
  assert.ok(papers.includes(c.style));
  const { notes } = await api.all();
  assert.deepEqual(notes.map((n) => n.look ?? null), [look, look, null]);
});

test("uses every paper before repeating one", async () => {
  const everyday = papers.filter((paper) => !holiday.includes(paper));
  for (let i = 0; i < everyday.length; i++) await api.add("x", `https://site${i}.com`);
  const { notes } = await api.all();
  assert.equal(new Set(notes.map((n) => n.style)).size, everyday.length);
});

test("new websites get designs in a random order", async () => {
  const designs = async () => {
    for (let i = 0; i < 10; i++) await api.add("x", `https://site${i}.com`);
    return (await api.all()).notes.map((n) => n.style).join();
  };
  const first = await designs();
  await app.stop();
  remove(data);
  data = folder();
  await open();
  assert.notEqual(await designs(), first);
});

test("a person can change a site's paper and colour, and go back", async () => {
  const look = { paper: "#ffffff", accent: "#ff8800" };
  const a = (await api.add("a", "https://one.com", look)).note;
  const b = (await api.add("b", "https://two.com", look)).note;
  await api.place([b.id], null);
  await api.place([a.id], b.id);
  const paper = papers.find((p) => p !== a.style && p !== b.style);
  assert.equal((await api.request("/api/sites/customize", { site: "two.com", style: paper, accent: "#123456" })).status, 200);
  let { notes, sites } = await api.all();
  assert.equal(notes[1].style, paper);
  assert.equal(notes[1].look.accent, "#123456");
  assert.equal(notes[0].group.style, paper);
  assert.equal(notes[0].group.look.accent, "#123456");
  assert.equal(notes[0].style, a.style);
  assert.equal(sites["two.com"].style, paper);
  assert.equal((await api.add("c", "https://two.com", look)).note.style, paper);
  await api.call("/api/sites/customize", { site: "two.com", accent: null });
  assert.equal((await api.all()).notes[1].look.accent, "#ff8800");
  await app.stop();
  await open();
  assert.equal((await api.all()).notes[1].style, paper);
});

test("refuses colours with anything extra around them", async () => {
  const look = { paper: "#abcdef\n", accent: "#abcdef\n" };
  const { note } = await api.add("a", "https://one.com", look);
  assert.ok(!(await api.all()).notes[0].look, JSON.stringify(note));
  for (const accent of ["#abcdef\n", " #abcdef", "#abcde", "#abcdefa", "#abcdeg", "#１２３４５６"]) {
    assert.equal((await api.request("/api/sites/customize", { site: "one.com", accent })).status, 400, JSON.stringify(accent));
  }
});

test("keeps a site's colours when its paper no longer exists", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [{ id: "a", text: "a", url: "https://one.com" }], sites: { "one.com": { style: "retired-paper", look: { paper: "#ffffff", accent: "#ff0000" }, accent: "#111111" } } }));
  await open();
  const { sites, notes } = await api.all();
  assert.ok(papers.includes(sites["one.com"].style));
  assert.equal(sites["one.com"].accent, "#111111");
  assert.equal(sites["one.com"].look.accent, "#ff0000");
  assert.equal(notes[0].style, sites["one.com"].style);
});

test("still answers the extension when its folder is missing", async () => {
  assert.ok((await api.call("/api/extension-version?browser=chrome")).version);
});

test("refuses a paper, colour or site that does not exist", async () => {
  await api.add("a", "https://one.com");
  for (const [body, status] of [[{ site: "one.com", style: "nope" }, 400], [{ site: "one.com", accent: "red" }, 400], [{ site: "one.com", style: 4 }, 400], [{ site: "other.com", accent: "#000000" }, 404], [{}, 404]]) {
    assert.equal((await api.request("/api/sites/customize", body)).status, status, JSON.stringify(body));
  }
});

test("groups notes dropped onto each other, moves them together and takes them apart", async () => {
  const a = (await api.add("a")).note;
  const b = (await api.add("b", "https://other.com")).note;
  const c = (await api.add("c", "https://third.com")).note;
  await api.place([a.id], null, 1, 1);
  await api.place([b.id], a.id, 40, 300);
  await api.place([c.id], b.id, 40, 300);
  let { notes } = await api.all();
  assert.equal(new Set(notes.map((n) => n.group.id)).size, 1);
  assert.ok(notes.every((n) => n.group.style === a.style));
  assert.ok(notes[2].z > notes[1].z && notes[1].z > notes[0].z);
  await api.place(notes.map((n) => n.id), null, 70, 200);
  notes = (await api.all()).notes;
  assert.ok(notes.every((n) => n.group && n.x === 70 && n.y === 200));
  await api.place([c.id], null, 400, 200);
  notes = (await api.all()).notes;
  assert.ok(notes[0].group && notes[1].group && !notes[2].group);
  await api.place([b.id], null, 600, 200);
  assert.ok((await api.all()).notes.every((n) => !n.group));
});

test("loads a notes file without a width or height, and leaves it alone", async () => {
  await app.stop();
  const note = { id: "a", text: "a", url: "https://one.com", title: "", createdAt: 1, touched: Date.now(), style: "fold", x: 5, y: 600, z: 0, scale: 1.5 };
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [note], deleted: [], sites: { "one.com": { style: "fold" } } }));
  const before = statSync(file()).ino;
  await open();
  const [loaded] = (await api.all()).notes;
  assert.deepEqual(loaded, { ...note, site: "one.com" });
  assert.equal(statSync(file()).ino, before);
});

test("keeps a note's width and height within limits", async () => {
  await app.stop();
  const note = (id, shape) => ({ id, text: id, url: "https://one.com", ...shape });
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [note("a", { wide: 9, tall: 0.1 }), note("b", { wide: 1.4, tall: 1.7 }), note("c", { wide: "huge", tall: null })] }));
  await open();
  assert.deepEqual((await api.all()).notes.map((n) => [n.wide, n.tall]), [[2, 0.8], [1.4, 1.7], [undefined, undefined]]);
});

test("a pile takes the width and height of the note underneath", async () => {
  await app.stop();
  const note = (id, shape) => ({ id, text: id, url: "https://one.com", x: 1, y: 600, ...shape });
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [note("wide", { wide: 1.6, tall: 0.9, scale: 1.2 }), note("square", {}), note("tall", { tall: 1.8 })] }));
  await open();
  const shapes = async () => (await api.all()).notes.map((n) => [n.scale, n.wide, n.tall]);
  await api.place(["square"], "wide");
  assert.deepEqual((await shapes())[1], [1.2, 1.6, 0.9]);
  await api.place(["wide", "square"], null);
  await api.place(["wide", "square"], "tall");
  assert.deepEqual(await shapes(), [[undefined, undefined, 1.8], [undefined, undefined, 1.8], [undefined, undefined, 1.8]]);
});

test("flipping a group brings the next note to the top", async () => {
  const a = (await api.add("a")).note;
  const b = (await api.add("b")).note;
  await api.place([a.id], null);
  await api.place([b.id], a.id);
  await api.call("/api/notes/flip", { id: b.id });
  const { notes } = await api.all();
  assert.ok(notes[0].z > notes[1].z);
});

test("refuses places and ids that make no sense, without changing anything", async () => {
  const a = (await api.add("a")).note;
  for (const body of [{ ids: [a.id], x: "1", y: 2 }, { ids: [a.id], x: true, y: 2 }, { ids: "a", x: 1, y: 2 }, { ids: [a.id], x: null, y: 2 }]) {
    assert.equal((await api.request("/api/notes/place", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await api.request("/api/notes/place", { ids: ["no"], x: 1, y: 2 })).status, 404);
  assert.equal((await api.request("/api/notes/place", { ids: [a.id], onto: "no", x: 1, y: 2 })).status, 404);
  assert.equal((await api.request("/api/notes/place", { ids: [a.id], onto: a.id, x: 1, y: 2 })).status, 200);
  assert.ok(!(await api.all()).notes[0].group);
});

test("edits are saved and can't empty a note", async () => {
  const a = (await api.add("a")).note;
  await api.call("/api/notes/update", { id: a.id, text: " changed " });
  assert.equal((await api.request("/api/notes/update", { id: a.id, text: "" })).status, 400);
  assert.equal((await api.request("/api/notes/update", { id: "no", text: "x" })).status, 404);
  assert.equal(stored().notes[0].text, "changed");
});

test("a deleted note goes to the trash as a text file, and the words can be saved again", async () => {
  const a = (await api.add("a/b: first words")).note;
  const b = (await api.add("b")).note;
  await api.place([a.id], null);
  await api.place([b.id], a.id);
  await api.call("/api/notes/delete", { id: a.id });
  assert.deepEqual(readdirSync(bin()), ["Margin note - a-b- first words.txt"]);
  assert.equal(readFileSync(join(bin(), "Margin note - a-b- first words.txt"), "utf8"), "a/b: first words\n\nhttps://example.com/a\n");
  const state = await api.all();
  assert.deepEqual(state.notes.map((n) => n.id), [b.id]);
  assert.ok(!state.notes[0].group);
  assert.equal((await api.add("a/b: first words")).status, "saved");
  assert.equal((await api.request("/api/notes/delete", { id: a.id })).status, 404);
});

test("deleting several notes makes one file, and never overwrites an earlier one", async () => {
  for (let round = 0; round < 2; round++) {
    const made = [(await api.add(`one ${round}`)).note, (await api.add(`two ${round}`)).note];
    assert.equal((await api.call("/api/notes/delete-many", { ids: [...made.map((n) => n.id), "no"] })).count, 2);
  }
  assert.deepEqual(readdirSync(bin()).sort(), ["Margin - 2 notes 2.txt", "Margin - 2 notes.txt"]);
  assert.match(readFileSync(join(bin(), "Margin - 2 notes 2.txt"), "utf8"), /one 1[\s\S]*two 1/);
});

test("very long and emoji-heavy words still make a file", async () => {
  const note = (await api.add("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}".repeat(60))).note;
  assert.equal((await api.request("/api/notes/delete", { id: note.id })).status, 200);
  assert.equal(readdirSync(bin()).length, 1);
});

test("keeps the note if the trash cannot be used", async () => {
  const note = (await api.add("stay")).note;
  writeFileSync(bin(), "not a folder");
  assert.equal((await api.request("/api/notes/delete", { id: note.id })).status, 500);
  assert.deepEqual((await api.all()).notes.map((n) => n.id), [note.id]);
  assert.deepEqual(readdirSync(join(data, "Trashed")), []);
});

test("clears notes the earlier version had deleted, a day after they were deleted", async () => {
  await app.stop();
  const note = (id, age) => ({ id, text: `${id} words`, url: "https://one.com", deletedAt: Date.now() - age });
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [], deleted: [note("old", 25 * 60 * 60 * 1000), note("soon", 24 * 60 * 60 * 1000 - 1500), note("new", 1000)] }));
  await open();
  assert.deepEqual(stored().deleted.map((n) => n.id), ["soon", "new"]);
  await wait(1800);
  await api.all();
  assert.deepEqual(stored().deleted.map((n) => n.id), ["new"]);
});

test("opens notes saved by the earlier version", async () => {
  await app.stop();
  const note = (id, url, extra = {}) => ({ id, text: id, url, title: "t", createdAt: 1, ...extra });
  writeFileSync(file(), JSON.stringify({
    version: 1,
    sites: { "one.com": "yellow", "two.com": { style: "pass", look: { paper: "#ffffff", paper2: "#eeeeee", accent: "#112233", second: "#445566" } } },
    notes: [note("a", "https://one.com", { style: "yellow", group: { id: "g", style: "yellow" }, x: 1, y: 2, z: 0 }), note("b", "https://two.com", { group: { id: "g", style: "yellow" }, x: 1, y: 2, z: 1 }), note("c", "https://three.com")],
  }));
  await open();
  const { notes, sites } = await api.all();
  assert.deepEqual(notes.map((n) => n.text), ["a", "b", "c"]);
  assert.equal(sites["one.com"].style, "fold");
  assert.equal(sites["two.com"].style, "boarding");
  assert.deepEqual(notes[1].look, { paper: "#ffffff", accent: "#112233" });
  assert.equal(notes[0].group.site, "one.com");
  assert.equal(notes[0].group.style, "fold");
  assert.ok(papers.includes(notes[2].style));
});

test("leaves a broken or unknown notes file alone", async () => {
  await app.stop();
  for (const content of ["{ nope", JSON.stringify({ version: 2, notes: [] }), JSON.stringify({ version: 1 })]) {
    writeFileSync(file(), content);
    await assert.rejects(open(), /nothing was changed/);
    assert.equal(readFileSync(file(), "utf8"), content);
  }
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [] }));
  await open();
});

test("says so when a note cannot be written", async () => {
  await api.add("first");
  await app.stop();
  await open();
  const { chmodSync } = await import("node:fs");
  chmodSync(data, 0o500);
  try {
    assert.equal((await api.request("/api/notes/add", { url: "https://example.com", text: "second" })).status, 500);
    assert.equal((await api.all()).notes.length, 1);
  } finally {
    chmodSync(data, 0o700);
  }
});

test("will not run twice on the same port", async () => {
  const other = folder();
  await assert.rejects(start({ data: other, port: app.port }), /already in use/);
  remove(other);
  assert.equal((await api.add("first one still answers")).status, "saved");
});

test("tells the extension when its files change", async () => {
  const files = join(data, "extension");
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, "a.js"), "1");
  const first = (await api.call("/api/extension-version?browser=chrome")).version;
  writeFileSync(join(files, "a.js"), "2");
  const second = (await api.call("/api/extension-version?browser=chrome")).version;
  assert.ok(first && second && first !== second);
});

test("moves thousands of notes to the trash at once", async () => {
  await app.stop();
  const notes = Array.from({ length: 6000 }, (_, i) => ({ id: crypto.randomUUID(), text: `n${i}`, url: "https://one.com", createdAt: i }));
  writeFileSync(file(), JSON.stringify({ version: 1, notes }));
  await open();
  assert.equal((await api.call("/api/notes/delete-many", { ids: notes.map((n) => n.id) })).count, 6000);
  assert.deepEqual(readdirSync(bin()), ["Margin - 6000 notes.txt"]);
});

test("writes through a linked notes file, and refuses a link that leads nowhere", async () => {
  await api.add("first");
  await app.stop();
  const real = folder();
  renameSync(file(), join(real, "kept.json"));
  symlinkSync(join(real, "kept.json"), file());
  await open();
  await api.add("second");
  assert.ok(lstatSync(file()).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(join(real, "kept.json"), "utf8")).notes.length, 2);
  await app.stop();
  renameSync(join(real, "kept.json"), join(real, "moved.json"));
  await assert.rejects(open(), /nothing was changed/);
  assert.ok(lstatSync(file()).isSymbolicLink());
  renameSync(join(real, "moved.json"), join(real, "kept.json"));
  await open();
  remove(real);
});

test("does not rewrite the notes file just by starting", async () => {
  await api.add("quiet");
  await app.stop();
  const before = statSync(file()).ino;
  await open();
  assert.equal(statSync(file()).ino, before);
});

test("removes half-written copies left by a forced quit", async () => {
  await api.add("secret words");
  await app.stop();
  writeFileSync(`${file()}.sb-1234abcd-XyZ`, readFileSync(file()));
  await open();
  assert.deepEqual(readdirSync(data).filter((name) => name.includes(".sb-")), []);
});

test("survives impossible stacking numbers in a hand-edited file", async () => {
  await app.stop();
  const note = (id, z) => ({ id, text: id, url: "https://one.com/p", createdAt: 1, z, x: 1, y: 1, group: { id: "g", style: "fold", site: "one.com" } });
  writeFileSync(file(), `{"version":1,"notes":[${JSON.stringify(note("a", 0)).replace('"z":0', '"z":9223372036854775807')},${JSON.stringify(note("b", 0)).replace('"z":0', '"z":-9223372036854775808')}]}`);
  await open();
  assert.equal((await api.add("a", "https://one.com/p")).status, "duplicate");
  await api.call("/api/notes/flip", { id: "b" });
  const c = (await api.add("c", "https://one.com/p")).note;
  await api.place([c.id], "a");
  assert.equal((await api.all()).notes.length, 3);
});

test("keeps an earlier deleted note that has no deletion time for a full day", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [], deleted: [{ id: "a", text: "a", url: "https://one.com" }] }));
  await open();
  assert.equal(stored().deleted.length, 1);
});

test("a note whose design was retired gets a current one", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [{ id: "a", text: "a", url: "https://one.com", style: "floppy" }], sites: { "one.com": { style: "floppy" } } }));
  await open();
  const [note] = (await api.all()).notes;
  assert.ok(papers.includes(note.style), note.style);
  assert.ok(!holiday.includes(note.style));
});

test("a pile whose design was retired keeps one design for all its notes", async () => {
  await app.stop();
  const group = { id: "g", style: "floppy", site: "gone.com" };
  const note = (id, url, z) => ({ id, text: id, url, z, x: 1, y: 1, group });
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [note("a", "https://one.com/p", 1), note("b", "https://two.com/p", 2)] }));
  await open();
  const [first, second] = (await api.all()).notes.map((n) => n.group.style);
  assert.ok(papers.includes(first), first);
  assert.equal(second, first);
});

test("holiday designs are only used when chosen", async () => {
  for (let i = 0; i < 80; i++) await api.add(`site ${i}`, `https://site${i}.example`);
  const used = new Set((await api.all()).notes.map((n) => n.style));
  assert.ok(!holiday.some((style) => used.has(style)));
  const [first] = (await api.all()).notes;
  assert.equal((await api.request("/api/sites/customize", { site: first.site, style: "reindeer" })).status, 200);
  assert.equal((await api.all()).notes.find((n) => n.id === first.id).style, "reindeer");
});

test("Christmas designs are common until the 25th, then winter ones until New Year, then a few winter ones until March", async () => {
  const on = async (day, from) => {
    await app.stop();
    app = await start({ data, env: { MARGIN_TODAY: day } });
    api = client(app.address);
    for (let i = from; i < from + 40; i++) await api.add(`site ${i}`, `https://site${i}.example`);
    const styles = (await api.all()).notes.filter((n) => Number(/site(\d+)/.exec(n.url)[1]) >= from).map((n) => n.style);
    return { christmas: styles.filter((s) => christmas.includes(s)).length, winter: styles.filter((s) => winter.includes(s)).length };
  };
  const eve = await on("2026-12-24", 0);
  assert.ok(eve.christmas + eve.winter >= 12 && eve.christmas + eve.winter <= 36, JSON.stringify(eve));
  const after = await on("2026-12-28", 100);
  assert.equal(after.christmas, 0);
  assert.ok(after.winter >= 12 && after.winter <= 36, JSON.stringify(after));
  const january = await on("2027-01-10", 200);
  assert.equal(january.christmas, 0);
  assert.ok(january.winter >= 1 && january.winter <= 20, JSON.stringify(january));
  assert.deepEqual(await on("2027-04-10", 300), { christmas: 0, winter: 0 });
});

test("a long note saved by the earlier version can still be shortened", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [{ id: "a", text: "\u{1F600}".repeat(1500), url: "https://one.com" }] }));
  await open();
  assert.equal((await api.request("/api/notes/update", { id: "a", text: "\u{1F600}".repeat(1400) })).status, 200);
  assert.equal((await api.request("/api/notes/update", { id: "a", text: "\u{1F600}".repeat(1600) })).status, 400);
});

test("tells the window which website each note belongs to", async () => {
  await api.add("idn", "https://münchen.de/page");
  const { notes, sites } = await api.all();
  assert.ok(Object.hasOwn(sites, notes[0].site));
  assert.equal((await api.request("/api/sites/customize", { site: notes[0].site, accent: "#123456" })).status, 200);
});

test("previews the paper a new site will get", async () => {
  const preview = await api.call(`/api/style?url=${encodeURIComponent("https://new.com/page")}`);
  assert.equal((await api.add("x", "https://new.com/page")).note.style, preview.style);
});

const WEEK = 600_000;
const aged = (id, age, extra = {}) => ({ id, text: `${id} words`, url: `https://one.com/${id}`, createdAt: 1, touched: Date.now() - age, ...extra });
const reopen = async (notes, env = {}) => {
  await app.stop();
  if (notes) writeFileSync(file(), JSON.stringify({ version: 1, notes }));
  app = await start({ data, env: { MARGIN_TEST_DIR: data, MARGIN_TEST_WEEK: String(WEEK), ...env } });
  api = client(app.address);
};
const trashed = () => { try { return readdirSync(bin()); } catch { return []; } };
const ids = () => stored().notes.map((n) => n.id);
const eventually = async (check, message) => {
  for (let tries = 0; tries < 80; tries++) {
    if (check()) return;
    await wait(100);
  }
  assert.fail(message);
};

test("notes saved by version 1.1.0 start their week at the update, and keep everything", async () => {
  await app.stop();
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const group = { id: "g", style: "fold", site: "one.com" };
  const notes = [
    { id: "a", text: "first\nline", url: "https://one.com/a", title: "A", createdAt: monthAgo, style: "fold", x: 5, y: 600, z: 1, scale: 1.5, group },
    { id: "b", text: "second", url: "https://one.com/b", title: "B", createdAt: monthAgo, style: "fold", x: 5, y: 600, z: 0, scale: 1.5, group },
    { id: "c", text: "third", url: "https://two.com", title: "", createdAt: monthAgo, style: "receipt", z: 0 },
  ];
  const sites = { "one.com": { style: "fold", look: { paper: "#ffffff", accent: "#ff8800" } }, "two.com": { style: "receipt", accent: "#112233" } };
  writeFileSync(file(), JSON.stringify({ version: 1, notes, deleted: [], sites }));
  const before = Date.now();
  await open();
  const saved = stored();
  assert.deepEqual(saved.notes.map(({ touched, ...rest }) => rest), notes);
  assert.deepEqual(saved.sites, sites);
  assert.ok(saved.notes.every((n) => n.touched >= before && n.touched <= Date.now()));
  assert.ok((await api.all()).notes.every((n) => n.faded === undefined));
  await app.stop();
  await open();
  assert.deepEqual(stored().notes, saved.notes);
  assert.deepEqual(trashed(), []);
});

test("a missing or impossible time never expires a note early", async () => {
  const created = Date.now() - 90_000_000;
  const note = (id, extra) => ({ id, text: id, url: `https://one.com/${id}`, createdAt: created, ...extra });
  const future = Date.now() + 90_000_000;
  await reopen([note("none"), note("zero", { touched: 0 }), note("negative", { touched: -5 }), note("word", { touched: "soon" }), note("null", { touched: null }),
    note("seconds", { touched: Math.round(Date.now() / 1000) }), note("future", { touched: future }), note("old", { touched: Date.now() - WEEK - 1000, spared: true })]);
  const { notes } = await api.all();
  assert.deepEqual(notes.map((n) => n.id), ["none", "zero", "negative", "word", "null", "seconds", "future"]);
  assert.ok(notes.every((n) => n.faded === undefined), JSON.stringify(notes.map((n) => n.faded)));
  assert.equal(notes.at(-1).touched, future);
  assert.deepEqual(trashed(), ["Margin note - old.txt"]);
});

test("a note that ran out while Margin was closed stays one more day, only once", async () => {
  await reopen([aged("late", WEEK * 3)]);
  const day = WEEK / 7;
  const [note] = (await api.all()).notes;
  assert.ok(note.faded >= 0.85 && note.faded < 0.87, `${note.faded}`);
  assert.ok(Math.abs(stored().notes[0].touched - (Date.now() - WEEK + day)) < 5000);
  assert.deepEqual(trashed(), []);
  await reopen([{ ...stored().notes[0], touched: Date.now() - WEEK - 1000 }]);
  assert.deepEqual((await api.all()).notes, []);
  assert.deepEqual(trashed(), ["Margin note - late words.txt"]);
});

test("a new week brings back the one extra day", async () => {
  await reopen([aged("again", WEEK / 2, { spared: true })]);
  await api.call("/api/notes/touch", { id: "again" });
  assert.equal(stored().notes[0].spared, undefined);
});

test("a note fades over its week, then moves to the Trash when Margin opens", async () => {
  await reopen([aged("new", 0), aged("half", WEEK / 2), aged("nearly", WEEK - 5000), aged("over", WEEK + 1000, { spared: true })]);
  assert.deepEqual(ids(), ["new", "half", "nearly"]);
  assert.deepEqual(trashed(), ["Margin note - over words.txt"]);
  assert.equal(readFileSync(join(bin(), "Margin note - over words.txt"), "utf8"), "over words\n\nhttps://one.com/over\n");
  const faded = (await api.all()).notes.map((n) => n.faded ?? 0);
  assert.equal(faded[0], 0);
  assert.ok(faded[1] >= 0.5 && faded[1] <= 0.52, `${faded}`);
  assert.ok(faded[2] >= 0.98 && faded[2] < 1, `${faded}`);
});

test("old notes move to the Trash while Margin keeps running", async () => {
  await reopen([], { MARGIN_TEST_WEEK: "1500" });
  const a = (await api.add("short lived")).note;
  assert.deepEqual(ids(), [a.id]);
  await eventually(() => ids().length === 0, "still there");
  assert.deepEqual(trashed(), ["Margin note - short lived.txt"]);
});

test("editing, clicking or saving again starts a new week, and moving or flipping does not", async () => {
  await reopen([aged("edited", WEEK / 2), aged("clicked", WEEK / 2), aged("saved", WEEK / 2), aged("moved", WEEK / 2), aged("under", WEEK / 2)]);
  const touched = () => Object.fromEntries(stored().notes.map((n) => [n.id, n.touched]));
  const before = touched();
  await api.place(["moved"], null, 5, 500);
  await api.place(["under"], "moved");
  await api.call("/api/notes/flip", { id: "under" });
  await api.call("/api/sites/customize", { site: "one.com", accent: "#123456" });
  await api.place(["under"], null, 90, 500);
  assert.deepEqual(touched(), before);
  const start = Date.now();
  assert.equal((await api.request("/api/notes/update", { id: "edited", text: "changed" })).status, 200);
  assert.equal((await api.request("/api/notes/touch", { id: "clicked" })).status, 200);
  assert.equal((await api.add("saved words", "https://one.com/saved")).status, "duplicate");
  const after = touched();
  for (const id of ["edited", "clicked", "saved"]) assert.ok(after[id] >= start, id);
  for (const id of ["moved", "under"]) assert.equal(after[id], before[id], id);
  assert.deepEqual((await api.all()).notes.map((n) => n.faded ?? 0).slice(0, 3), [0, 0, 0]);
  assert.equal((await api.request("/api/notes/touch", { id: "no" })).status, 404);
});

test("keeps an old note while the Trash cannot be used", async () => {
  await app.stop();
  writeFileSync(bin(), "not a folder");
  await reopen([aged("stay", WEEK + 1000, { spared: true })]);
  assert.deepEqual((await api.all()).notes.map((n) => n.id), ["stay"]);
  assert.deepEqual(ids(), ["stay"]);
  assert.deepEqual(readdirSync(join(data, "Trashed")), []);
  remove(bin());
  await api.all();
  assert.deepEqual(ids(), []);
  assert.equal(trashed().length, 1);
});

test("does not fill the Trash while the notes file cannot be written", async () => {
  const elsewhere = folder();
  await reopen([], { MARGIN_TEST_WEEK: "1000", MARGIN_TRASH: elsewhere });
  await api.add("stuck");
  chmodSync(data, 0o500);
  try {
    await wait(1800);
    assert.equal((await api.all()).notes.length, 1);
    assert.deepEqual(readdirSync(elsewhere), []);
  } finally {
    chmodSync(data, 0o700);
  }
  await eventually(() => ids().length === 0, "still there");
  assert.deepEqual(readdirSync(elsewhere), ["Margin note - stuck.txt"]);
  remove(elsewhere);
});

test("the week cannot be shortened outside a test", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [aged("kept", 6 * 24 * 60 * 60 * 1000), aged("gone", 8 * 24 * 60 * 60 * 1000, { spared: true })] }));
  app = await start({ data, env: { MARGIN_TEST_WEEK: "1" } });
  api = client(app.address);
  await wait(500);
  assert.deepEqual((await api.all()).notes.map((n) => n.id), ["kept"]);
});

test("with fading switched off, nothing fades or moves to the Trash", async () => {
  const suite = `local.margin.test.off.${process.pid}`;
  execFileSync("defaults", ["write", suite, "fading", "-bool", "false"]);
  try {
    await reopen([aged("half", WEEK / 2), aged("over", WEEK * 3)], { MARGIN_SETTINGS: suite });
    const { notes } = await api.all();
    assert.deepEqual(notes.map((n) => [n.id, n.faded]), [["half", undefined], ["over", undefined]]);
    assert.deepEqual(trashed(), []);
  } finally {
    execFileSync("defaults", ["delete", suite]);
  }
});
