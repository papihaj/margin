// All card behaviour, as pure functions. The Mac app and the extension only show
// this state and send events back, so the two can never disagree.

export const DAY = 86_400_000;
export const TIMING = { notice: 4_000, finished: 20_000, bad: 10 * 60_000 };
export const LIMITS = { question: 200, answer: 300 };
export const RATINGS = ["bad", "good"];

export const dayKey = (now) => new Date(now).toLocaleDateString("en-CA");

export const emptyData = () => ({ version: 1, cards: [], daily: { date: "", reviewed: 0 } });

export const initialSession = () => ({
  view: { kind: "rest" },
  // Deleted cards, newest last, kept so each delete can be undone.
  removed: [],
  rev: 0,
});

export function newCard({ id, type, question, answer, source }, now) {
  return {
    id,
    type,
    question,
    answer,
    source,
    createdAt: now,
    editedAt: null,
    schedule: { due: now, intervalDays: 0, reps: 0, lapses: 0, lastReviewedAt: null },
  };
}

export function reschedule(schedule, rating, now) {
  if (rating === "bad") {
    return { due: now + TIMING.bad, intervalDays: 0, reps: 0, lapses: schedule.lapses + 1, lastReviewedAt: now };
  }
  const intervalDays = schedule.reps === 0 ? 1 : Math.min(3650, Math.max(1, Math.round(schedule.intervalDays * 2.5)));
  return { due: now + intervalDays * DAY, intervalDays, reps: schedule.reps + 1, lapses: schedule.lapses, lastReviewedAt: now };
}

// A new card is pending until the reader checks it. Until then it is not part of the deck.
export const inDeck = (cards) => cards.filter((card) => !card.pending);

// Earlier versions let an unchecked card join the deck, either after a wait or marked kept: false.
// A card still waiting, or never checked, is pending.
export function upgrade(data, now) {
  const older = (card) => "pendingUntil" in card || card.kept === false;
  if (!data.cards.some(older)) return data;
  const cards = data.cards.map((card) => {
    if (!older(card)) return card;
    const { pendingUntil, ...next } = card;
    if (next.kept !== false && !(pendingUntil > now)) return next;
    if (next.kept === false) delete next.kept;
    return { ...next, pending: true };
  });
  return { ...data, cards };
}

// The most recently due card is on top. A long overdue card sinks instead of nagging.
export function topCard(cards, now) {
  return inDeck(cards)
    .filter((card) => card.schedule.due <= now)
    .sort((a, b) => b.schedule.due - a.schedule.due || b.createdAt - a.createdAt)[0];
}

export function pageKey(url) {
  try {
    const parsed = new URL(url);
    // A hash that routes ("#/..." or "#!...") names a different page. Any other one is a place within it.
    if (!/^#[/!]/.test(parsed.hash)) parsed.hash = "";
    return parsed.href.replace(/\/$/, "");
  } catch {
    return String(url);
  }
}

const rest = { kind: "rest" };
const notice = (text, now) => ({ kind: "notice", text, until: now + TIMING.notice });
// The end of a round. It waits longer and offers to go through the cards again.
const finished = (text, now) => ({ kind: "notice", text, again: true, until: now + TIMING.finished });
const practice = (cardId, queue) => ({ kind: "card", cardId, face: "front", via: "practice", queue });
// The next card of a round that is still there, or else what follows the round.
const onward = (data, queue, after) => {
  const [next, ...rest] = queue.filter((id) => data.cards.some((card) => card.id === id));
  return next ? practice(next, rest) : after;
};
// Every card once, oldest first, whether or not it is due.
const everyCard = (cards) => {
  const [first, ...queue] = [...cards].sort((a, b) => a.createdAt - b.createdAt).map((card) => card.id);
  return practice(first, queue);
};
const busy = (view) => view.kind === "card" || view.kind === "edit";

function freshDay(data, now) {
  const today = dayKey(now);
  if (data.daily.date !== today) data.daily = { date: today, reviewed: 0 };
}

// Both sides are needed, and they have to fit on a card.
export function cleanSides(question, answer) {
  const sides = { question: String(question ?? "").trim(), answer: String(answer ?? "").trim() };
  const fits = sides.question && sides.answer && sides.question.length <= LIMITS.question && sides.answer.length <= LIMITS.answer;
  return fits ? sides : null;
}

const SIDES = ["question", "answer"];
const tidy = (words) => String(words ?? "").replace(/\r\n?/g, "\n").trim();
const sent = (event) => SIDES.filter((side) => event[side] !== undefined);

// Whether the card already says every side that was sent.
export const holds = (card, event) => sent(event).every((side) => tidy(card[side]) === tidy(event[side]));

// A side sent with the words it started from (its base) must never replace words changed since.
export const isStale = (card, event) =>
  sent(event).some((side) => event.base?.[side] !== undefined && tidy(card[side]) !== tidy(event.base[side]) && tidy(card[side]) !== tidy(event[side]));

// Changes only the sides that were sent. Says why when it changes nothing it was asked to.
function changeWords(card, event, now) {
  if (isStale(card, event)) return "stale";
  if (holds(card, event)) return;
  const sides = cleanSides(event.question ?? card.question, event.answer ?? card.answer);
  if (!sides) return "unfit";
  for (const side of sent(event)) card[side] = sides[side];
  card.editedAt = now;
}

function removeCard(data, session, id, now, config) {
  const index = data.cards.findIndex((card) => card.id === id);
  if (index < 0) return;
  session.removed.push({ card: data.cards[index], index });
  data.cards.splice(index, 1);
  const { view } = session;
  if (view.cardId !== id) return;
  // The next card of the round takes its place.
  const held = view.kind === "edit" ? view.back : view;
  if (held.via === "practice") session.view = onward(data, held.queue, rest);
  else {
    const next = held.via === "review" && data.daily.reviewed < config.dailyCap ? topCard(data.cards, now) : null;
    session.view = next ? { kind: "card", cardId: next.id, face: "front", via: "review" } : rest;
  }
}

const HANDLERS = {
  // The page that saved it shows the card and asks for the check.
  written({ data, event }) {
    data.cards.push({ ...event.card, pending: true });
  },

  // Words the reader changes before the check.
  hold({ data, event, now }) {
    const card = data.cards.find((candidate) => candidate.id === event.id);
    if (card?.pending) changeWords(card, event, now);
  },

  // The green check. The card joins the deck, on top, in the reader's latest words.
  accept({ data, event, now }) {
    const card = data.cards.find((candidate) => candidate.id === event.id);
    if (!card) return;
    // Words sent with the check count even if the card was already checked somewhere else.
    changeWords(card, event, now);
    if (!card.pending) return;
    delete card.pending;
    card.schedule.due = now;
  },

  take({ data, session, config, now }) {
    if (busy(session.view)) return;
    const card = data.daily.reviewed >= config.dailyCap ? null : topCard(data.cards, now);
    if (card) {
      session.view = { kind: "card", cardId: card.id, face: "front", via: "review" };
      return;
    }
    const deck = inDeck(data.cards);
    if (!deck.length) {
      const waiting = data.cards.length;
      session.view = notice(waiting
        ? `${waiting} card${waiting === 1 ? " is" : "s are"} waiting for your check in the Learn window.`
        : "No cards yet. Highlight text in your browser and press ⌥S.", now);
      return;
    }
    // Nothing is due, so go through every card without touching the schedule.
    session.view = everyCard(deck);
  },

  // "Go through again" means all of them, even if one happens to be due.
  practice({ data, session }) {
    const deck = inDeck(data.cards);
    if (!busy(session.view) && deck.length) session.view = everyCard(deck);
  },

  flip({ session }) {
    if (session.view.kind !== "card") return;
    session.view.face = session.view.face === "front" ? "back" : "front";
    session.view.seenAnswer = true;
  },

  rate({ data, session, event, card, now, config }) {
    const { view } = session;
    // A rating only counts after the answer has been seen.
    if (view.kind !== "card" || !view.seenAnswer || !RATINGS.includes(event.rating)) return;
    if (view.via === "review") {
      card.schedule = reschedule(card.schedule, event.rating, now);
      data.daily.reviewed += 1;
      // Straight on to the next card, until there is nothing left for today.
      const done = data.daily.reviewed >= config.dailyCap;
      const next = done ? null : topCard(data.cards, now);
      if (next) session.view = { kind: "card", cardId: next.id, face: "front", via: "review" };
      else session.view = finished(done ? "That's enough for today." : "All done for now.", now);
      return;
    }
    // Practising only counts when a card had slipped away.
    if (event.rating === "bad") card.schedule = reschedule(card.schedule, "bad", now);
    session.view = onward(data, view.queue, finished("You went through all your cards.", now));
  },

  editStart({ session, card }) {
    if (!card || session.view.kind !== "card") return;
    session.view = { kind: "edit", cardId: card.id, back: session.view };
  },

  // Words left unsaved are opened again on their own card.
  resume({ data, session, event }) {
    if (busy(session.view) || !data.cards.some((card) => card.id === event.id)) return;
    session.view = { kind: "edit", cardId: event.id, back: rest };
  },

  editSave({ session, event, card, now }) {
    if (session.view.kind !== "edit" || event.cardId !== card.id) return;
    const refused = changeWords(card, event, now);
    if (refused === "unfit") session.view.error = "Both sides need some words.";
    if (refused) return;
    const { back } = session.view;
    session.view = back.kind === "card" ? { ...back, face: "front" } : back;
  },

  delete({ data, session, card, now, config }) {
    const { view } = session;
    if (view.kind !== "card") return;
    if (!view.confirmDelete) {
      view.confirmDelete = true;
      return;
    }
    removeCard(data, session, card.id, now, config);
  },

  // The next three come from the window that lists every card.
  updateCard({ data, event, now }) {
    const target = data.cards.find((card) => card.id === event.id);
    if (target) changeWords(target, event, now);
  },

  removeCard({ data, session, event, now, config }) {
    removeCard(data, session, event.id, now, config);
  },

  restoreCard({ data, session, event }) {
    const at = session.removed.findLastIndex(({ card }) => card.id === event.id);
    if (at < 0) return;
    const [{ card, index }] = session.removed.splice(at, 1);
    data.cards.splice(index, 0, card);
  },

  dismiss({ session, wasArmed }) {
    const { view } = session;
    // The first escape after arming a delete only calls the delete off.
    if (wasArmed) return;
    if (view.kind === "edit") session.view = view.back;
    else session.view = rest;
  },

  tick({ session, now }) {
    if (session.view.until && session.view.until <= now) session.view = rest;
  },
};

export const EVENT_TYPES = Object.keys(HANDLERS);

export function reduce(world, event, now, config = { dailyCap: 10 }) {
  const handler = Object.hasOwn(HANDLERS, event.type) ? HANDLERS[event.type] : null;
  if (!handler) return world;
  // The clock only ever ends a message. Every other tick leaves the cards alone, however many there are.
  if (event.type === "tick" && !(world.session.view.until <= now)) return world;
  const data = structuredClone(world.data);
  const session = structuredClone(world.session);
  if (event.type !== "tick") freshDay(data, now);
  const card = data.cards.find((candidate) => candidate.id === session.view.cardId);
  // A second press is what confirms a delete. Anything else disarms it.
  const wasArmed = Boolean(session.view.confirmDelete);
  const background = ["delete", "tick", "updateCard", "removeCard", "restoreCard", "accept", "hold", "written"];
  if (!background.includes(event.type)) delete session.view.confirmDelete;
  handler({ data, session, event, card, now, config, wasArmed });
  const changed = JSON.stringify([data, session.view]) !== JSON.stringify([world.data, world.session.view]);
  if (changed) session.rev += 1;
  return { data, session, dataChanged: JSON.stringify(data) !== JSON.stringify(world.data) };
}

const shownCard = (card) =>
  card ? { id: card.id, question: card.question, answer: card.answer, title: card.source.title, createdAt: card.createdAt } : null;

export function snapshot({ data, session }, now = Date.now(), config = { dailyCap: 10 }) {
  const { view } = session;
  const card = data.cards.find((candidate) => candidate.id === view.cardId);
  const done = data.daily.date === dayKey(now) && data.daily.reviewed >= config.dailyCap;
  // The card lying on top of the stack, which is the one a take would pick up.
  const next = done ? null : topCard(data.cards, now);
  return {
    rev: session.rev,
    count: inDeck(data.cards).length,
    view,
    card: shownCard(card),
    top: next ? { question: next.question, title: next.source.title, createdAt: next.createdAt } : null,
  };
}
