import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../server/server.mjs";
import { STYLES } from "../server/core.mjs";

let directory;
let server;
const start = async () => { server = await startServer({ port: 0, dataDir: directory }); };
const request = (path, body, headers = { "x-learn": "1" }) =>
  fetch(`http://127.0.0.1:${server.port}${path}`, { headers: { ...headers, connection: "close" }, ...(body && { method: "POST", body: JSON.stringify(body) }) });
const call = async (path, body) => (await request(path, body)).json();
const add = (text, url = "https://example.com/a", look) => call("/api/notes/add", { url, text, look, title: "A page" });
const all = () => call("/api/notes");
const place = (ids, onto, x = 10, y = 500) => call("/api/notes/place", { ids, onto, x, y });

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "margin-"));
  await start();
});
afterEach(async () => {
  await server.close();
  rmSync(directory, { recursive: true, force: true });
});

test("saves the exact text with its link, once for each page", async () => {
  assert.equal((await add("  Keep this  ")).status, "saved");
  assert.equal((await add("keep this")).status, "duplicate");
  assert.equal((await add("keep this", "https://example.com/b")).status, "saved");
  const { notes } = await all();
  assert.deepEqual(notes.map((n) => [n.text, n.url]), [["Keep this", "https://example.com/a"], ["keep this", "https://example.com/b"]]);
});

test("refuses empty notes, other addresses and requests without the header", async () => {
  assert.equal((await request("/api/notes/add", { url: "https://example.com", text: "  " })).status, 400);
  assert.equal((await request("/api/notes/add", { url: "file:///etc/passwd", text: "x" })).status, 400);
  assert.equal((await request("/api/notes", undefined, {})).status, 403);
  assert.equal((await request("/api/notes", undefined, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
});

test("notes from one site share a type and colour, and another site gets another type", async () => {
  const look = { paper: "#ffffff", accent: "#ff8800" };
  const a = (await add("one", "https://www.one.com/x", look)).note;
  const b = (await add("two", "https://one.com/y", { paper: "#000000", accent: "#00ff00" })).note;
  const c = (await add("three", "https://two.com", { paper: "red", accent: "url(x)" })).note;
  assert.equal(a.style, b.style);
  assert.notEqual(a.style, c.style);
  assert.ok(STYLES.includes(c.style));
  const { notes } = await all();
  assert.deepEqual(notes.map((n) => n.look), [look, look, null]);
});

test("offers at least 50 types, all different", () => {
  assert.ok(STYLES.length >= 50);
  assert.equal(new Set(STYLES).size, STYLES.length);
});

test("groups notes dropped onto each other and moves them together", async () => {
  const a = (await add("a")).note;
  const b = (await add("b", "https://other.com")).note;
  await place([a.id], null, 1, 1);
  await place([b.id], a.id, 40, 300);
  let { notes } = await all();
  assert.equal(notes[0].group.id, notes[1].group.id);
  assert.equal(notes[1].group.style, a.style);
  await place(notes.map((n) => n.id), null, 70, 200);
  notes = (await all()).notes;
  assert.ok(notes[0].group && notes.every((n) => n.x === 70 && n.y === 200));
  await place([b.id], null, 400, 200);
  assert.deepEqual((await all()).notes.map((n) => n.group), [null, null]);
});

test("deleted notes can be restored, and do not block saving the text again", async () => {
  const a = (await add("a")).note;
  const b = (await add("b")).note;
  await place([a.id], null);
  await place([b.id], a.id);
  await call("/api/notes/delete", { id: b.id });
  assert.deepEqual((await all()).deleted.map((n) => n.id), [b.id]);
  await call("/api/notes/restore", { ids: [b.id] });
  const back = await all();
  assert.equal(back.deleted.length, 0);
  assert.equal(back.notes[0].group.id, back.notes[1].group.id);
  assert.equal((await call("/api/notes/delete-many", { ids: [a.id, b.id] })).count, 2);
  assert.equal((await add("a")).status, "saved");
});

test("removes a deleted note for good after 24 hours", async () => {
  const a = (await add("old")).note;
  const b = (await add("new")).note;
  await call("/api/notes/delete-many", { ids: [a.id, b.id] });
  await server.close();
  const file = join(directory, "notes.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.deleted.find((n) => n.id === a.id).deletedAt -= 24 * 60 * 60 * 1000 + 1;
  writeFileSync(file, JSON.stringify(data));
  await start();
  assert.deepEqual((await all()).deleted.map((n) => n.id), [b.id]);
  assert.ok(!readFileSync(file, "utf8").includes('"old"'));
});

test("keeps notes across a restart and leaves a broken file alone", async () => {
  await add("stays");
  await server.close();
  await start();
  assert.equal((await all()).notes[0].text, "stays");
  await server.close();
  writeFileSync(join(directory, "notes.json"), "{ nope");
  await assert.rejects(start(), /nothing was changed/);
  assert.equal(readFileSync(join(directory, "notes.json"), "utf8"), "{ nope");
  writeFileSync(join(directory, "notes.json"), JSON.stringify({ version: 1, notes: [] }));
  await start();
});
