const ext = globalThis.browser ?? chrome;
const SERVICE = "http://127.0.0.1:4777";
const OFFLINE = `Margin isn't running. Open the ${navigator.platform.startsWith("Win") ? "" : "Mac "}app, or get it at github.com/papihaj/margin`;
const STUCK = "Margin isn't answering. Try again in a moment.";
const SOON = 5_000;

async function api(path, body, patience = 75_000) {
  let response;
  try {
    response = await fetch(SERVICE + path, {
      headers: { "x-learn": "1", "x-learn-from": "extension" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(patience),
    });
  } catch (error) {
    return { error: error.name === "TimeoutError" ? STUCK : OFFLINE, retry: true };
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    return { error: result?.error ?? "Margin had a problem.", code: response.status, retry: response.status >= 500 };
  }
  return result;
}

async function flag(tabId, title) {
  await ext.action.setBadgeBackgroundColor({ tabId, color: "#d92d35" });
  await ext.action.setBadgeText({ tabId, text: "!" });
  await ext.action.setTitle({ tabId, title });
}

async function inPage(tab, message) {
  try {
    await ext.scripting.executeScript({ target: { tabId: tab.id }, files: ["types.js", "paper.js", "content.js"], injectImmediately: true });
    return await ext.tabs.sendMessage(tab.id, message);
  } catch {
    await flag(tab.id, "Margin can't read this page.");
    return null;
  }
}

const toast = (tab, text, tone) => inPage(tab, { type: "toast", text, tone });

const timesOff = new Map();
function stillWanted(tabId) {
  const before = timesOff.get(tabId);
  return () => timesOff.get(tabId) === before;
}

const parts = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, share) => toHex(parts(a).map((part, i) => part * (1 - share) + parts(b)[i] * share));
const brightness = (hex) => parts(hex).reduce((sum, part, i) => sum + part * [0.299, 0.587, 0.114][i], 0) / 255;
function hueOf(hex) {
  const [r, g, b] = parts(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 510;
  const saturation = max === min ? 0 : (max - min) / 255 / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.35 || lightness < 0.18 || lightness > 0.85) return null;
  const turn = max === r ? (g - b) / (max - min) : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  return Math.round(((turn + 6) % 6) * 2) % 12;
}

async function pictureShades(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700), credentials: "omit" });
    if (!response.ok) return [];
    const blob = await response.blob();
    if (blob.type.includes("svg")) {
      const found = (await blob.text()).match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi) ?? [];
      return found.map((c) => [(c.length === 4 ? `#${[...c.slice(1)].map((d) => d + d).join("")}` : c).toLowerCase(), 1 / found.length]);
    }
    const side = 48;
    const canvas = new OffscreenCanvas(side, side);
    const brush = canvas.getContext("2d");
    brush.drawImage(await createImageBitmap(blob), 0, 0, side, side);
    const { data } = brush.getImageData(0, 0, side, side);
    const seen = new Map();
    let total = 0;
    for (let at = 0; at < data.length; at += 4) {
      if (data[at + 3] < 200) continue;
      total++;
      const colour = toHex([data[at], data[at + 1], data[at + 2]].map((part) => Math.min(255, Math.round(part / 12) * 12)));
      seen.set(colour, (seen.get(colour) ?? 0) + 1);
    }
    return [...seen].map(([colour, count]) => [colour, count / total]);
  } catch {
    return [];
  }
}

const SPARES = ["#ff6b5e", "#14b8a6", "#8b5cf6", "#f59e0b", "#3b82f6", "#22c55e"];

function mainColour(sources, url) {
  const hues = new Map();
  for (const [shades, worth] of sources) {
    const vivid = shades.filter(([colour]) => hueOf(colour) !== null);
    const total = vivid.reduce((sum, [, weight]) => sum + weight, 0);
    const all = shades.reduce((sum, [, weight]) => sum + weight, 0);
    const trust = worth * Math.min(1, (total / (all || 1)) * 5);
    for (const [colour, weight] of vivid) {
      const hue = hueOf(colour);
      const found = hues.get(hue) ?? { total: 0, shades: new Map() };
      const share = (weight / total) * trust;
      found.total += share;
      found.shades.set(colour, (found.shades.get(colour) ?? 0) + share);
      hues.set(hue, found);
    }
  }
  const best = [...hues.values()].sort((a, b) => b.total - a.total)[0];
  if (best) return [...best.shades].sort((a, b) => b[1] - a[1])[0][0];
  const host = new URL(url).hostname;
  return SPARES[[...host].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % SPARES.length];
}

function tint(colour) {
  let share = 0.3;
  while (share < 0.95 && brightness(mix(colour, "#ffffff", share)) < 0.76) share += 0.05;
  return mix(colour, "#ffffff", share);
}

async function mixLook(raw, url) {
  const [icons, cover] = await Promise.all([
    Promise.all((raw?.icons ?? []).map(pictureShades)),
    raw?.cover ? pictureShades(raw.cover) : [],
  ]);
  const icon = icons.find((shades) => shades.length) ?? [];
  const base = raw?.base;
  const main = base && hueOf(base) !== null ? base : mainColour([[icon, 1.5], [cover, 1.1], [raw?.shades ?? [], 1]], url);
  if (base && brightness(base) < 0.35) return { paper: base, accent: main };
  return { paper: tint(main), accent: main };
}

function firstPart(text, most = 2_000) {
  if (text.length <= most) return { highlight: text };
  let end = text.slice(0, most + 1).search(/\s\S*$/);
  if (end < most - 80) end = /[\uD800-\uDBFF]/.test(text[most - 1]) ? most - 1 : most;
  return { highlight: text.slice(0, end), shortened: true };
}

function dedent(text) {
  const lines = text.split(/\r\n?|\n/).map((line) => line.trimEnd());
  const indent = lines.reduce((least, line) => (line ? Math.min(least, line.length - line.trimStart().length) : least), Infinity);
  return lines.map((line) => line.slice(indent)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const draftOf = (url) => `own:${/#[/!]/.test(url) ? url : url.split("#")[0]}`;
const keptDraft = (url) => inTurn("drafts", () => readDraft(url));
async function readDraft(url) {
  const all = await ext.storage.local.get(null);
  const mine = Object.keys(all).filter((key) => key === "own" || key.startsWith("own:"));
  const old = mine.filter((key) => !(Date.now() - all[key]?.at < KEPT_FOR));
  if (old.length) await ext.storage.local.remove(old);
  const key = [draftOf(url), "own"].find((name) => mine.includes(name) && !old.includes(name));
  return key && all[key].text;
}

function frameSelection() {
  if (window === top || !document.hasFocus()) return "";
  let field = document.activeElement;
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
  if (learnRead.secret(field)) return "";
  const boxed = typeof field?.selectionStart === "number" ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
  const text = boxed || learnRead.text();
  return /^\u2022+$/.test(text.trim()) ? "" : text;
}

async function inFrames(tabId, only) {
  const target = only === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [only] };
  await ext.scripting.executeScript({ target, files: ["read.js"], injectImmediately: true }).catch(() => {});
  const frames = await ext.scripting.executeScript({ target, func: frameSelection, injectImmediately: true }).catch(() => []);
  if (only !== undefined) return frames[0]?.result;
  return frames.map((frame) => frame.result).find((text) => text?.trim());
}

async function save(tab, picked, framed, empty) {
  const wanted = stillWanted(tab.id);
  let found = await inPage(tab, { type: "selection" });
  if (empty && found) found = { ...found, highlight: "", reason: "" };
  if (!empty && !picked?.trim() && found && !found.highlight && !found.reason) picked = await inFrames(tab.id);
  const open = framed || !found || (!found.highlight && (!found.reason || found.pickable));
  if (picked?.trim() && open && /^https?:/i.test(tab.url ?? "")) {
    found = { url: tab.url, title: tab.title ?? "", look: found?.look, ...firstPart(dedent(picked)) };
  }
  if (!found) return;
  if (!found.highlight && found.reason) return toast(tab, found.reason, "warn");
  const kept = await keptDraft(found.url);
  const site = await api(`/api/style?url=${encodeURIComponent(found.url)}`, undefined, 1_500);
  const look = site.look ?? (await mixLook(found.look, found.url));
  if (!found.highlight) {
    if (!wanted()) return;
    const zoom = await ext.tabs.getZoom(tab.id).catch(() => 1);
    const size = (site.size ?? 1) / (zoom || 1);
    return inPage(tab, { type: "own", style: site.style, look, url: found.url, title: found.title, kept, at: empty?.at, size, compact: site.compact, dark: site.dark });
  }
  const result = await api("/api/notes/add", { url: found.url, title: found.title, text: found.highlight, look }, SOON);
  if (!wanted()) return;
  if (result.error) return toast(tab, result.error, "warn");
  if (result.status === "duplicate") return toast(tab, "You already have that note. It is by your cursor now.");
  if (found.shortened) return toast(tab, "Your highlight was long, so only its first part was saved.", "warn");
  renew();
}

async function handleCommand(name, tab, picked, framed) {
  if (name === "all") return ext.tabs.create({ url: `${SERVICE}/notes` });
  if (name !== "save") return;
  tab ??= (await ext.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (tab?.id) await save(tab, picked, framed);
}

ext.commands.onCommand.addListener(handleCommand);

ext.contextMenus.onClicked.addListener(async (info, tab) => {
  const framed = info.frameId > 0;
  const read = framed && info.menuItemId === "save" ? await inFrames(tab.id, info.frameId) : undefined;
  if (read === "") return toast(tab, PRIVATE, "warn");
  return handleCommand(info.menuItemId, tab, read ?? info.selectionText, framed);
});

const onKey = (tabId) => `on:${tabId}`;
const isOn = async (tabId) => Boolean((await ext.storage.session.get(onKey(tabId)))[onKey(tabId)]);
const anyOn = async () => Object.keys(await ext.storage.session.get(null)).some((key) => key.startsWith("on:"));

const queues = new Map();
function inTurn(tabId, job) {
  const run = (queues.get(tabId) ?? Promise.resolve()).then(job);
  queues.set(tabId, run.catch(() => {}));
  return run;
}

const PAGE_SCRIPTS = ["read.js", "types.js", "paper.js", "content.js", "offer.js"];
const PRIVATE = "Margin doesn't read private or hidden text.";
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;

async function mark(tabId, on) {
  await ext.action.setBadgeBackgroundColor({ tabId, color: "#6e6e73" });
  await ext.action.setBadgeText({ tabId, text: on ? "on" : "" });
  const title = on ? "Margin is on for this tab. Click to turn it off." : ext.runtime.getManifest().action.default_title;
  await ext.action.setTitle({ tabId, title });
}

const readable = (tabId) =>
  ext.scripting.executeScript({ target: { tabId }, func: () => true, injectImmediately: true }).then(() => true, () => false);

async function dress(tabId) {
  await mark(tabId, true);
  try {
    await ext.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS, injectImmediately: true });
  } catch {
  }
}
const refresh = (tabId) =>
  inTurn(tabId, async () => {
    if (!(await isOn(tabId))) return;
    await dress(tabId);
  }).catch(() => {});

const stopScripts = (tabId) =>
  ext.scripting
    .executeScript({
      target: { tabId },
      injectImmediately: true,
      func: () => {
        dispatchEvent(new Event("learn-retire"));
        for (const name of ["__learn", "__learnOffer"]) {
          try {
            window[name]?.stop?.();
          } catch {}
          delete window[name];
        }
        document.querySelectorAll("learn-notes, learn-offer").forEach((left) => left.remove());
      },
    })
    .catch(() => {});

async function latestVersion() {
  const browserName = ext.runtime.getURL("").startsWith("moz-extension:") ? "moz" : "chrome";
  return (await api(`/api/extension-version?browser=${browserName}`, undefined, 1_500)).version;
}
const noted = (async () => {
  if ((await ext.storage.session.get("loaded")).loaded !== undefined) return;
  await ext.storage.session.set({ loaded: (await latestVersion()) ?? "" });
})();

async function outdated(latest) {
  await noted;
  if (!latest || ext.runtime.getManifest().update_url) return false;
  const { loaded } = await ext.storage.session.get("loaded");
  if (!loaded) await ext.storage.session.set({ loaded: latest });
  return Boolean(loaded) && loaded !== latest && !(await anyOn());
}

async function renew() {
  if (await outdated(await latestVersion())) ext.runtime.reload();
}

async function reloadedFor(tabId, latest) {
  if (!(await outdated(latest))) return false;
  await ext.storage.local.set({ resume: { tabId, at: Date.now() } });
  ext.runtime.reload();
  return true;
}

async function turnOn(tab, { checkFiles, said }) {
  if (!(await readable(tab.id))) return flag(tab.id, "Margin can't read this page.");
  const latest = await latestVersion();
  if (checkFiles && (await reloadedFor(tab.id, latest))) return;
  await ext.storage.session.set({ [onKey(tab.id)]: true });
  await dress(tab.id);
  await toast(tab, latest ? said : `${said} ${OFFLINE}`, latest ? undefined : "warn");
}

async function turnOff(tab) {
  timesOff.set(tab.id, (timesOff.get(tab.id) ?? 0) + 1);
  await ext.storage.session.remove(onKey(tab.id));
  await mark(tab.id, false);
  await stopScripts(tab.id);
}

async function setOn(tab, on, { checkFiles = true, said = "Margin is on for this tab." } = {}) {
  await inTurn(tab.id, async () => {
    const was = await isOn(tab.id);
    if (!(typeof on === "function" ? on(was) : on)) return turnOff(tab);
    return was ? dress(tab.id) : turnOn(tab, { checkFiles, said });
  });
}

const toggle = (tab) => setOn(tab, (was) => !was);
ext.action.onClicked.addListener(toggle);

ext.tabs.onUpdated.addListener((tabId, change) => { if (change.status) refresh(tabId); });
ext.tabs.onRemoved.addListener((tabId) => inTurn(tabId, () => ext.storage.session.remove(onKey(tabId))));

const reach = (tab) =>
  ext.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["read.js", "hold.js"], injectImmediately: true }).catch(() => {});

ext.runtime.onInstalled.addListener(async () => {
  await ext.scripting.unregisterContentScripts().catch(() => {});
  const old = Object.keys(await ext.storage.local.get(null)).filter((key) => key.startsWith("draft:"));
  await ext.storage.local.remove(["sites", ...old]);
  await ext.contextMenus.removeAll();
  ext.contextMenus.create({ id: "save", title: "Save as sticky note", contexts: ["selection"] });
  ext.contextMenus.create({ id: "all", title: "See all notes", contexts: ["action"] });
  for (const tab of await ext.tabs.query({ url: ["http://*/*", "https://*/*"] })) {
    if (tab.discarded) continue;
    reach(tab);
    inTurn(tab.id, async () => { if (!(await isOn(tab.id))) await stopScripts(tab.id); });
  }
});

(async () => {
  const { resume } = await ext.storage.local.get("resume");
  if (!resume) return;
  await ext.storage.local.remove("resume");
  if (Date.now() - resume.at > 30_000) return;
  const tab = await ext.tabs.get(resume.tabId).catch(() => null);
  if (tab) await setOn(tab, true, { checkFiles: false });
})();

const ROUTES = {
  "own-keep": ({ url, text }, sender) => inTurn("drafts", async () => {
    const key = draftOf(url ?? sender.tab?.url ?? "");
    await ext.storage.local.remove("own");
    await (text ? ext.storage.local.set({ [key]: { text, at: Date.now() } }) : ext.storage.local.remove(key));
    return {};
  }),
  "own-add": async ({ url, title, text, look }) => {
    const result = await api("/api/notes/add", { url, title, text, look }, SOON);
    if (!result.error) await inTurn("drafts", () => ext.storage.local.remove([draftOf(url), "own"]));
    return result;
  },
  save: (_, sender) => handleCommand("save", sender.tab).then(() => ({})),
  blank: ({ at }, sender) => save(sender.tab, undefined, false, { at }).then(() => ({})),
  held: ({ text }, sender) => handleCommand("save", sender.tab, text, sender.frameId > 0).then(() => ({})),
  idle: async (_, sender) => ({ on: await isOn(sender.tab?.id) }),
  restored: async (_, sender) => {
    const on = await isOn(sender.tab?.id);
    if (on) refresh(sender.tab.id);
    return { on };
  },
};

ext.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== ext.runtime.id || !Object.hasOwn(ROUTES, message.type)) return false;
  ROUTES[message.type](message, sender).then(reply);
  return true;
});
