const native = window.webkit?.messageHandlers?.learn;
const styles = new CSSStyleSheet();
styles.replaceSync(learnPaper.css);
document.adoptedStyleSheets = [styles];

async function api(path, body, options = {}) {
  const response = await fetch(path, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }), ...options });
  if (!response.ok) throw new Error();
  return response.json();
}
const changed = () => native?.postMessage({ cmd: "changed" });

const draftKey = (id) => `note:${id}`;
const typed = (row) => row.words.innerText.trim();
const lookOf = (note) => (note.group ? [note.group.style, note.group.look] : [note.style, note.look]);

async function save(row, options) {
  clearTimeout(row.timer);
  const text = typed(row);
  if (!row.dirty || !text) return;
  try {
    await api("/api/notes/update", { id: row.id, text }, options);
    row.saved = text;
    if (typed(row) === text) {
      row.dirty = false;
      localStorage.removeItem(draftKey(row.id));
    }
    row.sheet.classList.remove("unsaved");
    changed();
  } catch {
    row.sheet.classList.add("unsaved");
  }
}

function makeRow(note) {
  const draft = localStorage.getItem(draftKey(note.id));
  const { sheet, words } = learnPaper.build({ ...note, text: draft ?? note.text }, ...lookOf(note));
  words.setAttribute("contenteditable", "plaintext-only");
  words.setAttribute("role", "textbox");
  words.setAttribute("aria-label", "Note");
  const row = { id: note.id, looks: JSON.stringify(lookOf(note)), sheet, words, saved: note.text, dirty: draft !== null, timer: null };
  words.addEventListener("input", () => {
    row.dirty = true;
    localStorage.setItem(draftKey(note.id), typed(row));
    clearTimeout(row.timer);
    row.timer = setTimeout(() => save(row), 500);
  });
  words.addEventListener("blur", () => {
    if (typed(row)) return save(row);
    words.textContent = row.saved;
    row.dirty = false;
    localStorage.removeItem(draftKey(note.id));
  });
  words.addEventListener("keydown", (event) => { if (event.key === "Escape") words.blur(); });
  const remove = Object.assign(document.createElement("button"), { type: "button", className: "delete", textContent: "✕", title: "Delete this note. It is kept for 24 hours." });
  remove.addEventListener("click", async () => {
    remove.disabled = true;
    await save(row);
    try {
      await api("/api/notes/delete", { id: note.id });
    } catch {
      remove.disabled = false;
      return;
    }
    localStorage.removeItem(draftKey(note.id));
    row.dirty = false;
    changed();
    dispatchEvent(new Event("note-deleted"));
  });
  sheet.append(remove);
  return row;
}

function follow(row, note) {
  if (!row.dirty && document.activeElement !== row.words && row.words.textContent !== note.text) {
    row.words.textContent = row.saved = note.text;
  }
  if (row.dirty && document.activeElement !== row.words) save(row);
}
