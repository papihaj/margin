// Draws whatever the card service says, and sends key presses and clicks back to it.
const native = window.webkit?.messageHandlers?.learn;
if (native) document.body.classList.add("native");

const pile = document.getElementById("pile");
const floating = document.getElementById("floating");
let state = null;
let drawn = "";
let leaving = false;
let told = null;
// When the answer on show first appeared, and whether the reader just closed a message.
let answered = { id: null, at: 0 };
// Long enough after the answer starts to show that it can be read.
const READ_MS = 250;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};

async function api(path, body) {
  const response = await fetch(path, {
    headers: { "x-learn": "1" },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

async function send(type, extra = {}) {
  try {
    const reply = await api("/api/action", { type, cardId: state?.view.cardId, ...extra });
    render(reply);
    return reply;
  } catch {
    offline();
  }
}

// Let the card visibly go somewhere before the state moves on.
async function leave(direction, type, extra) {
  const card = floating.querySelector(".card");
  if (!card || leaving) return;
  leaving = true;
  card.classList.add(`leave-${direction}`);
  await new Promise((done) => setTimeout(done, 90));
  leaving = false;
  drawn = "";
  await send(type, extra);
}

const rate = (rating) => {
  if (state.view.kind === "card" && state.view.seenAnswer) leave(rating === "bad" ? "left" : "right", "rate", { rating });
};
const flip = () => {
  floating.querySelector(".card")?.classList.toggle("flipped");
  return send("flip");
};
const putBack = () => (state.view.kind === "card" && !state.view.confirmDelete ? leave("down", "dismiss") : send("dismiss"));
// Words being typed are kept until they are saved, so a restart cannot eat them.
const typed = drafts("learn-typing-");
// The words in the open editor, and whether they are parked, waiting for the reader: found again after
// being left unsaved, or typed over a card that has since changed.
let draft = null;
let parked = false;
const areas = () => [...floating.querySelectorAll("textarea")];
const readEditor = () => (draft.sides = areas().map((area) => area.value));
let editSide = "front";

// Brings the editor up to date with its card, without rebuilding it under the cursor.
function mind() {
  const { view, card } = state;
  readEditor();
  draft = follow(draft, wordsOf(card));
  areas().forEach((area, i) => put(area, draft.sides[i]));
  typed.settle(card.id, wordsOf(card));
  const clash = clashes(draft, wordsOf(card));
  parked = clash || Boolean(draft.mine) || (parked && touched(draft).length > 0);
  // The newer words are there to be read. Typing waits until the reader has chosen.
  areas().forEach((area) => (area.readOnly = Boolean(draft.mine)));
  const find = (selector) => floating.querySelector(`.card.edit ${selector}`);
  find("header span").textContent = parked ? "Not saved yet" : "In your own words";
  find(".face").classList.toggle("parked", parked);
  const note = find(".note");
  // The service's complaint about an empty side no longer holds once both have words.
  const error = draft.sides.every((words) => words.trim()) ? "" : view.error ?? "";
  note.textContent = clash ? "Card changed" : draft.mine ? "Newer words" : error;
  note.hidden = !note.textContent;
  note.classList.toggle("problem", clash || Boolean(error));
  const other = find(".other");
  other.textContent = clash ? "See newer" : "Use my words";
  other.hidden = !clash && !draft.mine;
  find(".discard").textContent = parked ? "Discard" : "Cancel";
  find(".main").hidden = Boolean(draft.mine);
}
function swap() {
  const latest = wordsOf(state.card);
  readEditor();
  draft = clashes(draft, latest) ? seeNewer(draft, latest) : useMine(draft, latest);
  areas().forEach((area, i) => put(area, draft.sides[i]));
  typed.keep(state.card.id, draft);
  mind();
}

async function save() {
  const id = state.view.cardId;
  mind();
  // Newer words are never replaced before the reader has chosen to, and words set aside
  // are not dropped by saving nothing.
  if (draft.mine || clashes(draft, wordsOf(state.card))) return;
  // A window with nothing typed must not drop words kept by another.
  const own = touched(draft).length > 0;
  const reply = await send("editSave", changes(draft));
  if (reply?.saved && own) typed.forget(id);
}
// Cancel and Discard give the typed words up.
function cancel() {
  readEditor();
  if (touched(draft).length || draft.mine) typed.forget(state.view.cardId);
  send("dismiss");
}
// Escape does too for words just typed. Words that were waiting stay for later.
const escape = () => (parked ? send("dismiss") : cancel());
// Dragging moves the whole stack. On the answer side of a card it rates instead,
// unless the drag starts on the header.
let held = null;
function grab(event) {
  if (event.button !== 0 || event.target.closest("textarea, .key, #close, a")) return;
  const target = event.target.closest("#pile, .card");
  if (!target) return;
  const header = event.clientY - target.getBoundingClientRect().top < 44;
  const swipes = target.classList.contains("card") && state?.view.face === "back" && state.view.kind === "card" && !header;
  held = { target, swipes, x: event.clientX, y: event.clientY, dx: 0, moved: false };
  try {
    target.setPointerCapture(event.pointerId);
  } catch {
    // Made-up pointers in tests cannot be captured.
  }
}
function pull(event) {
  if (!held) return;
  held.dx = event.clientX - held.x;
  if (!held.moved && Math.hypot(held.dx, event.clientY - held.y) < 6) return;
  held.moved = true;
  if (held.swipes) {
    held.target.style.translate = `${held.dx}px 0`;
    held.target.style.rotate = `${held.dx / 24}deg`;
  } else if (native) {
    // The app takes over from here and follows the pointer until the button is let go.
    native.postMessage({ cmd: "drag" });
    held = null;
  }
}
function drop(event) {
  if (!held) return;
  const { target, swipes, dx, moved } = held;
  held = null;
  target.style.translate = target.style.rotate = "";
  if (swipes && moved) {
    if (Math.abs(dx) > 70) rate(dx < 0 ? "bad" : "good");
    return;
  }
  if (moved || event.type === "pointercancel" || !state) return;
  if (state.view.kind === "notice") return void send("dismiss");
  if (target.id === "pile") send("take");
  else if (state.view.kind === "card") flip();
}
addEventListener("pointerdown", grab);
addEventListener("pointermove", pull);
addEventListener("pointerup", drop);
addEventListener("pointercancel", drop);
function key(cap, label, run, tone = "") {
  // The second click of a double click lands on whatever has just taken the first one's place.
  return el("button", { type: "button", className: `key ${tone}`, onclick: (event) => { event.stopPropagation(); if (event.detail < 2) run(); } },
    cap ? el("kbd", { textContent: cap }) : null, label);
}

function face(side, card, words, footer) {
  return el("section", { className: `face ${side}` },
    el("header"),
    el("p", { className: "words" }, words),
    el("footer", {}, ...footer));
}

function cardNode(snapshot) {
  const { view, card } = snapshot;
  // One obvious thing to do on each side.
  const front = [key("space", "Show answer", flip, "main")];
  // Built once for each side, since a button can only sit in one place.
  const confirm = () => [key("⌫", "Delete", () => send("delete"), "red"), key("", "Keep it", () => send("dismiss"))];
  const back = [key("1", "Again", () => rate("bad"), "red"), key("2", "Got it", () => rate("good"), "main")];
  return el("article", { className: "card" },
    el("div", { className: "turn" }, face("front", card, card.question, view.confirmDelete ? confirm() : front), face("back", card, card.answer, view.confirmDelete ? confirm() : back)));
}

function editorNode(snapshot) {
  const { card } = snapshot;
  const stored = typed.read(card.id);
  draft = stored ?? fresh(card);
  parked = Boolean(stored);
  const area = (value, label, maxLength) =>
    el("textarea", { value, rows: 2, maxLength, ariaLabel: label, spellcheck: true, oninput: () => { readEditor(); typed.keep(card.id, draft); } });
  return el("article", { className: "card edit" },
    el("section", { className: "face" },
      el("header", {}, el("span", { textContent: "In your own words" })),
      area(draft.sides[0], "Question", 200),
      area(draft.sides[1], "Answer", 300),
      el("footer", {},
        el("span", { className: "note" }),
        key("", "See newer", swap, "other"),
        key("", "Cancel", cancel, "discard"),
        key("↵", "Save", save, "main end"))));
}

function noticeNode(text, again = false) {
  const footer = again
    ? [key("", "Close", () => send("dismiss")), key("space", "Go through again", () => send("practice"), "main end")]
    : [el("span", { className: "note", textContent: "click to close" })];
  return el("article", { className: "card notice" },
    el("section", { className: "face" },
      el("header", {}, el("span", { textContent: "Learn" })),
      el("p", { className: "words", textContent: text }),
      el("footer", {}, ...footer)));
}

// Long text gets smaller rather than being cut off, and the ruled lines close up with it.
function fit() {
  for (const words of floating.querySelectorAll(".words")) {
    let size = 19;
    words.style.fontSize = words.style.lineHeight = "";
    const face = words.closest(".face");
    face.style.removeProperty("--line");
    while (words.scrollHeight > words.clientHeight && size > 11) {
      words.style.fontSize = `${--size}px`;
      words.style.lineHeight = `${Math.round(size * 1.35)}px`;
      face.style.setProperty("--line", words.style.lineHeight);
    }
  }
}

// About 6 pixels for each of the first cards, then less, never more than 72.
const thickness = (count) => (count ? Math.max(6, Math.round(72 * (1 - Math.exp(-count / 12)))) : 0);

function drawPile({ count, top }) {
  const layers = Math.round(thickness(count) / 3);
  const shadows = Array.from({ length: layers }, (_, i) => `${-Math.ceil((i + 1) / 4)}px ${-(i + 1) * 3}px 0 ${i % 2 ? "#ffffff" : "#8397c2"}`);
  const sheet = document.getElementById("sheet");
  sheet.style.boxShadow = [...shadows, "0 -4px 22px #0b132b66"].join(", ");
  sheet.dataset.thick = layers * 3;
  const words = top ? top.question : count ? "All caught up. Click to go through your cards again." : "No cards yet.";
  document.getElementById("pile-text").textContent = words;
  pile.setAttribute("aria-label", `Take the top card. ${words}`);
  pile.classList.remove("away");
}

// The Mac app only takes the keyboard while a card is in the hand.
function wantKeys(focus) {
  if (focus === told) return;
  told = focus;
  native?.postMessage({ cmd: "keys", focus });
}

// Words typed and never saved, such as when the service restarted mid-edit, are opened again
// when the stack comes back, and offered on the resting stack after that.
const gone = new Set();
const unsaved = () => typed.ids().find((id) => !gone.has(id));
async function showUnsaved() {
  editSide = "front";
  for (let id; (id = unsaved()); ) {
    const reply = await send("resume", { id });
    if (reply?.view.kind === "edit" && !typed.read(id)) {
      // The card already says these words.
      await send("dismiss");
    } else if (reply?.view.kind === "rest") {
      // The card has been deleted. Its words stay, in case it is brought back.
      gone.add(id);
      offerUnsaved(Boolean(unsaved()));
    } else return;
  }
}
document.getElementById("unsaved").addEventListener("click", showUnsaved);
function offerUnsaved(show) {
  document.getElementById("unsaved").hidden = !show;
  document.body.classList.toggle("has-unsaved", show);
}

function render(next) {
  if (state && next?.ui && state.ui && next.ui !== state.ui && next.view.kind === "rest") return location.reload();
  if (!next || leaving || (state && next.boot === state.boot && next.rev < state.rev)) return;
  const cameDue = state && !state.top && next.top;
  const cameBack = !state || next.boot !== state.boot;
  // A card may have been brought back.
  if (state && next.count !== state.count) gone.clear();
  // A card that has just joined the deck is seen to land on it.
  if (state && next.boot === state.boot && next.count > state.count) {
    pile.classList.remove("landed");
    void pile.offsetWidth;
    pile.classList.add("landed");
    native?.postMessage({ cmd: "news" });
  }
  state = next;
  const { view, card } = next;
  if (cameDue) native?.postMessage({ cmd: "news" });
  const shownAnswer = view.kind === "card" && view.seenAnswer ? view.cardId : null;
  if (shownAnswer !== answered.id) answered = { id: shownAnswer, at: Date.now() };
  drawPile(next);
  offerUnsaved(view.kind === "rest" && Boolean(unsaved()));
  document.body.dataset.view = view.kind;
  // Only rebuild when the thing on screen changes, so typing and animations survive.
  // An open editor is never rebuilt. It is brought up to date where it stands.
  const identity = JSON.stringify(view.kind === "edit" ? [view.kind, view.cardId] : [view.kind, view.cardId, view.text, view.confirmDelete, card?.question, card?.answer]);
  if (identity !== drawn) {
    const previous = floating.querySelector(".card");
    const again = previous?.dataset.card && previous.dataset.card === `${view.kind}:${view.cardId}`;
    drawn = identity;
    let node = null;
    if (view.kind === "notice") node = noticeNode(view.text, view.again);
    else if (view.kind === "edit" && card) node = editorNode(next);
    else if (view.kind === "card" && card) node = cardNode(next);
    if (node) {
      node.dataset.card = `${view.kind}:${view.cardId}`;
      if (again) node.style.animation = "none";
      if (again && view.face === "back") node.classList.add("flipped");
    }
    floating.replaceChildren(...(node ? [node] : []));
    fit();
    if (view.kind === "edit") floating.querySelectorAll("textarea")[editSide === "back" ? 1 : 0]?.focus();
  }
  const current = floating.querySelector(".card");
  if (view.kind === "edit" && card) mind();
  if (current && view.kind === "card") {
    current.classList.toggle("flipped", view.face === "back");
    // The hidden side must not be reachable with the keyboard.
    current.querySelector(".face.front").inert = view.face === "back";
    current.querySelector(".face.back").inert = view.face !== "back";
  }
  wantKeys(view.kind === "card" || view.kind === "edit");
  if (cameBack && view.kind === "rest" && unsaved()) showUnsaved();
}

function offline() {
  drawn = "";
  state = null;
  const editing = floating.querySelector(".card.edit footer");
  // Leave the editor up, so nothing that was typed disappears.
  if (editing) {
    editing.replaceChildren(el("span", { className: "note problem", textContent: "Learn's service stopped. Your words are kept." }));
    return;
  }
  pile.classList.add("away");
  offerUnsaved(false);
  document.body.dataset.view = "notice";
  floating.replaceChildren(noticeNode("Learn's card service has stopped. Start it again with ./start.sh"));
  floating.querySelector("footer").replaceChildren();
  wantKeys(false);
  native?.postMessage({ cmd: "news" });
}

addEventListener("keydown", (event) => {
  // Return and escape inside an input method belong to the word being composed.
  if (!state || event.isComposing || event.keyCode === 229) return;
  const { view } = state;
  if (view.kind === "edit") {
    if (event.key === "Escape") { event.preventDefault(); escape(); }
    // Return saves. Shift and return starts a new line. On a button, it presses the button.
    if (event.key === "Enter" && !event.shiftKey && !event.target.closest?.("button")) { event.preventDefault(); save(); }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
  const keys = {
    // Space always does the next thing: show the answer, then move on.
    " ": () => {
      if (view.kind === "card") return view.face !== "back" ? flip() : Date.now() - answered.at >= READ_MS && rate("good");
      if (view.kind === "notice") return send(view.again ? "practice" : "dismiss");
      return send("take");
    },
    Enter: () => (view.kind === "rest" ? send("take") : null),
    1: () => rate("bad"),
    2: () => rate("good"),
    ArrowLeft: () => rate("bad"),
    ArrowRight: () => rate("good"),
    Backspace: () => send("delete"),
    Delete: () => send("delete"),
    Escape: putBack,
  };
  const run = keys[event.key];
  if (!run) return;
  // Enter and space on a focused button already click it.
  if ((event.key === "Enter" || event.key === " ") && event.target.closest?.("button") && event.target !== pile) return;
  event.preventDefault();
  run();
});

pile.addEventListener("click", (event) => { if (event.detail === 0) send("take"); });
window.learn = { take: () => send("take") };

async function poll() {
  try {
    render(await api("/api/state"));
  } catch {
    offline();
  }
  setTimeout(poll, 300);
}
poll();
