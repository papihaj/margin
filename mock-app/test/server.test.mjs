import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { newCard, DAY } from "../server/core.mjs";
import { seed, sampleCards } from "./fixtures.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "learn-test-"));
const onDisk = (dataDir) => JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8"));

async function boot({ seeded, ...options } = {}) {
  const dataDir = options.dataDir ?? temp();
  if (seeded) seed(dataDir);
  const server = await startServer({ port: 0, dataDir, ai: fakeAi(20), ...options });
  const base = `http://127.0.0.1:${server.port}`;
  const call = async (path, body, headers = { "x-learn": "1" }) => {
    const response = await fetch(base + path, body === undefined ? { headers } : { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { server, call, dataDir, base };
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const capture = { url: "https://blog.example/post", title: "Post", highlight: "context window", context: "A long result fills the context window and leaves less room for the next step." };

test("capture writes a waiting card, saves it to disk, and shows it again until it is checked", async (t) => {
  const { server, call, dataDir } = await boot({ ai: fakeAi(300) });
  t.after(() => server.close());
  const first = await call("/api/capture", capture);
  assert.equal(first.body.status, "writing");
  assert.equal((await call("/api/capture", capture)).body.status, "duplicate");
  assert.equal((await call("/api/state")).body.count, 0);
  await wait(450);
  const job = (await call(`/api/job?id=${first.body.jobId}`)).body;
  assert.equal(job.status, "added");
  assert.deepEqual(onDisk(dataDir).cards.map((c) => c.pending), [true]);

  await call("/api/hold", { id: job.card.id, question: "Why mine?", answer: "Because." });
  const again = (await call("/api/capture", { ...capture, url: `${capture.url}#later`, highlight: "Context Window" })).body;
  assert.equal(again.status, "waiting");
  const shown = (await call(`/api/job?id=${again.jobId}`)).body;
  assert.deepEqual([shown.status, shown.card], ["added", { id: job.card.id, question: "Why mine?", answer: "Because." }]);
  assert.equal(onDisk(dataDir).cards.length, 1);

  await call("/api/accept", { id: job.card.id });
  assert.equal((await call("/api/capture", capture)).body.status, "duplicate");
});

test("a card deleted while the page waits for it is reported as gone", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const { jobId } = (await call("/api/capture", capture)).body;
  await wait(120);
  await call("/api/cards/delete", { id: (await call(`/api/job?id=${jobId}`)).body.card.id });
  const gone = await call(`/api/job?id=${jobId}`);
  assert.deepEqual([gone.status, gone.body.error], [404, "That card is gone."]);
  assert.equal((await call("/api/capture", capture)).body.status, "writing");
  await wait(120);
});

test("declined and failed drafts add nothing and say why", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const thin = await call("/api/capture", { ...capture, highlight: "{}", context: "{}" });
  const broken = await call("/api/capture", { ...capture, highlight: "[fail] thing" });
  await wait(120);
  const declined = (await call(`/api/job?id=${thin.body.jobId}`)).body;
  const failed = (await call(`/api/job?id=${broken.body.jobId}`)).body;
  assert.deepEqual([declined.status, failed.status], ["declined", "failed"]);
  assert.ok(declined.message && failed.message);
  assert.deepEqual([(await call("/api/state")).body.view.kind, (await call("/api/cards")).body.cards.length], ["rest", 0]);
});

test("cards survive a restart, waiting or checked", async () => {
  const first = await boot();
  const { jobId } = (await first.call("/api/capture", capture)).body;
  await wait(120);
  const { id } = (await first.call(`/api/job?id=${jobId}`)).body.card;
  await first.server.close();
  const second = await boot({ dataDir: first.dataDir });
  assert.deepEqual([(await second.call("/api/state")).body.count, (await second.call("/api/cards")).body.cards.map((c) => c.pending)], [0, [true]]);
  await second.call("/api/accept", { id });
  await second.server.close();
  const third = await boot({ dataDir: first.dataDir });
  assert.equal((await third.call("/api/state")).body.count, 1);
  await third.server.close();
});

test("a first start makes no cards of its own", async (t) => {
  const { server, call, dataDir } = await boot();
  t.after(() => server.close());
  await wait(300);
  assert.deepEqual((await call("/api/cards")).body.cards, []);
  assert.equal(existsSync(join(dataDir, "cards.json")), false);
});

// Cards as the version with the ten minute wait saved them.
const olderCards = () => {
  const [a, b, c] = sampleCards();
  return [
    { ...a, terms: ["tool name"], kept: false, pendingUntil: Date.now() + 5 * 60_000 },
    { ...b, terms: [], kept: false, pendingUntil: Date.now() - DAY },
    { ...c, terms: [], kept: true },
  ];
};

test("cards saved by the earlier version are moved over once, keeping everything else", async () => {
  const cards = olderCards();
  const dataDir = seed(temp(), cards);
  const first = await boot({ dataDir });
  const listed = (await first.call("/api/cards")).body.cards;
  assert.deepEqual(listed.map((c) => c.pending), [true, true, false]);
  assert.equal((await first.call("/api/state")).body.count, 1);
  await first.server.close();
  const written = onDisk(dataDir).cards;
  // A card never checked is waiting, even when its old wait has ended, and drops the stale mark.
  const expected = cards.map(({ pendingUntil, ...card }) => {
    if (card.kept) return card;
    const { kept, ...rest } = card;
    return { ...rest, pending: true };
  });
  assert.deepEqual(written, expected);
  // Long after the old wait would have ended, it is still waiting.
  const second = await boot({ dataDir });
  assert.equal((await second.call("/api/state")).body.count, 1);
  await second.server.close();
});

test("a card file with nothing to move over is left exactly as it was", async () => {
  const dataDir = temp();
  const file = join(dataDir, "cards.json");
  const text = JSON.stringify({ version: 1, cards: sampleCards().map((c) => ({ ...c, terms: ["kept"], kept: true })), daily: { date: "", reviewed: 0 } });
  writeFileSync(file, text);
  const { server, call } = await boot({ dataDir });
  await call("/api/state");
  await server.close();
  assert.equal(readFileSync(file, "utf8"), text);
});

test("a second copy that cannot start does not rewrite the cards", async () => {
  const dataDir = seed(temp(), olderCards());
  const before = readFileSync(join(dataDir, "cards.json"), "utf8");
  const taken = createServer();
  await new Promise((done) => taken.listen(0, "127.0.0.1", done));
  await assert.rejects(boot({ dataDir, port: taken.address().port }), /EADDRINUSE/);
  assert.equal(readFileSync(join(dataDir, "cards.json"), "utf8"), before);
  taken.close();
});

test("a damaged card file stops startup and is left untouched", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "learn-test-"));
  writeFileSync(join(dataDir, "cards.json"), "{ half");
  await assert.rejects(boot({ dataDir }), /nothing was changed/);
  assert.equal(readFileSync(join(dataDir, "cards.json"), "utf8"), "{ half");
  rmSync(dataDir, { recursive: true });
});

test("a stale key press for a replaced card is ignored", async (t) => {
  const { server, call } = await boot({ seeded: true });
  t.after(() => server.close());
  const taken = (await call("/api/action", { type: "take" })).body;
  await call("/api/action", { type: "delete", cardId: "someone-else" });
  const after = (await call("/api/action", { type: "delete", cardId: "someone-else" })).body;
  assert.equal(after.count, taken.count);
});

test("web pages cannot read or change cards", async (t) => {
  const { server, call, base } = await boot({ seeded: true });
  t.after(() => server.close());
  assert.equal((await call("/api/state", undefined, {})).status, 403);
  assert.equal((await call("/api/state", undefined, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/api/state", undefined, { "x-learn": "1", origin: "null" })).status, 403);
  assert.equal((await call("/api/state", undefined, { "x-learn": "1", origin: "chrome-extension://abc" })).status, 200);
  const preflight = await fetch(`${base}/api/capture`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-headers": "x-learn" } });
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  // A renamed host is how a hostile site would try to reach this server.
  const status = await new Promise((done) => request({ port: server.port, host: "127.0.0.1", path: "/api/state", headers: { host: "evil.example", "x-learn": "1" } }, (r) => done(r.statusCode)).end());
  assert.equal(status, 403);
});

test("bad input is refused without crashing the service", async (t) => {
  const { server, call, base } = await boot({ seeded: true });
  t.after(() => server.close());
  assert.equal((await call("/api/capture", "not json")).status, 400);
  assert.equal((await call("/api/capture", "[1]")).status, 400);
  assert.equal((await call("/api/capture", "null")).status, 400);
  assert.equal((await call("/api/capture", { ...capture, url: "javascript:alert(1)" })).status, 400);
  assert.equal((await call("/api/capture", { ...capture, highlight: "   " })).status, 400);
  assert.equal((await call("/api/action", { type: "written", card: {} })).status, 400);
  assert.equal((await call("/api/action", { type: "accept", id: "sample-names" })).status, 400);
  assert.equal((await call("/api/capture", { ...capture, context: "x".repeat(1_500_000) })).status, 413);
  assert.equal((await fetch(`${base}/../server/core.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/constructor`)).status, 404);
  assert.equal((await call("/api/state")).status, 200);
});

test("only three cards are written at once", async (t) => {
  const { server, call } = await boot({ ai: fakeAi(200) });
  t.after(() => server.close());
  const results = [];
  for (const n of [1, 2, 3, 4]) results.push((await call("/api/capture", { ...capture, highlight: `idea number ${n}` })).status);
  assert.deepEqual(results, [200, 200, 200, 429]);
  await wait(300);
});

test("every card can be listed, edited, deleted and brought back", async (t) => {
  const { server, call, dataDir } = await boot({ seeded: true });
  t.after(() => server.close());
  const { cards } = (await call("/api/cards")).body;
  assert.equal(cards.length, 3);
  const id = cards[0].id;
  assert.equal((await call("/api/cards/update", { id, question: "Changed?", answer: "Yes." })).status, 200);
  assert.equal(JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8")).cards[0].question, "Changed?");
  assert.equal((await call("/api/cards/update", { id, question: "", answer: "Yes." })).status, 400);
  assert.equal((await call("/api/cards/update", { id: "nope", question: "Q?", answer: "A." })).status, 404);
  await call("/api/cards/delete", { id });
  assert.equal((await call("/api/cards")).body.cards.length, 2);
  assert.equal((await call("/api/cards/restore", { id })).status, 200);
  assert.equal((await call("/api/cards")).body.cards[0].question, "Changed?");
  assert.equal((await call("/api/cards", undefined, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
});

test("both browser extensions may talk to the service", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  for (const origin of ["chrome-extension://abc", "moz-extension://abc"]) {
    assert.equal((await call("/api/state", undefined, { "x-learn": "1", origin })).status, 200, origin);
  }
});

test("a page preview gets the card back, and the check puts it in the deck", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const { jobId } = (await call("/api/capture", capture)).body;
  await wait(120);
  const job = (await call(`/api/job?id=${jobId}`)).body;
  assert.ok(job.card.question && job.card.answer);
  assert.deepEqual([(await call("/api/state")).body.count, (await call("/api/state")).body.view.kind], [0, "rest"]);
  assert.equal((await call("/api/accept", { id: "nope" })).status, 404);
  assert.equal((await call("/api/accept", { id: job.card.id })).status, 200);
  assert.equal((await call("/api/state")).body.count, 1);
});

test("the page can change a waiting card, and bad words are refused", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const { jobId } = (await call("/api/capture", capture)).body;
  await wait(120);
  const job = (await call(`/api/job?id=${jobId}`)).body;
  assert.deepEqual(job.limits, { question: 200, answer: 300 });
  const id = job.card.id;
  assert.equal((await call("/api/hold", { id: "nope", question: "Q?", answer: "A" })).status, 404);
  assert.equal((await call("/api/hold", { id, question: "q".repeat(201), answer: "A" })).status, 400);
  assert.equal((await call("/api/accept", { id, question: "Q?" })).status, 400);
  assert.equal((await call("/api/hold", { id, question: "Why mine?", answer: "Because." })).body.count, 0);
  assert.equal((await call("/api/accept", { id, question: "Why mine?", answer: "Final." })).body.count, 1);
  const [saved] = (await call("/api/cards")).body.cards;
  assert.deepEqual([saved.question, saved.answer], ["Why mine?", "Final."]);
});

const own = { url: "https://blog.example/post", title: "Post", question: "  Why write my own?  ", answer: " To keep my words. " };

test("a card you write yourself joins the deck already checked, without asking the card writer", async (t) => {
  const asked = [];
  const ai = fakeAi(20);
  const { server, call, dataDir } = await boot({ ai: { ...ai, draft: (input) => (asked.push(input), ai.draft(input)) } });
  t.after(() => server.close());
  const reply = await call("/api/new", own);
  assert.deepEqual([reply.status, reply.body], [200, { count: 1 }]);
  const state = (await call("/api/state")).body;
  assert.deepEqual([state.count, state.top.question, state.view.kind], [1, "Why write my own?", "rest"]);
  const [card] = onDisk(dataDir).cards;
  assert.deepEqual([card.question, card.answer, "pending" in card, card.source],
    ["Why write my own?", "To keep my words.", false, { url: own.url, title: "Post", highlight: "" }]);

  assert.equal((await call("/api/new", { ...own, title: undefined, question: "A second one?" })).body.count, 2);
  assert.equal(onDisk(dataDir).cards[1].source.title, "Untitled page");
  assert.equal(asked.length, 0);
  assert.equal((await call("/api/capture", capture)).body.status, "writing");
  await wait(120);
});

test("a card you write yourself is refused unless both sides fit and it comes from a web page", async (t) => {
  const { server, call, dataDir } = await boot();
  t.after(() => server.close());
  const refused = [
    { ...own, question: "   " }, { ...own, answer: "" }, { ...own, answer: undefined },
    { ...own, question: "q".repeat(201) }, { ...own, answer: "a".repeat(301) },
    { ...own, url: "javascript:alert(1)" }, { ...own, url: undefined },
  ];
  for (const body of refused) assert.equal((await call("/api/new", body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await call("/api/new", own, { "x-learn": "1", origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/api/new", own, {})).status, 403);
  assert.deepEqual([(await call("/api/cards")).body.cards, existsSync(join(dataDir, "cards.json"))], [[], false]);
  assert.equal((await call("/api/new", { ...own, question: "q".repeat(200), answer: "a".repeat(300) })).status, 200);
});

test("the list of all cards gives each card the address of its page, not its title", async (t) => {
  const { server, call } = await boot({ seeded: true });
  t.after(() => server.close());
  await call("/api/new", own);
  const { cards } = (await call("/api/cards")).body;
  assert.deepEqual(cards.map((c) => c.url), [...sampleCards().map((c) => c.source.url), own.url]);
  assert.deepEqual(cards.filter((c) => "title" in c), []);
});

test("the extension and the stack can tell when their files have changed", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "learn-ext-test-"));
  writeFileSync(join(folder, "a.js"), "one");
  const { server, call } = await boot({ extensionDirs: { chrome: folder, moz: folder } });
  t.after(() => server.close());
  const first = (await call("/api/extension-version?browser=moz")).body.version;
  assert.match(first, /^[0-9a-f]{12}$/);
  writeFileSync(join(folder, "a.js"), "two");
  await wait(1100);
  assert.notEqual((await call("/api/extension-version?browser=moz")).body.version, first);
  assert.match((await call("/api/state")).body.ui, /^[0-9a-f]{12}$/);
});

test("the routes of removed features are gone", async (t) => {
  const { server, call, base } = await boot({ seeded: true });
  t.after(() => server.close());
  for (const path of ["/api/check", "/api/explore", "/api/visible", "/api/recall", "/api/left", "/api/folder/open"]) {
    assert.equal((await call(path, { ...capture, paragraphs: ["tool name"] })).status, 404, path);
  }
  assert.equal((await call(`/api/page?url=${encodeURIComponent(capture.url)}`)).status, 404);
  assert.equal((await fetch(`${base}/demo-memory`)).status, 404);
  assert.equal((await fetch(`${base}/demo`)).status, 200);
  assert.equal((await call("/api/action", { type: "keep" })).status, 400);
});

test("a save from the extension is logged without the words saved", async (t) => {
  const lines = [];
  const { server, call } = await boot({ log: (line) => lines.push(line) });
  t.after(() => server.close());
  await call("/api/capture", { ...capture, highlight: "private words" }, { "x-learn": "1", origin: "chrome-extension://abc" });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /chrome \/api\/capture (writing|ok)$/);
});
