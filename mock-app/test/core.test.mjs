import test from "node:test";
import assert from "node:assert/strict";
import { reduce, snapshot, initialSession, emptyData, newCard, topCard, reschedule, upgrade, TIMING, DAY } from "../server/core.mjs";
import { checkDraft } from "../server/ai.mjs";

const T = new Date("2026-11-26T12:00:00").getTime();
const card = (id, extra = {}) => ({
  ...newCard({ id, type: "why", question: `Why ${id}?`, answer: `Because ${id}.`, source: { url: `https://a.example/${id}`, title: id, highlight: id } }, T - DAY),
  ...extra,
});
const world = (...cards) => ({ data: { ...emptyData(), cards }, session: initialSession() });
const run = (start, events, config) => events.reduce((w, [event, at = T]) => reduce(w, event, at, config), start);
const see = (w) => snapshot(w);

test("review: take, flip, rate schedules the card and says when you are done", () => {
  const w = run(world(card("alpha")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]]);
  assert.match(see(w).view.text, /All done/);
  assert.equal(w.data.cards[0].schedule.due, T + DAY);
  assert.equal(w.data.daily.reviewed, 1);
});

test("a rating before the answer is shown changes nothing", () => {
  const start = world(card("alpha"));
  const w = run(start, [[{ type: "take" }], [{ type: "rate", rating: "good" }]]);
  assert.equal(see(w).view.face, "front");
  assert.deepEqual(w.data.cards, start.data.cards);
});

test("a rating works after flipping back to the question", () => {
  const w = run(world(card("alpha")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]]);
  assert.equal(see(w).view.kind, "notice");
});

test("rating a card brings the next one, question first", () => {
  const w = run(world(card("a"), card("b")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]]);
  assert.deepEqual([see(w).view.kind, see(w).view.face, w.data.daily.reviewed], ["card", "front", 1]);
  const again = run(w, [[{ type: "flip" }], [{ type: "rate", rating: "bad" }]]);
  assert.match(see(again).view.text, /All done/);
});

test("when nothing is due every card can still be gone through, as often as wanted", () => {
  const later = (id, age) => card(id, { createdAt: T - age, schedule: { due: T + DAY, intervalDays: 1, reps: 1, lapses: 0, lastReviewedAt: T } });
  const start = world(later("newest", 1), later("oldest", 3), later("middle", 2));
  let w = start;
  for (let round = 0; round < 2; round++) {
    w = run(w, [[{ type: "take" }]]);
    const seen = [];
    while (see(w).view.kind === "card") {
      seen.push(see(w).card.id);
      w = run(w, [[{ type: "flip" }], [{ type: "rate", rating: "good" }]]);
    }
    assert.deepEqual(seen, ["oldest", "middle", "newest"]);
    assert.deepEqual([see(w).view.again, w.data.daily.reviewed], [true, 0]);
  }
  assert.deepEqual(w.data.cards, start.data.cards);
});

test("going through again includes every card even when one is due", () => {
  const due = card("due", { createdAt: T - 1 });
  const done = card("done", { createdAt: T - 2, schedule: { due: T + DAY } });
  const w = run(world(due, done), [[{ type: "practice" }]]);
  assert.deepEqual([see(w).card.id, w.session.view.queue], ["done", ["due"]]);
});

test("marking a card bad while practising brings it back soon", () => {
  const w = run(world(card("a", { schedule: { due: T + DAY, intervalDays: 1, reps: 1, lapses: 0, lastReviewedAt: T } })), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating: "bad" }]]);
  assert.equal(w.data.cards[0].schedule.due, T + TIMING.bad);
});

test("a card deleted in the middle of practising is skipped", () => {
  const later = (id, age) => card(id, { createdAt: T - age, schedule: { due: T + DAY } });
  const w = run(world(later("a", 3), later("b", 2), later("c", 1)), [[{ type: "take" }], [{ type: "removeCard", id: "b" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]]);
  assert.equal(see(w).card.id, "c");
});

test("a card shown on the page waits for the check before it joins the deck", () => {
  let w = run(world(card("old")), [[{ type: "written", card: card("new", { createdAt: T }) }]]);
  const at = (world) => snapshot(world, T);
  assert.deepEqual([at(w).view.kind, at(w).count, at(w).top.question], ["rest", 1, "Why old?"]);
  assert.deepEqual(see(run(w, [[{ type: "practice" }]])).view.queue, []);
  w = run(w, [[{ type: "accept", id: "new" }]]);
  assert.deepEqual([at(w).count, at(w).top.question], [2, "Why new?"]);
  assert.equal("pending" in w.data.cards.find((c) => c.id === "new"), false);
});

test("a card that is never checked never joins the deck by itself", () => {
  let w = run(world(), [[{ type: "written", card: card("new") }]]);
  for (const after of [TIMING.bad, DAY, 400 * DAY]) {
    w = run(w, [[{ type: "tick" }, T + after]]);
    assert.deepEqual([snapshot(w, T + after).count, snapshot(w, T + after).top, w.data.cards[0].pending], [0, null, true], `after ${after}`);
  }
  const taken = run(w, [[{ type: "take" }, T + 400 * DAY]]);
  assert.equal(see(taken).view.kind, "notice");
  assert.match(see(taken).view.text, /1 card is waiting for your check/);
  assert.equal(see(run(w, [[{ type: "practice" }, T + 400 * DAY]])).view.kind, "rest");
});

test("words typed before the check are kept", () => {
  const written = run(world(), [[{ type: "written", card: card("new") }]]);
  const held = run(written, [[{ type: "hold", id: "new", question: " Why mine? ", answer: "Because." }]]);
  assert.deepEqual([held.data.cards[0].question, held.data.cards[0].pending, snapshot(held, T).count], ["Why mine?", true, 0]);
  const half = run(held, [[{ type: "hold", id: "new", question: "", answer: "Because." }]]);
  assert.equal(half.data.cards[0].question, "Why mine?");
  const added = run(held, [[{ type: "accept", id: "new", question: "Why final?", answer: "So." }, T + DAY]]);
  assert.deepEqual([added.data.cards[0].question, added.data.cards[0].answer, added.data.cards[0].pending, added.data.cards[0].schedule.due], ["Why final?", "So.", undefined, T + DAY]);
  const after = run(added, [[{ type: "hold", id: "new", question: "Too late?", answer: "Yes." }]]);
  assert.equal(after.data.cards[0].question, "Why final?");
});

test("words sent with the check are kept even if the card was already checked elsewhere", () => {
  const checked = run(world(), [[{ type: "written", card: card("new") }], [{ type: "accept", id: "new" }]]);
  const worded = run(checked, [[{ type: "accept", id: "new", question: "Why mine?", answer: "So." }, T + DAY]]);
  assert.deepEqual([worded.data.cards[0].question, worded.data.cards[0].schedule], ["Why mine?", checked.data.cards[0].schedule]);
  // A check with no words of its own changes nothing.
  assert.deepEqual(run(worded, [[{ type: "accept", id: "new" }, T + DAY]]).data, worded.data);
});

test("a waiting card can be edited, deleted and brought back, still waiting", () => {
  let w = run(world(), [[{ type: "written", card: card("new") }], [{ type: "updateCard", id: "new", question: "Why mine?", answer: "So." }]]);
  assert.deepEqual([w.data.cards[0].question, w.data.cards[0].pending], ["Why mine?", true]);
  w = run(w, [[{ type: "removeCard", id: "new" }]]);
  assert.equal(w.data.cards.length, 0);
  w = run(w, [[{ type: "restoreCard", id: "new" }]]);
  assert.deepEqual([w.data.cards[0].pending, snapshot(w, T).count], [true, 0]);
});

test("old cards still in their wait stay waiting, and the rest stay in the deck", () => {
  const old = { ...emptyData(), cards: [card("waiting", { pendingUntil: T + 1 }), card("joined", { pendingUntil: T - 1 }), card("now", { pendingUntil: T }), card("plain")] };
  const next = upgrade(old, T);
  assert.deepEqual(next.cards.map((c) => [c.id, c.pending, "pendingUntil" in c]),
    [["waiting", true, false], ["joined", undefined, false], ["now", undefined, false], ["plain", undefined, false]]);
  assert.equal(snapshot({ data: next, session: initialSession() }, T + 400 * DAY).count, 3);
  // Nothing to move over means the very same data, so nothing is rewritten.
  assert.equal(upgrade(next, T), next);
});

test("intervals grow after success and reset after a miss", () => {
  let schedule = card("a").schedule;
  const seen = [];
  for (const rating of ["good", "good", "good"]) seen.push((schedule = reschedule(schedule, rating, T)).intervalDays);
  assert.deepEqual(seen, [1, 3, 8]);
  schedule = reschedule(schedule, "bad", T);
  assert.equal(schedule.due, T + TIMING.bad);
  assert.equal(reschedule(schedule, "good", T).intervalDays, 1);
});

test("a long overdue card sinks below a recently due one", () => {
  const old = card("old", { schedule: { due: T - 40 * DAY } });
  const fresh = card("fresh", { schedule: { due: T - 1000 } });
  const future = card("future", { schedule: { due: T + DAY } });
  assert.equal(topCard([old, fresh, future], T).id, "fresh");
});

test("the top of the stack shows the next question until nothing is left for today", () => {
  const due = card("due");
  const later = card("later", { schedule: { due: T + DAY } });
  assert.equal(snapshot(world(later, due), T).top.question, "Why due?");
  assert.equal(snapshot(world(later), T).top, null);
  const w = run(world(due, card("more")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]], { dailyCap: 1 });
  assert.equal(snapshot(w, T, { dailyCap: 1 }).top, null);
});

test("the daily cap stops reviews until the next day", () => {
  const config = { dailyCap: 1 };
  let w = run(world(card("a"), card("b")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating: "good" }]], config);
  assert.match(see(w).view.text, /enough for today/);
  assert.equal(see(run(w, [[{ type: "take" }]], config)).view.via, "practice");
  w = run(w, [[{ type: "dismiss" }, T + DAY], [{ type: "take" }, T + DAY]], config);
  assert.equal(see(w).view.via, "review");
});

test("an empty stack explains how to start", () => {
  assert.match(see(run(world(), [[{ type: "take" }]])).view.text, /Highlight text .* press ⌥S/);
});

test("a new card arriving mid review does not replace the card in hand", () => {
  const w = run(world(card("a")), [[{ type: "take" }], [{ type: "written", card: card("new") }]]);
  assert.equal(see(w).card.id, "a");
  assert.equal(see(w).count, 1);
  const added = run(w, [[{ type: "accept", id: "new" }]]);
  assert.deepEqual([see(added).card.id, see(added).count], ["a", 2]);
});

test("editing saves your words and cancel returns to the card", () => {
  let w = run(world(card("a")), [[{ type: "take" }], [{ type: "editStart" }], [{ type: "editSave", cardId: "a", question: " Mine? ", answer: "Yes." }]]);
  assert.deepEqual([see(w).card.question, see(w).view.kind], ["Mine?", "card"]);
  w = run(w, [[{ type: "editStart" }], [{ type: "dismiss" }]]);
  assert.equal(see(w).view.kind, "card");
});

test("an empty edit is refused and stays in the editor", () => {
  const w = run(world(card("a")), [[{ type: "take" }], [{ type: "editStart" }], [{ type: "editSave", cardId: "a", question: "  ", answer: "x" }]]);
  assert.equal(see(w).view.kind, "edit");
  assert.equal(w.data.cards[0].question, "Why a?");
});

test("delete needs two presses and any other key disarms it", () => {
  const taken = run(world(card("a")), [[{ type: "take" }], [{ type: "delete" }]]);
  assert.equal(taken.data.cards.length, 1);
  assert.equal(run(taken, [[{ type: "flip" }], [{ type: "delete" }]]).data.cards.length, 1);
  assert.equal(run(taken, [[{ type: "delete" }]]).data.cards.length, 0);
});

test("something arriving between two delete presses does not disarm", () => {
  const w = run(world(card("a")), [[{ type: "take" }], [{ type: "delete" }], [{ type: "written", card: card("new") }], [{ type: "tick" }], [{ type: "delete" }]]);
  assert.deepEqual(w.data.cards.map((c) => c.id), ["new"]);
});

test("escape after the first delete press only calls the delete off", () => {
  const w = run(world(card("a")), [[{ type: "take" }], [{ type: "delete" }], [{ type: "dismiss" }]]);
  assert.deepEqual([see(w).view.kind, see(w).view.confirmDelete, w.data.cards.length], ["card", undefined, 1]);
});

test("only good and bad are ratings", () => {
  for (const rating of ["easy", "got", "forgot", 1]) {
    const w = run(world(card("a")), [[{ type: "take" }], [{ type: "flip" }], [{ type: "rate", rating }]]);
    assert.equal(see(w).view.kind, "card", String(rating));
  }
});

test("editing from the list of all cards saves valid text only", () => {
  const edit = (question) => run(world(card("a")), [[{ type: "updateCard", id: "a", question, answer: "New." }]]).data.cards[0];
  assert.equal(edit("Mine?").question, "Mine?");
  assert.equal(edit("   ").question, "Why a?");
  assert.equal(edit("x".repeat(201)).question, "Why a?");
});

test("a card deleted anywhere leaves the hand and can be brought back in place", () => {
  let w = run(world(card("a"), card("b"), card("c")), [[{ type: "take" }]]);
  const held = see(w).card.id;
  const order = w.data.cards.map((c) => c.id);
  w = run(w, [[{ type: "removeCard", id: held }]]);
  assert.deepEqual([see(w).view.kind, see(w).card.id !== held, see(w).count], ["card", true, 2]);
  w = run(w, [[{ type: "restoreCard", id: held }]]);
  assert.deepEqual(w.data.cards.map((c) => c.id), order);
});

test("an edit with an empty side says why it did not save", () => {
  const w = run(world(card("a")), [[{ type: "take" }], [{ type: "editStart" }], [{ type: "editSave", cardId: "a", question: "Q?", answer: " " }]]);
  assert.match(see(w).view.error, /Both sides/);
});

test("unknown events are ignored, including object property names", () => {
  const start = world(card("a"));
  for (const type of ["nope", "constructor", "__proto__", "toString"]) assert.equal(reduce(start, { type }, T), start);
});

test("model output is checked: definitions and empty cards are declined", () => {
  const good = { decision: "card", type: "why", question: "Why do names matter?", answer: "They guide choice." };
  assert.deepEqual(checkDraft(good), { type: "why", question: "Why do names matter?", answer: "They guide choice." });
  assert.equal(checkDraft({ ...good, question: "What is a tool?" }), null);
  assert.equal(checkDraft({ ...good, decision: "decline" }), null);
});
