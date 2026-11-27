import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ankiText } from "../server/anki.mjs";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { dayKey } from "../server/core.mjs";
import { seed, sampleCards } from "./fixtures.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "learn-export-"));

async function boot({ cards, ...options } = {}) {
  const downloadsDir = temp();
  const revealed = [];
  const server = await startServer({ port: 0, dataDir: seed(temp(), cards), ai: fakeAi(10), downloadsDir, reveal: (file) => revealed.push(file), ...options });
  const call = async (path, body, headers = { "x-learn": "1" }) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
    return { status: response.status, body: await response.json() };
  };
  return { server, call, downloadsDir, revealed };
}

test("the Anki file has one tab separated row a card with quotes escaped", () => {
  const [card] = sampleCards();
  const text = ankiText([{ ...card, id: "alpha", question: 'Why "quote"\tthis?', answer: "Line one.\nLine two." }]);
  const lines = text.trim().split("\n");
  assert.deepEqual(lines.slice(0, 2), ["#separator:tab", "#html:false"]);
  assert.deepEqual(lines.at(-1).split("\t"), ["alpha", '"Why ""quote"" this?"', "Line one. Line two.", "learn"]);
});

test("export writes the checked cards into Downloads and shows the file", async (t) => {
  const [a, b, c] = sampleCards();
  const cards = [a, b, { ...c, pending: true }];
  const { server, call, downloadsDir, revealed } = await boot({ cards });
  t.after(() => server.close());
  const reply = await call("/api/export");
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { file: `learn-anki-${dayKey(Date.now())}.txt`, count: 2, waiting: 1 });
  assert.deepEqual(readdirSync(downloadsDir), [reply.body.file]);
  assert.equal(readFileSync(join(downloadsDir, reply.body.file), "utf8"), ankiText([a, b]));
  assert.deepEqual(revealed, [join(downloadsDir, reply.body.file)]);
});

test("export never writes over a file that is there", async (t) => {
  const { server, call, downloadsDir } = await boot();
  t.after(() => server.close());
  const day = dayKey(Date.now());
  writeFileSync(join(downloadsDir, `learn-anki-${day}.txt`), "my own notes");
  const names = [];
  for (let i = 0; i < 3; i++) names.push((await call("/api/export")).body.file);
  assert.deepEqual(names, [`learn-anki-${day}-2.txt`, `learn-anki-${day}-3.txt`, `learn-anki-${day}-4.txt`]);
  assert.equal(readFileSync(join(downloadsDir, `learn-anki-${day}.txt`), "utf8"), "my own notes");
});

test("export says why when there is nothing to export or nowhere to put it", async (t) => {
  const none = await boot({ cards: sampleCards().map((card) => ({ ...card, pending: true })) });
  const nowhere = await boot({ downloadsDir: join(temp(), "missing") });
  const unasked = await boot({ downloadsDir: undefined });
  t.after(() => Promise.all([none, nowhere, unasked].map((s) => s.server.close())));
  const empty = await none.call("/api/export");
  assert.deepEqual([empty.status, readdirSync(none.downloadsDir)], [400, []]);
  assert.match(empty.body.error, /no checked cards/);
  const failed = await nowhere.call("/api/export");
  assert.equal(failed.status, 500);
  assert.match(failed.body.error, /Could not write to your Downloads folder/);
  assert.equal(nowhere.revealed.length, 0);
  // A server that was not given a folder writes nowhere.
  assert.equal((await unasked.call("/api/export")).status, 404);
});

test("a web page cannot start an export", async (t) => {
  const { server, call, downloadsDir } = await boot();
  t.after(() => server.close());
  assert.equal((await call("/api/export", {}, {})).status, 403);
  assert.equal((await call("/api/export", {}, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
  assert.deepEqual(readdirSync(downloadsDir), []);
});

// The service as start.sh runs it, with a stand-in for the Mac's "open" so no window appears.
async function service(t, env) {
  const bin = temp();
  const log = join(bin, "opened");
  writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$@" >> "${log}"\n`);
  chmodSync(join(bin, "open"), 0o755);
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server/server.mjs", import.meta.url))], {
    env: { PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: temp(), LEARN_PORT: "0", LEARN_AI: "fake", LEARN_DATA: seed(temp()), ...env },
  });
  t.after(() => child.kill());
  const port = await new Promise((done, fail) => {
    child.stdout.on("data", (data) => { const found = /127\.0\.0\.1:(\d+)/.exec(data); if (found) done(found[1]); });
    child.on("exit", () => fail(new Error("the service stopped")));
  });
  const post = () => fetch(`http://127.0.0.1:${port}/api/export`, { method: "POST", headers: { "x-learn": "1" }, body: "{}" });
  return { post, opened: () => readFileSync(log, "utf8") };
}

test("a service on a test data folder writes into no Downloads folder", async (t) => {
  const { post } = await service(t, {});
  assert.equal((await post()).status, 404);
});

test("the running service writes the export and reveals it in the Finder", async (t) => {
  const downloads = temp();
  const { post, opened } = await service(t, { LEARN_DOWNLOADS: downloads });
  const { file } = await (await post()).json();
  assert.deepEqual(readdirSync(downloads), [basename(file)]);
  for (let i = 0; i < 40; i++) {
    await new Promise((done) => setTimeout(done, 50));
    try { if (opened()) break; } catch {}
  }
  assert.equal(opened().trim(), `-R ${join(downloads, file)}`);
});
