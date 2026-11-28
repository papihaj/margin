export const LIMIT = 2_000;
export const KEPT_AFTER_DELETE = 24 * 60 * 60 * 1000;

import "../extension/types.js";

const families = globalThis.learnTypes.families.map(([, list]) => list.map(([slug]) => slug));
export const STYLES = families[0].flatMap((_, at) => families.map((list) => list[at]));
const RENAMED = { yellow: "fold", pink: "washi", pass: "boarding", mint: "pin" };
const current = (style) => RENAMED[style] ?? style;

export function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return String(url);
  }
}

const colour = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? value : null);
export const cleanLook = (look) => (colour(look?.paper) && colour(look?.accent) ? { paper: look.paper, accent: look.accent } : null);

export function styleFor(data, url) {
  const site = siteOf(url);
  if (!Object.hasOwn(data.sites, site)) {
    const used = Object.values(data.sites).map((entry) => entry.style);
    const uses = (style) => used.filter((other) => other === style).length;
    data.sites[site] = { style: STYLES.reduce((best, style) => (uses(style) < uses(best) ? style : best)) };
  }
  return data.sites[site].style;
}

export function remember(data, url, look) {
  styleFor(data, url);
  const entry = data.sites[siteOf(url)];
  entry.look ??= cleanLook(look) ?? undefined;
}

export function dressed(data, notes = data.notes) {
  const lookOf = (site) => data.sites[site]?.look ?? null;
  return notes.map((note) => ({
    ...note,
    look: lookOf(siteOf(note.url)),
    group: note.group && { ...note.group, look: lookOf(note.group.site) },
  }));
}

export function trash(data, going, now) {
  for (const note of going) {
    const mates = membersOf(data.notes, note).filter((other) => other !== note).map((other) => other.id);
    data.deleted.push({ ...structuredClone(note), mates, deletedAt: now });
  }
  data.notes = data.notes.filter((note) => !going.includes(note));
  dissolve(data.notes);
}

export function restore(data, ids) {
  const back = data.deleted.filter((entry) => ids.includes(entry.id));
  data.deleted = data.deleted.filter((entry) => !back.includes(entry));
  for (const { deletedAt, mates = [], ...note } of back) {
    const mate = data.notes.find((other) => mates.includes(other.id) && (!other.group || other.group.id === note.group?.id));
    if (note.group && mate) {
      mate.group ??= { ...note.group };
      Object.assign(note, { x: mate.x, y: mate.y });
    }
    data.notes.push(note);
  }
  data.notes.sort((a, b) => a.createdAt - b.createdAt);
  dissolve(data.notes);
  return back.length;
}

export function purge(data, now) {
  const kept = data.deleted.filter((entry) => now - entry.deletedAt < KEPT_AFTER_DELETE);
  const changed = kept.length !== data.deleted.length;
  data.deleted = kept;
  return changed;
}

export function arrange(data) {
  data.sites ??= {};
  data.deleted ??= [];
  for (const [site, entry] of Object.entries(data.sites)) if (typeof entry === "string") data.sites[site] = { style: entry };
  for (const entry of Object.values(data.sites)) entry.style = current(entry.style);
  data.notes = data.notes.map((note) => ({ x: null, y: null, z: 0, group: null, ...note, style: styleFor(data, note.url) }));
  for (const note of data.notes) {
    if (!note.group) continue;
    note.group.style = current(note.group.style);
    note.group.site ??= siteOf(membersOf(data.notes, note)[0].url);
  }
  return data;
}

export const membersOf = (notes, note) => (note.group ? notes.filter((other) => other.group?.id === note.group.id) : [note]);

export function dissolve(notes) {
  for (const note of notes) if (note.group && membersOf(notes, note).length < 2) note.group = null;
}

export const emptyData = () => ({ version: 1, notes: [], deleted: [], sites: {} });

export const tidy = (words) => String(words ?? "").replace(/\r\n?/g, "\n").trim().slice(0, LIMIT);

export function pageKey(url) {
  try {
    const parsed = new URL(url);
    if (!/^#[/!]/.test(parsed.hash)) parsed.hash = "";
    return parsed.href.replace(/\/$/, "");
  } catch {
    return String(url);
  }
}

export const findSame = (notes, url, text) =>
  notes.find((note) => pageKey(note.url) === pageKey(url) && note.text.toLowerCase() === text.toLowerCase());

export function fromCards(cards) {
  return cards.map((card) => ({
    id: card.id,
    text: tidy(card.source?.highlight || `${card.question}\n${card.answer}`),
    url: card.source?.url ?? "",
    title: card.source?.title ?? "",
    createdAt: card.createdAt ?? Date.now(),
  }));
}
