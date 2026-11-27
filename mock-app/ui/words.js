// Words being typed, on the stack and on the sheet. A draft remembers the words each side
// started from (its base). A side nobody touched follows the card. A touched side is saved
// only while the card still says its base, so older typing never replaces newer words.
// draft: { sides: [question, answer], base: [question, answer], mine: null, or the typed words
// set aside, with null for a side that was not typed in }
const SIDES = ["question", "answer"];
const tidy = (words) => words.replace(/\r\n?/g, "\n").trim();
const same = (a, b) => typeof a === "string" && typeof b === "string" && tidy(a) === tidy(b);
const wordsOf = (card) => SIDES.map((side) => card[side]);
const fresh = (card) => ({ sides: wordsOf(card), base: wordsOf(card), mine: null });

function follow({ sides, base, mine }, latest) {
  const next = { sides: [...sides], base: [...base], mine };
  latest.forEach((words, i) => {
    if (same(sides[i], words)) next.base[i] = words;
    else if (same(sides[i], base[i])) next.sides[i] = next.base[i] = words;
  });
  return next;
}

const touched = (draft) => [0, 1].filter((i) => !same(draft.sides[i], draft.base[i]));
// A touched side whose card has changed underneath it.
const clashes = (draft, latest) => touched(draft).some((i) => !same(draft.base[i], latest[i]));
// What a save sends: only the sides touched, each with its base.
const changes = (draft) => ({
  ...Object.fromEntries(touched(draft).map((i) => [SIDES[i], draft.sides[i]])),
  base: Object.fromEntries(touched(draft).map((i) => [SIDES[i], draft.base[i]])),
});

// Sets the typed words aside to read the card's newer ones.
const seeNewer = (draft, latest) => ({
  sides: [...latest],
  base: [...latest],
  mine: draft.sides.map((words, i) => (touched(draft).includes(i) ? words : null)),
});
// Takes the typed words up again, now knowing what they will replace.
const useMine = ({ sides, base, mine }, latest) => ({
  sides: sides.map((words, i) => mine[i] ?? words),
  base: base.map((words, i) => (mine[i] === null ? words : latest[i])),
  mine: null,
});

// Changes a box without throwing the cursor to the end.
function put(box, words) {
  if (box.value === words) return;
  const { selectionStart, selectionEnd } = box;
  box.value = words;
  if (document.activeElement === box) box.setSelectionRange(selectionStart, selectionEnd);
}

// Typed words are kept in the browser until they are saved or given up.
const drafts = (prefix) => ({
  read(id) {
    const kept = JSON.parse(localStorage.getItem(prefix + id) ?? "null");
    // An earlier version kept the words alone, so what they started from is unknown.
    return Array.isArray(kept) ? { sides: kept, base: [null, null], mine: null } : kept;
  },
  keep(id, draft) {
    if (touched(draft).length || draft.mine) localStorage.setItem(prefix + id, JSON.stringify(draft));
    else localStorage.removeItem(prefix + id);
  },
  forget: (id) => localStorage.removeItem(prefix + id),
  // Drops kept words once the card says them all. Another window may be the one that kept them,
  // so merely looking at a card never writes or removes anything else.
  settle(id, latest) {
    const kept = this.read(id);
    if (!kept || kept.mine) return;
    if (!touched(follow(kept, latest)).length) this.forget(id);
  },
  ids: () => Object.keys(localStorage).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)),
});
