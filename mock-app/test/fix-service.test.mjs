import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../server/server.mjs";
import { fakeAi, claudeAi, chooseAi } from "../server/ai.mjs";
import { reduce, snapshot, initialSession, emptyData, upgrade, TIMING, DAY } from "../server/core.mjs";
import { openStore } from "../server/store.mjs";
import { seed, sampleCards } from "./fixtures.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "learn-fix-"));
const onDisk = (dir) => JSON.parse(readFileSync(join(dir, "cards.json"), "utf8"));
// Real time, which stays running while a test holds setTimeout still.
const until = (check, most = 3_000) => new Promise((done) => {
  const end = performance.now() + most;
  const timer = setInterval(() => {
    const found = check();
    if (found || performance.now() > end) { clearInterval(timer); done(found); }
  }, 10);
});

async function boot({ dataDir = seed(temp()), ai = fakeAi(10) } = {}) {
  const server = await startServer({ port: 0, dataDir, ai });
  const call = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  return { server, call, dataDir };
}

const T = new Date("2026-11-26T12:00:00").getTime();
const cards = (...ids) => ids.map((id, at) => ({ ...sampleCards(T)[0], id, question: `Why ${id}?`, createdAt: T - DAY + at, schedule: { due: T + DAY, intervalDays: 1, reps: 1, lapses: 0, lastReviewedAt: T } }));
const world = (list) => ({ data: { ...emptyData(), cards: list }, session: initialSession() });
const run = (start, events) => events.reduce((w, [event, at = T]) => reduce(w, event, at), start);

test("1-3: a save sends one side with the words it started from, and never replaces newer words", async (t) => {
  const { server, call, dataDir } = await boot();
  t.after(() => server.close());
  const card = () => onDisk(dataDir).cards[0];
  const { id, question, answer } = card();
  const one = await call("/api/cards/update", { id, question: "Mine?", base: { question } });
  assert.deepEqual([one.status, card().question, card().answer], [200, "Mine?", answer]);
  assert.equal((await call("/api/cards/update", { id, question: "Mine?", base: { question } })).status, 200, "a repeated save is not a clash");
  const stale = await call("/api/cards/update", { id, question: "Older draft?", base: { question } });
  assert.deepEqual([stale.status, card().question], [409, "Mine?"]);

  await call("/api/action", { type: "take" });
  const held = (await call("/api/state")).body.view.cardId;
  await call("/api/action", { type: "editStart", cardId: held });
  const before = onDisk(dataDir).cards.find((c) => c.id === held);
  await call("/api/cards/update", { id: held, answer: "Newer.", base: { answer: before.answer } });
  const refused = await call("/api/action", { type: "editSave", cardId: held, answer: "Older.", base: { answer: before.answer } });
  assert.deepEqual([refused.body.saved, refused.body.view.kind, onDisk(dataDir).cards.find((c) => c.id === held).answer], [false, "edit", "Newer."]);
  const saved = await call("/api/action", { type: "editSave", cardId: held, question: "Stack?", base: { question: before.question } });
  const now = onDisk(dataDir).cards.find((c) => c.id === held);
  assert.deepEqual([saved.body.saved, saved.body.view.kind, now.question, now.answer], [true, "card", "Stack?", "Newer."]);
});

test("3: a save that the service ignores is reported as not saved", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const reply = await call("/api/action", { type: "editSave", cardId: "sample-names", question: "Typed before the restart?" });
  assert.deepEqual([reply.status, reply.body.saved], [200, false]);
});

test("3: unsaved words can be opened again on their own card", () => {
  const opened = run(world(cards("a", "b")), [[{ type: "resume", id: "b" }]]);
  assert.deepEqual([opened.session.view.kind, opened.session.view.cardId], ["edit", "b"]);
  const saved = run(opened, [[{ type: "editSave", cardId: "b", question: "Back?" }]]);
  assert.deepEqual([saved.session.view, saved.data.cards[1].question], [{ kind: "rest" }, "Back?"]);
  assert.equal(run(world(cards("a")), [[{ type: "resume", id: "gone" }]]).session.view.kind, "rest");
});

test("6: every deleted card can be brought back, in any order", () => {
  const start = world(cards("a", "b", "c", "d"));
  const gone = run(start, [[{ type: "removeCard", id: "b" }], [{ type: "removeCard", id: "c" }]]);
  const back = run(gone, [[{ type: "restoreCard", id: "c" }], [{ type: "restoreCard", id: "b" }]]);
  assert.deepEqual(back.data.cards.map((c) => c.id), ["a", "b", "c", "d"]);
  const other = run(gone, [[{ type: "restoreCard", id: "b" }], [{ type: "restoreCard", id: "c" }]]);
  assert.deepEqual(other.data.cards.map((c) => c.id).sort(), ["a", "b", "c", "d"]);
  assert.equal(run(back, [[{ type: "restoreCard", id: "b" }]]).data.cards.length, 4);
});

test("10: deleting the card on show moves to the next card of the round", () => {
  const start = world(cards("a", "b", "c"));
  const byKeys = run(start, [[{ type: "practice" }], [{ type: "delete" }], [{ type: "delete" }]]);
  assert.deepEqual([byKeys.session.view.kind, byKeys.session.view.cardId, byKeys.session.view.queue], ["card", "b", ["c"]]);
  const fromSheet = run(start, [[{ type: "practice" }], [{ type: "removeCard", id: "a" }]]);
  assert.deepEqual([fromSheet.session.view.cardId, fromSheet.session.view.face], ["b", "front"]);
  const whileEditing = run(start, [[{ type: "practice" }], [{ type: "editStart" }], [{ type: "removeCard", id: "a" }]]);
  assert.deepEqual([whileEditing.session.view.kind, whileEditing.session.view.cardId], ["card", "b"]);
  const last = run(world(cards("a")), [[{ type: "practice" }], [{ type: "removeCard", id: "a" }]]);
  assert.equal(last.session.view.kind, "rest");
});

const damaged = {
  "no daily": (data) => { delete data.daily; },
  "a daily with no count": (data) => { data.daily = { date: new Date().toLocaleDateString("en-CA") }; },
  "a partial schedule": (data) => { data.cards[0].schedule = { due: 1 }; },
  "a schedule with words for numbers": (data) => { data.cards[0].schedule = { due: 1, intervalDays: "3", reps: "2", lapses: null }; },
  "no highlight or title": (data) => { delete data.cards[0].source.highlight; delete data.cards[0].source.title; },
  "no creation time": (data) => { delete data.cards[0].createdAt; },
};
for (const [name, damage] of Object.entries(damaged)) {
  test(`12: a card file with ${name} works, and what is written starts again`, async () => {
    const dataDir = seed(temp());
    const data = onDisk(dataDir);
    data.cards.forEach((c) => (c.schedule.due = 1));
    damage(data);
    writeFileSync(join(dataDir, "cards.json"), JSON.stringify(data));
    const first = await boot({ dataDir });
    try {
      const capture = await first.call("/api/capture", { url: "https://a.example/x", highlight: "some words", context: "Here are some words in a sentence long enough for a card." });
      assert.equal(capture.status, 200);
      const taken = await first.call("/api/action", { type: "take" });
      assert.equal(taken.status, 200);
      assert.equal(typeof taken.body.card.title, "string");
      // Rate until the damaged card has been through the schedule.
      for (let view = taken.body.view, i = 0; view.kind === "card" && i < 5; i++) {
        await first.call("/api/action", { type: "flip", cardId: view.cardId });
        view = (await first.call("/api/action", { type: "rate", cardId: view.cardId, rating: "good" })).body.view;
      }
      await new Promise((done) => setTimeout(done, 60));
    } finally {
      await first.server.close();
    }
    const written = onDisk(dataDir);
    assert.equal(written.cards.length, 4, "no card is lost");
    assert.ok(written.cards.every((c) => Number.isFinite(c.schedule.due) && Number.isFinite(c.schedule.intervalDays)), JSON.stringify(written.cards.map((c) => c.schedule)));
    assert.ok(Number.isFinite(written.daily.reviewed));
    await (await boot({ dataDir })).server.close();
  });
}

test("12: repairing keeps every word and every extra field", () => {
  const dataDir = seed(temp());
  const data = onDisk(dataDir);
  data.cards[0] = { ...data.cards[0], terms: ["x"], schedule: { due: 5, extra: 1 }, source: { url: "https://a.b", note: "mine" } };
  delete data.daily;
  writeFileSync(join(dataDir, "cards.json"), JSON.stringify(data));
  const loaded = openStore(dataDir).load();
  const [first] = loaded.cards;
  assert.deepEqual([first.question, first.terms, first.schedule.due, first.schedule.extra, first.source.note, first.source.highlight], [data.cards[0].question, ["x"], 5, 1, "mine", ""]);
  assert.deepEqual(loaded.cards.slice(1), data.cards.slice(1));
});

test("13: a card an older version never had checked is waiting, and running again changes nothing", () => {
  const [a, b, c] = cards("never", "checked", "plain");
  const data = { ...emptyData(), cards: [{ ...a, kept: false }, { ...b, kept: true }, c] };
  const next = upgrade(data, T);
  assert.deepEqual(next.cards, [{ ...a, pending: true }, { ...b, kept: true }, c]);
  assert.equal(snapshot({ data: next, session: initialSession() }, T).count, 2);
  assert.equal(upgrade(next, T), next);
  const added = run({ data: next, session: initialSession() }, [[{ type: "accept", id: "never" }]]);
  assert.equal(upgrade(added.data, T), added.data);
});

function fakeClaude(script) {
  const bin = temp();
  writeFileSync(join(bin, "claude"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, "claude"), 0o755);
  return bin;
}
const withPath = (t, path) => {
  const old = process.env.PATH;
  process.env.PATH = path;
  t.after(() => (process.env.PATH = old));
};
const input = { url: "https://a.example", title: "t", highlight: "context window", context: "The context window fills up with long results and leaves less room." };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("15: a timed out claude whose child keeps its output open is given up on and killed", async (t) => {
  const pidFile = join(temp(), "pid");
  withPath(t, `${fakeClaude(`/bin/sleep 20 &\necho $! > ${pidFile}\nwait`)}:/usr/bin:/bin`);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let outcome = null;
  claudeAi.draft(input).then(() => (outcome = "resolved"), (error) => (outcome = error.message));
  const read = () => { try { return Number(readFileSync(pidFile, "utf8")); } catch { return 0; } };
  const pid = await until(read);
  t.after(() => alive(pid) && process.kill(pid, "SIGKILL"));
  t.mock.timers.tick(60_000);
  await until(() => outcome !== null);
  assert.equal(outcome, "Claude took too long.");
  assert.ok(await until(() => !alive(pid)), "the child of claude is still running");
});

test("15: a claude that hangs on --version does not hold up the start", { timeout: 15_000 }, (t) => {
  withPath(t, `${fakeClaude("exec /bin/sleep 6")}:/usr/bin:/bin`);
  const began = performance.now();
  chooseAi(undefined);
  assert.ok(performance.now() - began < 5_000, "start waited for claude");
});

test("15: with no claude, a save fails clearly instead of making up a card", async (t) => {
  withPath(t, "/usr/bin:/bin");
  const { server, call, dataDir } = await boot({ ai: chooseAi(undefined, 5) });
  t.after(() => server.close());
  const { jobId } = (await call("/api/capture", input)).body;
  let job;
  for (let i = 0; i < 100 && (job = (await call(`/api/job?id=${jobId}`)).body).status === "writing"; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(job.status, "failed");
  assert.match(job.message, /Claude Code was not found/);
  assert.equal((await call("/api/cards")).body.cards.length, 3, "only the cards that were there");
  assert.equal(chooseAi("fake").name, "fake");
});

test("15: when claude reports an error, its words are shown", async (t) => {
  withPath(t, `${fakeClaude(`/bin/cat >/dev/null; echo '{"is_error":true,"result":"Claude AI usage limit reached"}'; exit 1`)}:/usr/bin:/bin`);
  await assert.rejects(claudeAi.draft(input), /Claude AI usage limit reached/);
});

test("15: an answer that cannot be read still asks you to check the login", async (t) => {
  withPath(t, `${fakeClaude(`/bin/cat >/dev/null; echo "not json"`)}:/usr/bin:/bin`);
  await assert.rejects(claudeAi.draft(input), /logged in/);
});

test("16: a tick with no message to end does no work", () => {
  const rest = world(cards("a", "b"));
  assert.equal(reduce(rest, { type: "tick" }, T), rest);
  const holding = run(rest, [[{ type: "practice" }]]);
  assert.equal(reduce(holding, { type: "tick" }, T + DAY), holding);
  const message = run(world([]), [[{ type: "take" }]]);
  assert.equal(reduce(message, { type: "tick" }, T + TIMING.notice - 1), message);
  assert.equal(reduce(message, { type: "tick" }, T + TIMING.notice).session.view.kind, "rest");
});

test("page card: a hold or check sent with its base never replaces words changed since", async (t) => {
  const { server, call, dataDir } = await boot();
  t.after(() => server.close());
  const { jobId } = (await call("/api/capture", { url: "https://a.test/x", highlight: "fresh words", context: "fresh words are here, inside a sentence long enough to make a card." })).body;
  await new Promise((done) => setTimeout(done, 100));
  const drafted = (await call(`/api/job?id=${jobId}`)).body.card;
  const card = () => onDisk(dataDir).cards.find((c) => c.id === drafted.id);
  const base = { question: drafted.question, answer: drafted.answer };
  await call("/api/cards/update", { id: drafted.id, question: "Changed in the sheet?" });
  for (const path of ["/api/hold", "/api/accept"]) {
    const reply = await call(path, { id: drafted.id, question: "Typed on the page?", answer: drafted.answer, base });
    assert.deepEqual([reply.status, card().question, card().pending], [409, "Changed in the sheet?", true], path);
  }
  const chosen = await call("/api/accept", { id: drafted.id, question: "Typed on the page?", answer: drafted.answer });
  assert.deepEqual([chosen.status, card().question, card().pending], [200, "Typed on the page?", undefined]);
});

test("the same phrase on two hash-routed pages makes two cards, and an ordinary anchor does not", async (t) => {
  const { server, call } = await boot();
  t.after(() => server.close());
  const save = async (url) => (await call("/api/capture", { url, highlight: "same phrase", context: "same phrase here, inside a sentence long enough to make a card." })).body.status;
  assert.equal(await save("https://a.test/app#/chapter-1"), "writing");
  assert.equal(await save("https://a.test/app#/chapter-2"), "writing");
  assert.equal(await save("https://a.test/page#intro"), "writing");
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await save("https://a.test/page#later"), "waiting");
});

test("saving again while the card is being written says it is still being written", async (t) => {
  const { server, call } = await boot({ ai: fakeAi(200) });
  t.after(() => server.close());
  const capture = { url: "https://a.test/y", highlight: "slow words", context: "slow words here, inside a sentence long enough to make a card." };
  await call("/api/capture", capture);
  assert.deepEqual((await call("/api/capture", capture)).body, { status: "duplicate", writing: true });
});

test("deleting the due card on show brings up the next due card at once", () => {
  const due = cards("a", "b").map((card) => ({ ...card, schedule: { ...card.schedule, due: T - 1 } }));
  const taken = run(world(due), [[{ type: "take" }]]);
  const first = taken.session.view.cardId;
  const after = run(taken, [[{ type: "delete" }], [{ type: "delete" }]]);
  assert.deepEqual([after.session.view.kind, after.session.view.via, after.session.view.cardId !== first, after.data.cards.length], ["card", "review", true, 1]);
});
