const native = window.webkit?.messageHandlers?.learn;
const onWindows = navigator.platform.startsWith("Win");
const styles = new CSSStyleSheet();
styles.replaceSync(learnPaper.css);
document.adoptedStyleSheets = [styles];

async function api(path, body, options = {}) {
  const response = await fetch(path, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }), ...options });
  if (!response.ok) throw new Error();
  return response.json();
}
const changed = () => native?.postMessage({ cmd: "changed" });
const touch = (id) => api("/api/notes/touch", { id }).then(changed, () => {});
const fade = (element, note) => element.style.setProperty("--faded", note.faded ?? 0);

const LIMIT = 2000;
const draftKey = (id) => `note:${id}`;
const typed = (row) => row.words.innerText.trim();
const lookOf = (note) => (note.group ? [note.group.style, note.group.look] : [note.style, note.look]);
const editing = (row) => document.activeElement === row.words && document.hasFocus();

function readDraft(note) {
  const kept = localStorage.getItem(draftKey(note.id));
  if (kept === null) return null;
  let draft;
  try {
    draft = JSON.parse(kept);
  } catch {}
  if (typeof draft?.text !== "string") draft = { text: kept, base: note.text };
  if (draft.text.trim() && draft.text !== note.text && draft.base === note.text) return draft.text;
  localStorage.removeItem(draftKey(note.id));
  return null;
}

function warn(row, problem) {
  const link = row.sheet.querySelector(".link");
  if (problem) link.dataset.problem = problem;
  else delete link.dataset.problem;
}

async function save(row, options) {
  clearTimeout(row.timer);
  if (row.adding) {
    await row.adding.catch(() => {});
    return save(row, options);
  }
  const text = typed(row);
  if (!row.dirty || !text) return;
  const most = Math.max(LIMIT, row.saved.length);
  if (text.length > most) return warn(row, `Too long by ${text.length - most}, not saved`);
  try {
    if (row.fresh) {
      row.adding = api("/api/notes/add", { url: "", title: "", text }, options);
      const { note } = await row.adding.finally(() => { row.adding = null; });
      localStorage.removeItem(draftKey(row.id));
      rows.delete(row.id);
      row.id = note.id;
      row.fresh = false;
      rows.set(row.id, row);
    } else {
      await api("/api/notes/update", { id: row.id, text }, options);
    }
    row.saved = text;
    if (typed(row) === text) {
      row.dirty = false;
      localStorage.removeItem(draftKey(row.id));
    } else if (typed(row)) {
      localStorage.setItem(draftKey(row.id), JSON.stringify({ text: typed(row), base: text }));
    }
    warn(row, "");
    changed();
  } catch {
    warn(row, "Not saved yet");
  }
}

function makeRow(note) {
  const draft = readDraft(note);
  const { sheet, words } = learnPaper.build({ ...note, text: draft ?? note.text }, ...lookOf(note));
  words.setAttribute("contenteditable", "plaintext-only");
  words.setAttribute("role", "textbox");
  words.setAttribute("aria-label", "Note");
  const row = { id: note.id, looks: JSON.stringify(lookOf(note)), sheet, words, saved: note.text, dirty: draft !== null, timer: null };
  words.addEventListener("input", () => {
    row.dirty = true;
    const text = typed(row);
    if (text) localStorage.setItem(draftKey(row.id), JSON.stringify({ text, base: row.saved }));
    else localStorage.removeItem(draftKey(row.id));
    clearTimeout(row.timer);
    row.timer = setTimeout(() => save(row), 500);
  });
  words.addEventListener("focus", () => native?.postMessage({ cmd: "typing", id: row.id }));
  words.addEventListener("blur", () => {
    native?.postMessage({ cmd: "typing", id: "" });
    if (typed(row)) return save(row);
    if (!document.hasFocus()) return;
    words.textContent = row.saved;
    row.dirty = false;
    localStorage.removeItem(draftKey(row.id));
  });
  words.addEventListener("keydown", (event) => { if (event.key === "Escape") words.blur(); });
  const remove = Object.assign(document.createElement("button"), { type: "button", className: "delete", textContent: "✕", title: `Move this note to the ${onWindows ? "Recycle Bin" : "Trash"}` });
  remove.addEventListener("click", async () => {
    remove.disabled = true;
    row.leaving = (async () => {
      await save(row);
      const tossed = await window.crumple?.(sheet, row.id).catch(() => null);
      try {
        await api("/api/notes/delete", { id: row.id });
      } catch {
        tossed?.undo();
        remove.disabled = false;
        row.leaving = null;
        return;
      }
      tossed?.done();
      if (!row.dirty) localStorage.removeItem(draftKey(row.id));
      changed();
      dispatchEvent(new Event("note-deleted"));
    })();
  });
  sheet.append(remove);
  return row;
}

function follow(row, note) {
  if (row.dirty && !typed(row) && !editing(row) && note.text !== row.saved) row.dirty = false;
  if (!row.dirty && !editing(row) && note.text !== row.saved) {
    row.words.textContent = row.saved = note.text;
  }
  if (row.dirty && !editing(row)) save(row);
}
