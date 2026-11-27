// Every card on one page. Click any words and type. Changes save themselves.
const list = document.getElementById("cards");
const find = document.getElementById("find");
const status = document.getElementById("status");
const none = document.getElementById("none");
const undo = document.getElementById("undo");
const rows = new Map(); // card id -> { article, areas, base, latest, mine, held, failed, timer, queue, pending }
let limits = { question: 200, answer: 300 };
const deleted = []; // newest last
// Words not yet saved are kept in the browser, so closing the sheet cannot lose them.
const kept = drafts("learn-unsaved-");
// Saves in flight, and a count that moves whenever one starts or ends.
let saving = 0;
let saves = 0;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};

async function api(path, body, options = {}) {
  const response = await fetch(path, {
    headers: { "x-learn": "1" },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
    ...options,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "Learn had a problem.");
  return result;
}

function say(text, problem = false) {
  status.textContent = text;
  status.classList.toggle("problem", problem);
}

const values = (row) => row.areas.map((area) => area.value);
const draftOf = (row) => ({ sides: values(row), base: row.base, mine: row.mine });
const grow = (area) => {
  // A hidden row has no height to measure. It is measured when it is shown again.
  if (!area.offsetParent) return;
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + 2}px`;
};

function fill(row, draft) {
  row.base = draft.base;
  row.mine = draft.mine;
  row.areas.forEach((area, i) => {
    if (area.value === draft.sides[i]) return;
    put(area, draft.sides[i]);
    grow(area);
  });
}

// Keeps what is unsaved and says so on the row. A held row waits for the reader to choose:
// its words were found again after being left unsaved, or the card changed under them.
// Kept words are written only for something done in this window (own), so that a second
// window looking at an older copy never replaces newer ones.
function note(id, row, own = false) {
  const draft = draftOf(row);
  const dirty = touched(draft).length > 0;
  const clash = clashes(draft, row.latest);
  // Only a row that has stored words may remove them, as another window may hold its own.
  if (!own) kept.settle(id, row.latest);
  else {
    if (dirty || draft.mine || row.stored) kept.keep(id, draft);
    row.stored = dirty || Boolean(draft.mine);
  }
  row.held = clash || (row.held && dirty);
  // The newer words are there to be read. Typing waits until the reader has chosen.
  row.areas.forEach((area) => (area.readOnly = Boolean(row.mine)));
  const text = clash ? "Changed elsewhere. Your words are not saved."
    : row.mine ? "Showing the newer words. Yours are not saved."
    : dirty && (row.held || row.failed) ? "Not saved yet." : "";
  const [words, choose, discard] = row.trouble.children;
  row.trouble.hidden = !text;
  words.textContent = text;
  choose.textContent = clash ? "See newer words" : row.mine ? "Use my words" : "Save";
  discard.textContent = "Discard";
}

// The row's own button: look at the newer words, take yours up again, or save.
function choose(id) {
  const row = rows.get(id);
  const draft = draftOf(row);
  const clash = clashes(draft, row.latest);
  if (clash) fill(row, seeNewer(draft, row.latest));
  else if (row.mine) fill(row, useMine(draft, row.latest));
  row.held = false;
  note(id, row, true);
  if (!clash) save(id);
}

// Gives the typed words up and shows the card's own, once any save on its way has ended.
function discard(id) {
  const row = rows.get(id);
  row.queue = row.queue.then(() => {
    fill(row, { sides: [...row.latest], base: [...row.latest], mine: null });
    row.held = row.failed = false;
    row.article.classList.remove("unsaved");
    note(id, row, true);
    say("Discarded");
  });
}

// One save at a time for each row, so a later one starts from where the earlier one ended.
// Resolves to whether nothing is left unsaved.
function save(id, options) {
  const row = rows.get(id);
  if (!row) return Promise.resolve(true);
  clearTimeout(row.timer);
  // Leaving the page cannot wait its turn.
  if (options) return write(id, row, options);
  return (row.queue = row.queue.then(() => write(id, row)));
}

async function write(id, row, options) {
  const draft = draftOf(row);
  // While leaving, a save already on its way is what these words follow.
  if (options && row.sending) draft.base = row.sending;
  const send = touched(draft);
  if (!send.length) return !row.mine;
  if (row.held) {
    say("Not saved yet. Choose on the marked row.", true);
    return false;
  }
  const empty = draft.sides.some((words) => !words.trim());
  row.article.classList.toggle("unsaved", empty);
  if (empty) {
    row.failed = false;
    say("A card needs both sides, so that change is not saved yet.", true);
    return false;
  }
  row.sending = draft.sides;
  saving++;
  saves++;
  try {
    await api("/api/cards/update", { id, ...changes(draft) }, options);
    for (const i of send) row.base[i] = row.latest[i] = draft.sides[i];
    row.failed = false;
    say("Saved");
    return true;
  } catch (error) {
    row.failed = true;
    say(`Not saved. ${error.message}`, true);
    return false;
  } finally {
    row.sending = null;
    saving--;
    saves++;
    note(id, row, true);
  }
}

function pageLink(url) {
  if (!/^https?:\/\//i.test(url)) return el("span", { textContent: url, title: url });
  const short = url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return el("a", { href: url, textContent: short, title: url, rel: "noreferrer", target: "_self" });
}

function makeRow(card) {
  const latest = wordsOf(card);
  const draft = kept.read(card.id) ?? fresh(card);
  const area = (i, name, label) => el("textarea", { className: name, value: draft.sides[i], rows: 1, maxLength: limits[name], ariaLabel: label, placeholder: label });
  const areas = [area(0, "question", "Question"), area(1, "answer", "Answer")];
  const meta = el("div", { className: "meta" },
    pageLink(card.url),
    el("button", { type: "button", className: "delete", textContent: "✕", ariaLabel: "Delete this card", title: "Delete", onclick: (event) => remove(card.id, event.detail) }));
  const button = (run) => el("button", { type: "button", onclick: () => run(card.id) });
  const trouble = el("p", { className: "trouble", hidden: true }, el("span"), button(choose), button(discard));
  const article = el("article", {}, meta, ...areas, trouble);
  const stored = touched(draft).length > 0;
  const row = { article, areas, trouble, base: draft.base, latest, mine: draft.mine, stored, held: stored, failed: false, sending: null, queue: Promise.resolve(), timer: null, pending: false };
  areas.forEach((box, i) => {
    box.addEventListener("input", () => {
      grow(box);
      say("Typing…");
      note(card.id, row, true);
      clearTimeout(row.timer);
      row.timer = setTimeout(() => save(card.id), 600);
    });
    box.addEventListener("blur", () => save(card.id));
    box.addEventListener("keydown", (event) => {
      // Return and escape inside an input method belong to the word being composed.
      if (event.isComposing || event.keyCode === 229) return;
      // Return finishes the card, as it holds one question and one short answer.
      if (event.key === "Enter") { event.preventDefault(); box.blur(); }
      if (event.key === "Escape") {
        // Words that are waiting stay until Save or Discard is chosen.
        if (!row.held) {
          box.value = row.base[i] = row.latest[i];
          row.failed = false;
          grow(box);
          note(card.id, row, true);
        }
        box.blur();
      }
    });
  });
  return row;
}

// A pending card is marked, and has the check that adds it to the deck.
function mark(id, row, pending) {
  if (row.pending === pending) return;
  row.pending = pending;
  row.article.classList.toggle("waiting", pending);
  row.article.querySelectorAll(".waits, .check").forEach((node) => node.remove());
  if (!pending) return;
  const meta = row.article.querySelector(".meta");
  meta.prepend(el("b", { className: "waits", textContent: "Waiting for your check" }));
  meta.querySelector(".delete").before(el("button", { type: "button", className: "check", ariaLabel: "Add to your cards", title: "Add to your cards", onclick: (event) => event.detail < 2 && check(id) }));
}

async function check(id) {
  const row = rows.get(id);
  if (!row) return;
  if (values(row).some((words) => !words.trim())) return say("A card needs both sides before it can be added.", true);
  // Typed words are saved first, so the check itself sends none and cannot undo changes made on the page.
  // Pressing it chooses the words on the row.
  row.held = false;
  await save(id);
  if (touched(draftOf(row)).length) return;
  try {
    await api("/api/accept", { id });
    say("Added to your cards");
    await load();
  } catch (error) {
    say(`Not added. ${error.message}`, true);
  }
}

function filter() {
  const wanted = find.value.trim().toLowerCase();
  let shown = 0;
  for (const row of rows.values()) {
    const text = `${values(row).join(" ")} ${row.article.querySelector(".meta").textContent}`.toLowerCase();
    const wasHidden = row.article.hidden;
    row.article.hidden = row.removing || (Boolean(wanted) && !text.includes(wanted) && !row.article.contains(document.activeElement));
    if (wasHidden && !row.article.hidden) row.areas.forEach(grow);
    shown += row.article.hidden ? 0 : 1;
  }
  none.hidden = shown > 0;
  none.textContent = rows.size ? "No card has that word." : "No cards yet. Highlight something in your browser and press ⌥S.";
}

// Brings the page up to date without touching anything being typed.
function show(cards) {
  const ids = new Set(cards.map((card) => card.id));
  for (const [id, row] of rows) {
    if (!ids.has(id)) { row.article.remove(); rows.delete(id); }
  }
  // Cards waiting for a check first, then newest first.
  const ordered = [...cards].sort((a, b) => b.pending - a.pending || b.createdAt - a.createdAt);
  ordered.forEach((card, index) => {
    let row = rows.get(card.id);
    const added = !row;
    if (added) {
      row = makeRow(card);
      rows.set(card.id, row);
    }
    row.latest = wordsOf(card);
    mark(card.id, row, card.pending);
    // Moving a row would take the cursor out of it, so the row being typed in stays put.
    if (list.children[index] !== row.article && !row.article.contains(document.activeElement)) {
      list.insertBefore(row.article, list.children[index] ?? null);
    }
    if (added) row.areas.forEach(grow);
    // Untouched words follow the card, even in the row holding the cursor.
    fill(row, follow(draftOf(row), row.latest));
    note(card.id, row);
  });
  filter();
}

async function load() {
  try {
    const before = saves;
    const result = await api("/api/cards");
    // A list asked for around a save may be older than what the save wrote.
    if (saving || saves !== before) return;
    limits = result.limits;
    show(result.cards);
    if (status.textContent.startsWith("Learn's service")) say("");
    // Try again whatever could not be saved.
    rows.forEach((row, id) => row.failed && !row.held && save(id));
  } catch {
    say("Learn's service has stopped. Start it with ./start.sh", true);
  }
}

function offerUndo() {
  undo.hidden = !deleted.length;
  undo.querySelector("span").textContent = deleted.length > 1 ? `${deleted.length} cards deleted.` : "Card deleted.";
  clearTimeout(offerUndo.timer);
  offerUndo.timer = setTimeout(() => { deleted.length = 0; undo.hidden = true; }, 8000);
}

// A second press this soon is the same double click, now over the row that moved up.
const DOUBLE = 250;
let removedAt = -DOUBLE;
async function remove(id, clicks) {
  if (clicks > 1 && performance.now() - removedAt < DOUBLE) return;
  removedAt = performance.now();
  const row = rows.get(id);
  // Gone from view before the service answers.
  if (row) row.removing = row.article.hidden = true;
  try {
    await api("/api/cards/delete", { id });
    deleted.push(id);
    offerUndo();
    await load();
  } catch (error) {
    if (row) row.removing = row.article.hidden = false;
    say(`Not deleted. ${error.message}`, true);
  }
}

// Each press brings back one card, the last deleted first.
undo.querySelector("button").addEventListener("click", async () => {
  const id = deleted.pop();
  if (!id) return;
  offerUndo();
  try {
    await api("/api/cards/restore", { id });
    await load();
    say("Brought back");
  } catch (error) {
    deleted.push(id);
    offerUndo();
    say(error.message, true);
  }
});

find.addEventListener("input", filter);
document.getElementById("export").addEventListener("click", async () => {
  try {
    // Words just typed go in too.
    const saved = await Promise.all([...rows.keys()].map((id) => save(id)));
    const { file, count, waiting } = await api("/api/export", {});
    const left = waiting ? ` ${waiting} still waiting for your check ${waiting === 1 ? "was" : "were"} left out.` : "";
    const missing = saved.includes(false) ? " Some changes on this page are not saved, so the file does not have them." : "";
    say(`Saved ${count} card${count === 1 ? "" : "s"} to ${file} in Downloads.${left}${missing}`, Boolean(missing));
  } catch (error) {
    say(error.message, true);
  }
});
addEventListener("resize", () => rows.forEach((row) => row.areas.forEach(grow)));
// Closing the window must not lose the last words typed.
addEventListener("pagehide", () => rows.forEach((_, id) => save(id, { keepalive: true })));

// Only the Mac app's window can quit the app.
const app = window.webkit?.messageHandlers?.learn;
if (app) {
  const quit = document.getElementById("quit");
  quit.hidden = false;
  quit.addEventListener("click", () => app.postMessage({ cmd: "quit" }));
}
async function poll() {
  await load();
  setTimeout(poll, 2000);
}
poll();
