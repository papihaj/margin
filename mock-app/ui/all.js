const list = document.getElementById("notes");
const find = document.getElementById("find");
const count = document.getElementById("count");
const sites = document.getElementById("sites");
let site = null;
let tab = "notes";
if (native) document.body.classList.add("native");
const siteOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const none = document.getElementById("none");
const rows = new Map();
let offline = false;
const bar = document.getElementById("bar");
const picked = new Set();
let deleted = [];
let hideUndo;

function paint() {
  for (const [id, row] of rows) row.sheet.classList.toggle("selected", picked.has(id));
  const choosing = picked.size > 0;
  bar.hidden = !choosing && !deleted.length;
  const amount = choosing ? picked.size : deleted.length;
  bar.querySelector("span").textContent = `${amount} note${amount === 1 ? "" : "s"} ${choosing ? "selected" : "deleted"}`;
  document.getElementById("remove").hidden = document.getElementById("done").hidden = !choosing;
  document.getElementById("undo").hidden = choosing;
}

function selectAll() {
  document.activeElement?.blur();
  picked.clear();
  for (const [id, row] of rows) if (!row.sheet.hidden) picked.add(id);
  paint();
}

function clear() {
  picked.clear();
  paint();
}

async function removePicked() {
  const ids = [...picked];
  if (!ids.length) return;
  for (const id of ids) {
    const row = rows.get(id);
    if (row) row.dirty = false;
    localStorage.removeItem(draftKey(id));
  }
  try {
    await api("/api/notes/delete-many", { ids });
  } catch {
    return;
  }
  deleted = ids;
  picked.clear();
  clearTimeout(hideUndo);
  hideUndo = setTimeout(() => { deleted = []; paint(); }, 20_000);
  changed();
  await load();
}

async function bringBack(ids) {
  try {
    await api("/api/notes/restore", { ids });
  } catch {
    return;
  }
  deleted = deleted.filter((id) => !ids.includes(id));
  changed();
  await load();
}

function undo() {
  if (deleted.length) bringBack(deleted);
}

const bin = new Map();
const left = (note) => {
  const minutes = Math.max(1, Math.ceil((note.deletedAt + 24 * 60 * 60 * 1000 - Date.now()) / 60_000));
  return minutes > 60 ? `${Math.ceil(minutes / 60)} hours left` : `${minutes} minute${minutes === 1 ? "" : "s"} left`;
};

function showDeleted(notes) {
  const ids = new Set(notes.map((note) => note.id));
  for (const [id, item] of bin) {
    if (!ids.has(id)) { item.element.remove(); bin.delete(id); }
  }
  [...notes].sort((a, b) => b.deletedAt - a.deletedAt).forEach((note, index) => {
    let item = bin.get(note.id);
    if (!item) {
      const { sheet, link } = learnPaper.build(note, ...lookOf(note));
      link.target = native ? "_self" : "_blank";
      const time = document.createElement("span");
      const button = Object.assign(document.createElement("button"), { type: "button", className: "pill", textContent: "Restore", onclick: () => bringBack([note.id]) });
      const element = document.createElement("figure");
      const foot = document.createElement("figcaption");
      foot.append(time, button);
      element.append(sheet, foot);
      bin.set(note.id, (item = { element, time }));
    }
    item.time.textContent = left(note);
    const holder = document.getElementById("gone");
    if (holder.children[index] !== item.element) holder.insertBefore(item.element, holder.children[index] ?? null);
  });
  document.getElementById("no-gone").hidden = notes.length > 0;
  document.getElementById("gone-count").textContent = notes.length || "";
}

document.getElementById("all").addEventListener("click", selectAll);
document.getElementById("remove").addEventListener("click", removePicked);
document.getElementById("undo").addEventListener("click", undo);
document.getElementById("done").addEventListener("click", clear);
addEventListener("keydown", (event) => {
  const writing = event.target.isContentEditable || (event.target === find && find.value);
  if (writing) return;
  if (tab !== "notes" && event.key.toLowerCase() !== "z") return;
  const command = event.metaKey || event.ctrlKey;
  const run = command && event.key.toLowerCase() === "a" ? selectAll
    : command && event.key.toLowerCase() === "z" ? undo
    : event.key === "Backspace" || event.key === "Delete" ? removePicked
    : event.key === "Escape" ? clear
    : null;
  if (!run) return;
  event.preventDefault();
  run();
});
list.addEventListener("mousedown", (event) => {
  const sheet = event.target.closest(".paper");
  if (!sheet || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  const [id] = [...rows].find(([, row]) => row.sheet === sheet);
  if (!picked.delete(id)) picked.add(id);
  paint();
});
list.addEventListener("click", (event) => { if (event.metaKey || event.ctrlKey) event.preventDefault(); });

function filter() {
  const wanted = find.value.trim().toLowerCase();
  let shown = 0;
  for (const row of rows.values()) {
    const text = `${typed(row)} ${row.url}`.toLowerCase();
    const matches = (!site || siteOf(row.url) === site) && (!wanted || text.includes(wanted));
    row.sheet.hidden = !matches && document.activeElement !== row.words;
    shown += row.sheet.hidden ? 0 : 1;
  }
  count.textContent = rows.size || "";
  document.getElementById("all").hidden = !rows.size;
  none.hidden = !offline && shown > 0;
  none.querySelector("strong").textContent = offline ? "Margin isn't running" : rows.size ? "No matching notes" : "No notes yet";
  none.querySelector("p").textContent = offline ? "Start it with ./start.sh"
    : rows.size ? "Try another word or website." : "Highlight something in your browser and press ⌥S.";
}

let drawn = "";
function showSites(notes) {
  const found = new Map();
  for (const note of notes) {
    const name = siteOf(note.url);
    const entry = found.get(name) ?? { count: 0, look: note.look };
    entry.count++;
    found.set(name, entry);
  }
  if (site && !found.has(site)) site = null;
  const next = JSON.stringify([site, [...found]]);
  if (next === drawn) return;
  drawn = next;
  const chip = (name, label, amount, look) => {
    const button = Object.assign(document.createElement("button"), { type: "button", onclick: () => { site = name; clear(); showSites(notes); filter(); } });
    button.setAttribute("aria-pressed", String(site === name));
    if (name) {
      const dot = document.createElement("i");
      if (look) dot.style.background = look.accent;
      button.append(dot);
    }
    button.append(label, Object.assign(document.createElement("small"), { textContent: amount }));
    return button;
  };
  sites.replaceChildren(...(found.size > 1
    ? [chip(null, "All", notes.length), ...[...found].sort((a, b) => b[1].count - a[1].count).map(([name, entry]) => chip(name, name, entry.count, entry.look))]
    : []));
}

function show(notes) {
  const ids = new Set(notes.map((note) => note.id));
  for (const [id, row] of rows) {
    if (!ids.has(id)) { row.sheet.remove(); rows.delete(id); picked.delete(id); }
  }
  [...notes].sort((a, b) => b.createdAt - a.createdAt).forEach((note, index) => {
    let row = rows.get(note.id);
    if (!row || (row.looks !== JSON.stringify(lookOf(note)) && document.activeElement !== row.words)) {
      const next = Object.assign(makeRow(note), { url: note.url });
      next.sheet.querySelector(".link").target = native ? "_self" : "_blank";
      row?.sheet.replaceWith(next.sheet);
      rows.set(note.id, (row = next));
    }
    if (list.children[index] !== row.sheet && !row.sheet.contains(document.activeElement)) {
      list.insertBefore(row.sheet, list.children[index] ?? null);
    }
    follow(row, note);
  });
}

async function load() {
  try {
    const result = await api("/api/notes");
    showSites(result.notes);
    show(result.notes);
    showDeleted(result.deleted);
    offline = false;
  } catch {
    offline = true;
  }
  filter();
  paint();
}

function open(name) {
  tab = name;
  clear();
  for (const button of document.querySelectorAll("nav button")) button.setAttribute("aria-pressed", String(button.dataset.tab === name));
  for (const section of document.querySelectorAll("body > section")) section.hidden = section.id !== `tab-${name}`;
  scrollTo(0, 0);
}
for (const button of document.querySelectorAll("nav button")) button.addEventListener("click", () => open(button.dataset.tab));

const shownSwitch = document.getElementById("shown");
window.setHidden = (hidden) => shownSwitch.setAttribute("aria-checked", String(!hidden));
shownSwitch.addEventListener("click", () => native?.postMessage({ cmd: "visibility", hidden: shownSwitch.getAttribute("aria-checked") === "true" }));
document.getElementById("gather").addEventListener("click", () => native?.postMessage({ cmd: "gather" }));
document.getElementById("quit").addEventListener("click", () => native?.postMessage({ cmd: "quit" }));
native?.postMessage({ cmd: "state" });

find.addEventListener("input", filter);
addEventListener("note-deleted", load);
addEventListener("pagehide", () => rows.forEach((row) => save(row, { keepalive: true })));

async function poll() {
  await load();
  setTimeout(poll, 1500);
}
poll();
