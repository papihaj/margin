const list = document.getElementById("notes");
const find = document.getElementById("find");
const count = document.getElementById("count");
const sites = document.getElementById("sites");
let site = null;
let tab = "notes";
if (native) document.body.classList.add("native");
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
  await Promise.all(ids.map((id) => rows.get(id)).filter(Boolean).map((row) => save(row)));
  try {
    await api("/api/notes/delete-many", { ids });
  } catch {
    return;
  }
  for (const id of ids) if (!rows.get(id)?.dirty) localStorage.removeItem(draftKey(id));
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
    const looks = JSON.stringify(lookOf(note));
    let item = bin.get(note.id);
    if (item && item.looks !== looks) {
      item.element.remove();
      item = null;
    }
    if (!item) {
      const { sheet, link } = learnPaper.build(note, ...lookOf(note));
      link.target = native ? "_self" : "_blank";
      const time = document.createElement("span");
      const button = Object.assign(document.createElement("button"), { type: "button", className: "pill", textContent: "Restore", onclick: () => bringBack([note.id]) });
      const element = document.createElement("figure");
      const foot = document.createElement("figcaption");
      foot.append(time, button);
      element.append(sheet, foot);
      bin.set(note.id, (item = { element, time, looks }));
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
  const searching = event.target === find && !(event.key.toLowerCase() === "a" && (event.metaKey || event.ctrlKey) && !find.value);
  if (event.target.isContentEditable || searching) return;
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
  const flat = (text) => text.replace(/\s+/g, " ").toLowerCase();
  const wanted = flat(find.value.trim());
  let shown = 0;
  for (const row of rows.values()) {
    const text = flat(`${row.words.textContent} ${row.url} ${row.site}`);
    const matches = (!site || row.site === site) && (!wanted || text.includes(wanted));
    row.sheet.hidden = !matches && document.activeElement !== row.words;
    shown += row.sheet.hidden ? 0 : 1;
  }
  count.textContent = rows.size || "";
  document.getElementById("all").hidden = !rows.size;
  none.hidden = !offline && shown > 0;
  none.querySelector("strong").textContent = offline ? "Margin isn't running" : rows.size ? "No matching notes" : "No notes yet";
  none.querySelector("p").textContent = offline ? "Open the Margin app."
    : rows.size ? "Try another word or website." : "Highlight something in your browser with ⌘ held down.";
}

let drawn = "";
function showSites(notes) {
  const found = new Map();
  for (const note of notes) {
    const name = note.site;
    const entry = found.get(name) ?? { count: 0, look: note.look };
    entry.count++;
    found.set(name, entry);
  }
  if (site && !found.has(site)) site = null;
  showStyle(found);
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
  sites.replaceChildren(...(found.size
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
    if (!row || (row.looks !== JSON.stringify(lookOf(note)) && !editing(row))) {
      const next = Object.assign(makeRow(note), { url: note.url, site: note.site });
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
    settings = result.sites;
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

const COLOURS = ["#f2b705", "#f4793b", "#e5534b", "#e56a9a", "#8b6fd6", "#3b82f6", "#14a89d", "#4caf50"];
const colours = document.getElementById("colours");
const papers = document.getElementById("papers");
const papersToggle = document.getElementById("papers-toggle");
let settings = {};
const picker = Object.assign(document.createElement("input"), { type: "color", title: "Pick any colour" });
picker.setAttribute("aria-label", "Pick any colour");
picker.addEventListener("change", () => customize({ accent: picker.value }));
let styled = "";

async function customize(change) {
  try {
    await api("/api/sites/customize", { site, ...change });
  } catch {
    return;
  }
  changed();
  await load();
}

function showStyle(found) {
  const panel = document.getElementById("style");
  panel.hidden = !site || !found.has(site);
  if (panel.hidden) return;
  const entry = settings[site] ?? {};
  const next = JSON.stringify([site, entry]);
  if (next === styled) return;
  styled = next;
  const chosen = entry.accent ?? null;
  const auto = Object.assign(document.createElement("button"), { type: "button", className: "auto", textContent: "From the site", onclick: () => customize({ accent: null }) });
  auto.setAttribute("aria-pressed", String(!chosen));
  const swatch = (colour) => {
    const button = Object.assign(document.createElement("button"), { type: "button", title: colour, onclick: () => customize({ accent: colour }) });
    button.style.background = colour;
    button.setAttribute("aria-label", `Use colour ${colour}`);
    button.setAttribute("aria-pressed", String(chosen === colour));
    return button;
  };
  picker.value = chosen ?? entry.look?.accent ?? "#f2b705";
  if (!picker.isConnected) colours.replaceChildren(picker);
  for (const child of [...colours.children]) if (child !== picker) child.remove();
  picker.before(auto, ...COLOURS.map(swatch));
  const accent = chosen ?? entry.look?.accent;
  const top = papers.scrollTop;
  papers.replaceChildren(...learnTypes.families.flatMap(([, list]) => list).map(([slug, name]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", title: name, onclick: () => customize({ style: slug }) });
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-pressed", String(entry.style === slug));
    button.append(learnPaper.blank(slug, accent ? { paper: "#ffffff", accent } : null));
    return button;
  }));
  papers.scrollTop = top;
}

papersToggle.addEventListener("click", () => {
  papers.hidden = !papers.hidden;
  papersToggle.setAttribute("aria-expanded", String(!papers.hidden));
  papersToggle.textContent = papers.hidden ? "Change paper" : "Done";
});

function open(name) {
  tab = name;
  clear();
  for (const button of document.querySelectorAll("nav button")) button.setAttribute("aria-pressed", String(button.dataset.tab === name));
  for (const section of document.querySelectorAll("body > section")) section.hidden = section.id !== `tab-${name}`;
  scrollTo(0, 0);
}
for (const button of document.querySelectorAll("nav button")) button.addEventListener("click", () => open(button.dataset.tab));

const send = (message) => native?.postMessage(message);
const state = { hidden: false, onTop: true, login: false, size: "medium", compact: false };
window.setState = (next) => {
  Object.assign(state, next);
  for (const [id, on] of [["shown", !state.hidden], ["onTop", state.onTop], ["login", state.login], ["compact", state.compact]]) {
    document.getElementById(id).setAttribute("aria-checked", String(on));
  }
  for (const button of document.querySelectorAll("#size button")) button.setAttribute("aria-pressed", String(button.dataset.size === state.size));
  document.getElementById("connected").textContent = state.connected ? "Connected" : "Not connected yet";
  document.getElementById("connected-help").textContent = state.connected ? "Your browser is saving to Margin."
    : "Add the Margin extension once, in Chrome, Ardia, Edge or Brave. This turns green when you use it.";
  document.getElementById("dot").classList.toggle("on", Boolean(state.connected));
  document.getElementById("folder-problem").hidden = state.folderReady !== false;
};
for (const button of document.querySelectorAll("[data-set]")) {
  button.addEventListener("click", () => send({ cmd: "set", name: button.dataset.set, value: button.getAttribute("aria-checked") !== "true" }));
}
for (const button of document.querySelectorAll("#size button")) button.addEventListener("click", () => send({ cmd: "set", name: "size", value: button.dataset.size }));
document.getElementById("gather").addEventListener("click", () => send({ cmd: "gather" }));
document.getElementById("folder").addEventListener("click", () => send({ cmd: "extension" }));
document.getElementById("quit").addEventListener("click", () => send({ cmd: "quit" }));
if (native) {
  const demo = document.getElementById("demo");
  demo.target = "_self";
  demo.addEventListener("click", (event) => { event.preventDefault(); send({ cmd: "demo" }); });
}
const asked = new URLSearchParams(location.search).get("tab");
if (document.getElementById(`tab-${asked}`)) open(asked);
send({ cmd: "state" });

find.addEventListener("input", () => {
  clear();
  filter();
});
window.flush = () => Promise.all([...rows.values()].map((row) => save(row)));
addEventListener("note-deleted", load);
addEventListener("pagehide", () => rows.forEach((row) => save(row, { keepalive: true })));

async function poll() {
  await load();
  setTimeout(poll, 1500);
}
poll();
