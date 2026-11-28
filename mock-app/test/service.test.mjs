import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, lstatSync, readdirSync, renameSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { start, client, folder, remove, types, wait } from "./helpers.mjs";

let data;
let app;
let api;
const open = async () => { app = await start({ data }); api = client(app.address); };
const file = () => join(data, "notes.json");
const stored = () => JSON.parse(readFileSync(file(), "utf8"));
const papers = JSON.parse(/ {2}families: (.*),\n/.exec(types())[1]).flatMap(([, list]) => list.map(([slug]) => slug));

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
  const everyday = papers.filter((paper) => !["reindeer", "ribbon", "holly"].includes(paper));
  for (let i = 0; i < everyday.length; i++) await api.add("x", `https://site${i}.com`);
  const { notes } = await api.all();
  assert.equal(new Set(notes.map((n) => n.style)).size, everyday.length);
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

test("deleted notes can be restored, and do not block saving the text again", async () => {
  const a = (await api.add("a")).note;
  const b = (await api.add("b")).note;
  await api.place([a.id], null);
  await api.place([b.id], a.id);
  await api.call("/api/notes/delete", { id: b.id });
  let state = await api.all();
  assert.deepEqual(state.deleted.map((n) => n.id), [b.id]);
  assert.ok(!state.notes[0].group);
  await api.call("/api/notes/restore", { ids: [b.id] });
  state = await api.all();
  assert.equal(state.deleted.length, 0);
  assert.equal(state.notes[0].group.id, state.notes[1].group.id);
  assert.equal((await api.call("/api/notes/delete-many", { ids: [a.id, b.id, "no"] })).count, 2);
  assert.equal((await api.add("a")).status, "saved");
  assert.equal((await api.call("/api/notes/restore", { ids: ["no"] })).count, 0);
});

test("removes a deleted note for good after 24 hours", async () => {
  const a = (await api.add("old words")).note;
  const b = (await api.add("new words")).note;
  await api.call("/api/notes/delete-many", { ids: [a.id, b.id] });
  await app.stop();
  const saved = stored();
  saved.deleted.find((n) => n.id === a.id).deletedAt -= 24 * 60 * 60 * 1000 + 1;
  saved.deleted.find((n) => n.id === b.id).deletedAt -= 23 * 60 * 60 * 1000;
  writeFileSync(file(), JSON.stringify(saved));
  await open();
  assert.deepEqual((await api.all()).deleted.map((n) => n.id), [b.id]);
  assert.ok(!readFileSync(file(), "utf8").includes("old words"));
});

test("removes an expired note while it is running", async () => {
  const a = (await api.add("soon gone")).note;
  await api.call("/api/notes/delete", { id: a.id });
  await app.stop();
  const saved = stored();
  saved.deleted[0].deletedAt -= 24 * 60 * 60 * 1000 - 1500;
  writeFileSync(file(), JSON.stringify(saved));
  await open();
  assert.equal((await api.all()).deleted.length, 1);
  await wait(1800);
  assert.equal((await api.all()).deleted.length, 0);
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
  const { notes, deleted, sites } = await api.all();
  assert.deepEqual(notes.map((n) => n.text), ["a", "b", "c"]);
  assert.equal(sites["one.com"].style, "fold");
  assert.equal(sites["two.com"].style, "boarding");
  assert.deepEqual(notes[1].look, { paper: "#ffffff", accent: "#112233" });
  assert.equal(notes[0].group.site, "one.com");
  assert.equal(notes[0].group.style, "fold");
  assert.ok(papers.includes(notes[2].style));
  assert.deepEqual(deleted, []);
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

test("deletes and restores thousands of notes at once", async () => {
  await app.stop();
  const notes = Array.from({ length: 6000 }, (_, i) => ({ id: crypto.randomUUID(), text: `n${i}`, url: "https://one.com", createdAt: i }));
  writeFileSync(file(), JSON.stringify({ version: 1, notes }));
  await open();
  const ids = notes.map((n) => n.id);
  assert.equal((await api.call("/api/notes/delete-many", { ids })).count, 6000);
  assert.equal((await api.call("/api/notes/restore", { ids })).count, 6000);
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

test("keeps a deleted note that has no deletion time for a full day", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [], deleted: [{ id: "a", text: "a", url: "https://one.com" }] }));
  await open();
  assert.equal((await api.all()).deleted.length, 1);
});

test("a note whose design was retired gets a current one", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [{ id: "a", text: "a", url: "https://one.com", style: "floppy" }], sites: { "one.com": { style: "floppy" } } }));
  await open();
  const [note] = (await api.all()).notes;
  assert.ok(papers.includes(note.style), note.style);
  assert.ok(!["reindeer", "ribbon", "holly"].includes(note.style));
});

test("holiday designs are only used when chosen", async () => {
  for (let i = 0; i < 80; i++) await api.add(`site ${i}`, `https://site${i}.example`);
  const used = new Set((await api.all()).notes.map((n) => n.style));
  assert.ok(!["reindeer", "ribbon", "holly"].some((style) => used.has(style)));
  const [first] = (await api.all()).notes;
  assert.equal((await api.request("/api/sites/customize", { site: first.site, style: "reindeer" })).status, 200);
  assert.equal((await api.all()).notes.find((n) => n.id === first.id).style, "reindeer");
});

test("restores a note into its group without pulling the group apart", async () => {
  const [a, b, c, d] = await Promise.all(["a", "b", "c", "d"].map(async (t) => (await api.add(t)).note));
  await api.place([a.id], null, 100, 500);
  for (const note of [b, c, d]) await api.place([note.id], a.id, 100, 500);
  await api.call("/api/notes/delete", { id: d.id });
  await api.place([a.id], null, 900, 200);
  await api.call("/api/notes/restore", { ids: [d.id] });
  const { notes } = await api.all();
  const find = (id) => notes.find((n) => n.id === id);
  assert.ok(!find(a.id).group);
  assert.equal(find(d.id).group.id, find(b.id).group.id);
  assert.deepEqual([find(d.id).x, find(d.id).y], [100, 500]);
  assert.ok(find(d.id).z > find(b.id).z && find(d.id).z > find(c.id).z);
});

test("restoring a whole stack keeps its order", async () => {
  const made = [];
  for (const text of ["a", "b", "c", "d"]) made.push((await api.add(text)).note);
  await api.place([made[0].id], null, 100, 500);
  for (const note of [made[2], made[3], made[1]]) await api.place([note.id], made[0].id, 100, 500);
  const order = async () => (await api.all()).notes.sort((x, y) => x.z - y.z).map((n) => n.text);
  const before = await order();
  await api.call("/api/notes/delete-many", { ids: made.map((n) => n.id) });
  await api.call("/api/notes/restore", { ids: made.map((n) => n.id) });
  assert.deepEqual(await order(), before);
  assert.equal(new Set((await api.all()).notes.map((n) => n.group?.id)).size, 1);
});

test("restored notes go where their group is now", async () => {
  const [a, b, c] = [(await api.add("a")).note, (await api.add("b")).note, (await api.add("c")).note];
  await api.place([a.id], null, 100, 500);
  for (const note of [b, c]) await api.place([note.id], a.id, 100, 500);
  await api.call("/api/notes/delete-many", { ids: [a.id, b.id] });
  await api.place([c.id], null, 900, 200);
  await api.call("/api/notes/restore", { ids: [a.id, b.id] });
  const { notes } = await api.all();
  assert.equal(new Set(notes.map((n) => n.group?.id)).size, 1);
  assert.deepEqual([...new Set(notes.map((n) => `${n.x},${n.y}`))], ["900,200"]);
});

test("restoring one note never pulls separated notes back together", async () => {
  const made = [];
  for (const text of ["a", "b", "c", "d", "e"]) made.push((await api.add(text)).note);
  await api.place([made[0].id], null, 100, 500);
  for (const note of made.slice(1)) await api.place([note.id], made[0].id, 100, 500);
  await api.call("/api/notes/delete-many", { ids: [made[0].id, made[1].id] });
  for (const [i, note] of made.slice(2).entries()) await api.place([note.id], null, 200 + i * 300, 200);
  await api.call("/api/notes/restore", { ids: [made[0].id] });
  const { notes } = await api.all();
  assert.equal(notes.filter((n) => n.group).length, 2);
  for (const note of notes.filter((n) => n.group)) assert.equal(note.x, notes.find((n) => n.group).x);
  assert.deepEqual(notes.filter((n) => !n.group).map((n) => n.x).sort(), [500, 800]);
});

test("notes deleted together join up again when restored one at a time", async () => {
  const made = [];
  for (const text of ["a", "b", "c"]) made.push((await api.add(text)).note);
  await api.place([made[0].id], null, 100, 500);
  for (const note of made.slice(1)) await api.place([note.id], made[0].id, 100, 500);
  await api.call("/api/notes/delete-many", { ids: made.map((n) => n.id) });
  for (const note of made) await api.call("/api/notes/restore", { ids: [note.id] });
  const { notes } = await api.all();
  assert.equal(notes.filter((n) => n.group).length, 3);
  assert.equal(new Set(notes.map((n) => n.group.id)).size, 1);
});

test("restoring most of a big stack puts the one left behind back too", async () => {
  await app.stop();
  const group = { id: "g", style: "fold", site: "one.com" };
  const notes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, text: `n${i}`, url: "https://one.com", createdAt: i, z: i, x: 1, y: 1, group }));
  writeFileSync(file(), JSON.stringify({ version: 1, notes }));
  await open();
  const ids = notes.slice(0, 29).map((n) => n.id);
  await api.call("/api/notes/delete-many", { ids });
  await api.call("/api/notes/restore", { ids });
  const back = (await api.all()).notes;
  assert.equal(back.filter((n) => n.group).length, 30);
});

test("a long note saved by the earlier version can still be shortened", async () => {
  await app.stop();
  writeFileSync(file(), JSON.stringify({ version: 1, notes: [{ id: "a", text: "\u{1F600}".repeat(1500), url: "https://one.com" }] }));
  await open();
  assert.equal((await api.request("/api/notes/update", { id: "a", text: "\u{1F600}".repeat(1400) })).status, 200);
  assert.equal((await api.request("/api/notes/update", { id: "a", text: "\u{1F600}".repeat(1600) })).status, 400);
});

test("a deleted stack does not swell the notes file", async () => {
  await app.stop();
  const group = { id: "g", style: "fold", site: "one.com" };
  const notes = Array.from({ length: 600 }, (_, i) => ({ id: crypto.randomUUID(), text: `n${i}`, url: "https://one.com", createdAt: i, z: i, x: 1, y: 1, group }));
  writeFileSync(file(), JSON.stringify({ version: 1, notes }));
  await open();
  await api.call("/api/notes/delete-many", { ids: notes.map((n) => n.id) });
  assert.ok(statSync(file()).size < 2_000_000, String(statSync(file()).size));
  await api.call("/api/notes/restore", { ids: notes.map((n) => n.id) });
  const back = (await api.all()).notes;
  assert.equal(new Set(back.map((n) => n.group?.id)).size, 1);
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
