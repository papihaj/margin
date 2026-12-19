const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const LIMIT = 2_000;
const LONGEST_ADDRESS = 8_000;
const KEPT_AFTER_DELETE = 24 * 60 * 60 * 1_000;
const WEEK = 604_800_000;
const RENAMED = { yellow: "fold", pink: "washi", pass: "boarding", mint: "pin" };
const SPOT = ["x", "y", "scale", "wide", "tall", "group"];

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SCALES = [0.7, 2];
const STRETCHES = [0.8, 2];
const clamp = (value, [low, high]) => Math.min(Math.max(value, low), high);
const shapeOf = ({ scale, wide, tall } = {}) => ({ scale: clamp(scale ?? 1, SCALES), wide: clamp(wide ?? 1, STRETCHES), tall: clamp(tall ?? 1, STRETCHES) });

const isText = (value) => typeof value === "string";
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isColour = (value) => isText(value) && /^#[0-9a-fA-F]{6}$/.test(value);
const tidy = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
const unreadable = () => new Error("unreadable");

const readLook = (value) => (isObject(value) && isText(value.paper) && isText(value.accent) ? { paper: value.paper, accent: value.accent } : undefined);

function readGroup(value) {
  if (!isObject(value) || !isText(value.id)) return undefined;
  return { id: value.id, style: isText(value.style) ? value.style : "fold", site: isText(value.site) ? value.site : "" };
}

function readNote(value) {
  if (!isObject(value) || !isText(value.id) || !isText(value.text) || !isText(value.url)) throw unreadable();
  const number = (key) => (isNumber(value[key]) ? value[key] : undefined);
  const within = (key, limits) => (isNumber(value[key]) ? clamp(value[key], limits) : undefined);
  return tidy({
    id: value.id,
    text: value.text,
    url: value.url,
    title: isText(value.title) ? value.title : "",
    createdAt: number("createdAt") ?? 0,
    style: isText(value.style) ? value.style : "",
    x: number("x"),
    y: number("y"),
    z: Number.isInteger(value.z) ? clamp(value.z, [-1_000_000_000, 1_000_000_000]) : 0,
    scale: within("scale", SCALES),
    wide: within("wide", STRETCHES),
    tall: within("tall", STRETCHES),
    group: readGroup(value.group),
    deletedAt: number("deletedAt"),
    touched: number("touched"),
    spared: typeof value.spared === "boolean" ? value.spared : undefined,
    paper: isText(value.paper) ? value.paper : undefined,
  });
}

function readSite(value) {
  if (isText(value)) return { style: value };
  if (!isObject(value)) throw unreadable();
  return tidy({ style: isText(value.style) ? value.style : "", look: readLook(value.look), accent: isText(value.accent) ? value.accent : undefined });
}

function readShelf(value) {
  if (!isObject(value) || !Number.isInteger(value.version) || !Array.isArray(value.notes)) throw unreadable();
  const deleted = value.deleted ?? [];
  const sites = value.sites ?? {};
  if (!Array.isArray(deleted) || !isObject(sites)) throw unreadable();
  return {
    version: value.version,
    notes: value.notes.map(readNote),
    deleted: deleted.map(readNote),
    sites: Object.assign(Object.create(null), Object.fromEntries(Object.entries(sites).map(([name, site]) => [name, readSite(site)]))),
  };
}

const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
};
const written = (shelf) => JSON.stringify(sorted(shelf), null, 2);
const copy = (shelf) => structuredClone({ ...shelf, sites: { ...shelf.sites } });

// Families that are only used in their season, never in the everyday mix.
const seasons = ["Christmas", "Winter"];

// Out of 5 new websites, how many get a seasonal design, and from which families.
// Christmas designs stop after the 25th; winter ones are common until New Year's Day, then rarer until March.
function season(day) {
  const [month, date] = [day.getMonth() + 1, day.getDate()];
  if (month === 12 && date <= 14) return { share: 1, families: ["Christmas", "Winter"] };
  if (month === 12 && date <= 25) return { share: 3, families: ["Christmas", "Winter"] };
  if (month === 12 || (month === 1 && date === 1)) return { share: 3, families: ["Winter"] };
  if (month === 1 || month === 2) return { share: 1, families: ["Winter"] };
  return { share: 0, families: [] };
}

const today = () => (process.env.MARGIN_TODAY ? new Date(`${process.env.MARGIN_TODAY}T12:00:00`) : new Date());

function readPapers(file) {
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((one) => one.startsWith("  families: "));
  if (!line) throw new Refused(500, "The note designs could not be read.");
  const families = JSON.parse(line.slice("  families: ".length, -1));
  const mixed = (chosen) => {
    const slugs = chosen.map((family) => family[1].map((paper) => paper[0]));
    const longest = Math.max(0, ...slugs.map((list) => list.length));
    return Array.from({ length: longest }, (_, at) => slugs.filter((list) => at < list.length).map((list) => list[at])).flat();
  };
  const order = mixed(families);
  const everyday = mixed(families.filter((family) => !seasons.includes(family[0])));
  if (!everyday.length) throw new Refused(500, "The note designs could not be read.");
  const seasonal = Object.fromEntries(seasons.map((name) => [name, mixed(families.filter((family) => family[0] === name))]));
  return { order, everyday, seasonal };
}

function siteOf(address) {
  if (address === "") return "Notes";
  try {
    const host = new URL(address).hostname.toLowerCase();
    if (!host) return address;
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return address;
  }
}

function pageKey(address) {
  let key = address;
  try {
    const parts = new URL(address);
    if (!(parts.hash.startsWith("#/") || parts.hash.startsWith("#!"))) parts.hash = "";
    key = parts.href;
  } catch {}
  return key.endsWith("/") ? key.slice(0, -1) : key;
}

const sameWords = (text) => text.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const segments = new Intl.Segmenter();

function kept(text, most) {
  let result = "";
  let count = 0;
  for (const { segment } of segments.segment(text)) {
    if (count === most || result.length + segment.length > most) break;
    result += segment;
    count++;
  }
  return result;
}

class Library {
  constructor({ directory, papers, bin, trash, lifetime, fading }) {
    this.papers = papers;
    this.bin = bin;
    this.trashItem = trash;
    this.lifetime = lifetime;
    this.fading = fading;
    this.held = () => new Set();
    this.onChange = () => {};
    this.onTrash = () => {};
    this.checked = 0;
    this.grouping = [];
    this.queue = Promise.resolve();
    this.seed = crypto.randomUUID();
    const named = path.join(directory, "notes.json");
    fs.mkdirSync(directory, { recursive: true });
    const linked = fs.lstatSync(named, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
    if (linked && !fs.existsSync(named)) throw new Refused(500, `${named} could not be read, so nothing was changed. It points to a file that is missing.`);
    this.file = linked ? fs.realpathSync(named) : named;
    let before = null;
    if (fs.existsSync(this.file)) {
      try {
        this.shelf = readShelf(JSON.parse(fs.readFileSync(this.file, "utf8").replace(/^﻿/, "")));
      } catch {
        throw new Refused(500, `${this.file} could not be read, so nothing was changed. Fix or move the file.`);
      }
      if (this.shelf.version !== 1) throw new Refused(500, `${this.file} is from another version, so nothing was changed.`);
      before = written(this.shelf);
    } else {
      this.shelf = { version: 1, notes: [], deleted: [], sites: Object.create(null) };
    }
    this.arrange();
    this.forgetDeleted();
    this.unwritten = before !== written(this.shelf);
  }

  current(style) {
    const name = Object.hasOwn(RENAMED, style) ? RENAMED[style] : style;
    return this.papers.order.includes(name) ? name : "";
  }

  tidy() {
    if (this.unwritten) {
      try {
        this.write();
        this.unwritten = false;
      } catch {}
    }
    const folder = path.dirname(this.file);
    for (const name of fs.readdirSync(folder)) {
      if (name.startsWith(`${path.basename(this.file)}.tmp-`)) fs.rmSync(path.join(folder, name), { force: true });
    }
  }

  arrange() {
    const now = Date.now();
    const { shelf } = this;
    for (const note of shelf.deleted) note.deletedAt ??= now;
    for (const note of shelf.notes) if (!(note.touched > 0 && note.touched >= note.createdAt)) note.touched = now;
    for (const site of Object.values(shelf.sites)) site.style = this.current(site.style);
    for (const name of Object.keys(shelf.sites).sort()) if (!shelf.sites[name].style) shelf.sites[name].style = this.pick(name);
    for (const note of [...shelf.notes, ...shelf.deleted]) {
      const own = this.current(note.paper ?? "");
      if (own) note.paper = own;
      else delete note.paper;
      note.style = own || this.styleFor(note.url);
    }
    for (const note of shelf.notes) {
      if (!note.group) continue;
      const first = shelf.notes.find((one) => one.group?.id === note.group.id);
      const group = { ...note.group };
      group.site ||= siteOf(first.url);
      group.style = this.current(group.style) || (shelf.sites[group.site]?.style ?? this.styleFor(first.url));
      note.group = group;
    }
  }

  pick(name) {
    const used = new Map();
    for (const site of Object.values(this.shelf.sites)) used.set(site.style, (used.get(site.style) ?? 0) + 1);
    const times = (style) => used.get(style) ?? 0;
    const now = season(today());
    const seasonal = now.families.flatMap((name) => this.papers.seasonal[name] ?? []);
    const choices = seasonal.length && crypto.randomInt(5) < now.share ? seasonal : this.papers.everyday;
    const fewest = Math.min(...choices.map(times));
    const rank = (style) => crypto.createHash("sha1").update(`${this.seed} ${name} ${style}`).digest("hex");
    return choices.filter((style) => times(style) === fewest).map((style) => [rank(style), style]).sort()[0]?.[1] ?? "fold";
  }

  styleFor(url) {
    const name = siteOf(url);
    if (this.shelf.sites[name]) return this.shelf.sites[name].style;
    const chosen = this.pick(name);
    this.shelf.sites[name] = { style: chosen };
    return chosen;
  }

  write() {
    const next = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(next, written(this.shelf), { flush: true });
    for (let tries = 0; ; tries++) {
      try {
        return fs.renameSync(next, this.file);
      } catch (error) {
        if (tries === 20 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) {
          fs.rmSync(next, { force: true });
          throw error;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
  }

  restore(before) {
    this.shelf = { ...before, sites: Object.assign(Object.create(null), before.sites) };
  }

  change(work) {
    const before = copy(this.shelf);
    try {
      const result = work();
      this.write();
      this.onChange();
      return result;
    } catch (error) {
      this.restore(before);
      if (error instanceof Refused) throw error;
      throw new Refused(500, "Your notes could not be saved.");
    }
  }

  look(name) {
    const site = this.shelf.sites[name];
    if (!site) return undefined;
    if (!site.accent) return site.look;
    return { paper: site.look?.paper ?? "#ffffff", accent: site.accent };
  }

  age(note, now) {
    if (!this.fading || note.touched === undefined) return 0;
    return Math.max(0, (now - note.touched) / this.lifetime);
  }

  dressed(notes) {
    const now = Date.now();
    return notes.map((note) => {
      const faded = Math.floor(Math.min(this.age(note, now), 1) * 100) / 100;
      const site = siteOf(note.url);
      return tidy({
        ...note,
        faded: faded > 0 ? faded : undefined,
        site,
        look: this.look(site),
        group: note.group && tidy({ ...note.group, look: this.look(note.group.site) }),
      });
    });
  }

  get notes() {
    return this.dressed(this.shelf.notes);
  }

  get sites() {
    return this.shelf.sites;
  }

  find(id) {
    const note = isText(id) ? this.shelf.notes.find((one) => one.id === id) : undefined;
    if (!note) throw new Refused(404, "That note is gone.");
    return note;
  }

  members(note) {
    if (!note.group) return [note];
    return this.shelf.notes.filter((one) => one.group?.id === note.group.id);
  }

  dissolve() {
    const counts = new Map();
    for (const note of this.shelf.notes) if (note.group) counts.set(note.group.id, (counts.get(note.group.id) ?? 0) + 1);
    for (const note of this.shelf.notes) if (note.group && counts.get(note.group.id) < 2) delete note.group;
  }

  words(value) {
    const text = (isText(value) ? value : "").replace(/\r\n?/g, "\n").trim();
    if (!text) throw new Refused(400, "The note is empty.");
    const result = kept(text, LIMIT);
    if (!result) throw new Refused(400, "The note is too long.");
    return result;
  }

  add({ url, title, text, look }) {
    const address = (isText(url) ? url : "").slice(0, LONGEST_ADDRESS);
    const own = url === "";
    if (!own && !/^https?:\/\//i.test(address)) throw new Refused(400, "Only web pages can be saved.");
    const saying = this.words(text);
    return this.change(() => {
      const name = siteOf(address);
      const chosen = this.styleFor(address);
      if (!this.shelf.sites[name].look && isObject(look) && isColour(look.paper) && isColour(look.accent)) {
        this.shelf.sites[name].look = { paper: look.paper, accent: look.accent };
      }
      const page = pageKey(address);
      const words = sameWords(saying);
      const same = own ? null : this.shelf.notes.find((one) => pageKey(one.url) === page && sameWords(one.text) === words);
      if (same) {
        const pile = this.members(same);
        const top = Math.max(...pile.map((one) => one.z)) + 1;
        for (const note of pile) {
          delete note.x;
          delete note.y;
        }
        same.z = top;
        this.renew(same, Date.now());
        return { status: "duplicate", note: this.dressed([same])[0] };
      }
      const now = Date.now();
      const note = { id: crypto.randomUUID(), text: saying, url: address, title: Array.from(isText(title) ? title : "").slice(0, 200).join(""), createdAt: now, style: chosen, z: 0, touched: now };
      this.shelf.notes.push(note);
      return { status: "saved", note: this.dressed([note])[0] };
    });
  }

  update(id, text) {
    const note = this.find(id);
    const sent = (isText(text) ? text : "").replace(/\r\n/g, "\n").trim();
    if (sent.length > Math.max(LIMIT, note.text.length)) throw new Refused(400, "The note is too long.");
    if (!sent) throw new Refused(400, "The note is empty.");
    this.change(() => {
      note.text = sent;
      this.renew(note, Date.now());
    });
  }

  touch(id) {
    const note = this.find(id);
    this.change(() => this.renew(note, Date.now()));
  }

  renew(note, now) {
    note.touched = now;
    delete note.spared;
  }

  setFading(on) {
    if (on === this.fading) return;
    if (on) {
      const now = Date.now();
      this.change(() => this.shelf.notes.forEach((note) => this.renew(note, now)));
    }
    this.fading = on;
    this.onChange();
  }

  choosePaper({ id, style }) {
    if (!this.papers.order.includes(style)) throw new Refused(400, "That paper does not exist.");
    const note = this.find(id);
    this.change(() => {
      if (note.group) for (const one of this.members(note)) one.group.style = style;
      note.paper = style;
      note.style = style;
    });
  }

  free(name, folder) {
    let spot = path.join(folder, `${name}.txt`);
    for (let number = 2; fs.existsSync(spot); number++) spot = path.join(folder, `${name} ${number}.txt`);
    return spot;
  }

  async discard(going) {
    let name = `Margin - ${going.length} notes`;
    if (going.length === 1) {
      let first = Array.from(sameLine(going[0].text).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")).slice(0, 40);
      while (Buffer.byteLength(first.join("")) > 120) first.pop();
      name = `Margin note - ${first.join("")}`;
    }
    const staging = path.join(path.dirname(this.file), "Trashed");
    fs.mkdirSync(staging, { recursive: true });
    const spot = this.free(name, staging);
    fs.writeFileSync(spot, going.map((note) => `${note.text}\n\n${note.url}\n`).join("\n----\n\n"));
    try {
      if (this.bin) {
        fs.mkdirSync(this.bin, { recursive: true });
        fs.renameSync(spot, this.free(name, this.bin));
      } else {
        await this.trashItem(spot);
      }
    } catch (error) {
      fs.rmSync(spot, { force: true });
      throw error;
    }
  }

  trash(ids) {
    const next = this.queue.then(() => this.trashNow(ids));
    this.queue = next.catch(() => {});
    return next;
  }

  async trashNow(ids) {
    const leaving = new Set(ids);
    const going = this.shelf.notes.filter((note) => leaving.has(note.id));
    if (!going.length) return 0;
    try {
      await this.discard(going);
    } catch {
      throw new Refused(500, "Your notes could not be moved to the Recycle Bin, so nothing was deleted.");
    }
    this.change(() => {
      this.shelf.notes = this.shelf.notes.filter((note) => !leaving.has(note.id));
      this.dissolve();
    });
    this.onTrash(going.map((note) => note.id));
    return going.length;
  }

  async delete(id) {
    await this.trash([this.find(id).id]);
  }

  async deleteMany(ids) {
    if (!Array.isArray(ids) || !ids.every(isText)) throw new Refused(400, "Nothing was chosen.");
    return this.trash(ids);
  }

  forgetDeleted() {
    const now = Date.now();
    const before = this.shelf.deleted.length;
    this.shelf.deleted = this.shelf.deleted.filter((note) => now - (note.deletedAt ?? 0) < KEPT_AFTER_DELETE);
    return before !== this.shelf.deleted.length;
  }

  async purge() {
    const before = copy(this.shelf);
    if (this.forgetDeleted()) {
      try {
        this.write();
        this.onChange();
      } catch {
        this.restore(before);
      }
    }
    if (!this.spareMissed()) return;
    await this.trashFaded();
  }

  spareMissed() {
    const now = Date.now();
    const away = Math.min(3_600_000, this.lifetime / 2);
    const returning = now - this.checked > away;
    this.checked = now;
    const missed = this.shelf.notes.filter((note) => this.age(note, now) >= 1 && note.spared !== true);
    if (!returning || !missed.length) return true;
    const day = this.lifetime / 7;
    try {
      this.change(() => {
        for (const note of missed) {
          note.touched = now - this.lifetime + day;
          note.spared = true;
        }
      });
      return true;
    } catch {
      this.checked = 0;
      return false;
    }
  }

  async trashFaded() {
    const now = Date.now();
    const inUse = this.held();
    const over = this.shelf.notes.filter((note) => this.age(note, now) >= 1 && !inUse.has(note.id)).map((note) => note.id);
    if (!over.length) return;
    try {
      this.write();
      await this.trash(over);
    } catch {}
  }

  place({ ids, x, y, onto }) {
    if (!Array.isArray(ids) || !ids.every(isText) || !isNumber(x) || !isNumber(y)) throw new Refused(400, "A place is missing.");
    const moved = [...new Set(ids)].map((id) => this.find(id)).sort((a, b) => a.z - b.z);
    const moving = new Set(moved.map((note) => note.id));
    const target = isText(onto) && !moving.has(onto) ? this.find(onto) : null;
    const earlier = copy(this.shelf).notes;
    this.change(() => {
      if (target) {
        const under = this.members(target).filter((note) => !moving.has(note.id));
        const group = target.group ?? { id: crypto.randomUUID(), style: target.style, site: siteOf(target.url) };
        const { scale, wide, tall } = target;
        let top = Math.max(...under.map((note) => note.z));
        for (const note of moved) note.z = ++top;
        for (const note of [...under, ...moved]) {
          Object.assign(note, { group: { ...group }, scale, wide, tall, x, y });
          for (const key of SPOT) if (note[key] === undefined) delete note[key];
        }
      } else {
        const leaving = moved.filter((note) => this.members(note).some((one) => !moving.has(one.id)));
        for (const note of leaving) delete note.group;
        for (const note of moved) Object.assign(note, { x, y });
      }
      this.dissolve();
    });
    if (target) this.remember(earlier);
  }

  remember(earlier) {
    const changed = this.shelf.notes.flatMap((note) => {
      const was = earlier.find((one) => one.id === note.id);
      return was && spot(was) !== spot(note) ? [{ was, now: spot(note) }] : [];
    });
    if (changed.length) this.grouping = changed;
  }

  ungroup() {
    const last = this.grouping;
    const stillThere = (step) => this.shelf.notes.some((note) => note.id === step.was.id && spot(note) === step.now);
    if (!last.length || !last.every(stillThere)) return false;
    try {
      this.change(() => {
        for (const { was } of last) {
          const note = this.find(was.id);
          for (const key of SPOT) {
            if (was[key] === undefined) delete note[key];
            else note[key] = structuredClone(was[key]);
          }
          note.z = was.z;
        }
        this.dissolve();
      });
    } catch {
      return false;
    }
    this.grouping = [];
    return true;
  }

  resize(ids, shape, x, y) {
    const chosen = new Set(ids);
    if (!isNumber(x) || !isNumber(y)) return;
    this.change(() => {
      for (const note of this.shelf.notes) {
        if (!chosen.has(note.id)) continue;
        Object.assign(note, { scale: shape.scale, wide: shape.wide, tall: shape.tall, x, y });
        if (shape.wide === 1) delete note.wide;
        if (shape.tall === 1) delete note.tall;
      }
    });
  }

  flip(id) {
    const note = this.find(id);
    this.change(() => {
      note.z = Math.min(...this.members(note).map((one) => one.z)) - 1;
    });
  }

  customize({ site: name, style, accent }) {
    if (!isText(name) || !this.shelf.sites[name]) throw new Refused(404, "That website has no notes yet.");
    if (style !== undefined && style !== null && !this.papers.order.includes(style)) throw new Refused(400, "That paper does not exist.");
    if (accent !== undefined && accent !== null && !isColour(accent)) throw new Refused(400, "That is not a colour.");
    this.change(() => {
      const site = this.shelf.sites[name];
      if (isText(style)) {
        site.style = style;
        for (const note of [...this.shelf.notes, ...this.shelf.deleted]) {
          if (siteOf(note.url) === name) {
            note.style = style;
            delete note.paper;
          }
          if (note.group?.site === name) note.group.style = style;
        }
      }
      if (accent === null) delete site.accent;
      if (isText(accent)) site.accent = accent;
    });
  }

  preview(url) {
    const name = siteOf(url);
    return { style: this.shelf.sites[name]?.style ?? this.pick(name), look: this.look(name) };
  }
}

const sameLine = (text) => text.split(/\s+/).filter(Boolean).join(" ");
const spot = (note) => JSON.stringify(sorted(SPOT.map((key) => note[key] ?? null)));

module.exports = { Library, Refused, readPapers, siteOf, shapeOf, clamp, SCALES, STRETCHES, LIMIT, WEEK };
