// Connects the page to the card service on this computer.
// One source for both browsers: Chrome calls its API "chrome", Firefox and Zen "browser".
const ext = globalThis.browser ?? chrome;
const SERVICE = "http://127.0.0.1:4777";
const OFFLINE = "Learn isn't running. Start it with ./start.sh";
const STUCK = "Learn isn't answering. Try again in a moment.";
// Writing a card returns at once, and so does saving its words, when the service is well.
const SOON = 5_000;

async function api(path, body, patience = 75_000) {
  let response;
  try {
    response = await fetch(SERVICE + path, {
      headers: { "x-learn": "1" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(patience),
    });
  } catch (error) {
    return { error: error.name === "TimeoutError" ? STUCK : OFFLINE, retry: true };
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    return { error: result?.error ?? "Learn had a problem.", code: response.status, retry: response.status >= 500 };
  }
  return result;
}

// The browser's own pages and its add-on store cannot be read, so the toolbar icon says why.
async function flag(tabId, title) {
  await ext.action.setBadgeBackgroundColor({ tabId, color: "#d92d35" });
  await ext.action.setBadgeText({ tabId, text: "!" });
  await ext.action.setTitle({ tabId, title });
}

async function inPage(tab, message) {
  try {
    await ext.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"], injectImmediately: true });
    return await ext.tabs.sendMessage(tab.id, message);
  } catch {
    await flag(tab.id, "Learn can't read this page.");
    return null;
  }
}

const toast = (tab, text, tone) => inPage(tab, { type: "toast", text, tone });

// An action still waiting for the service when its tab is switched off shows nothing.
const timesOff = new Map();
function stillWanted(tabId) {
  const before = timesOff.get(tabId);
  return () => timesOff.get(tabId) === before;
}

async function save(tab) {
  const wanted = stillWanted(tab.id);
  const found = await inPage(tab, { type: "selection" });
  if (!found) return;
  if (!found.highlight) {
    if (found.reason) return toast(tab, found.reason, "warn");
    const { own } = await ext.storage.local.get("own");
    if (!wanted()) return;
    return inPage(tab, { type: "own", url: found.url, title: found.title, kept: own && Date.now() - own.at < KEPT_FOR ? own : undefined });
  }
  const started = await api("/api/capture", found, SOON);
  await awaiting(tab.id, started.jobId);
  // Switched off meanwhile. The card shows only if the tab is already on again.
  if (!wanted()) return showWritten(tab.id);
  if (started.error) return toast(tab, started.error, "warn");
  if (started.status === "duplicate") return toast(tab, started.writing ? "Still writing that one." : "You already saved that one.");
  // The page shows the card and asks how it went, because this script may be put to sleep.
  await inPage(tab, { type: "preview", jobId: started.jobId, shortened: found.shortened });
}

// The shortcut and the right-click item are both called "save".
async function handleCommand(name, tab) {
  if (name !== "save") return;
  tab ??= (await ext.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (tab?.id) await save(tab);
}

ext.commands.onCommand.addListener(handleCommand);

// Saving also sits in the right-click menu, for when another add-on has taken the shortcut.
// One item, so the browser shows it directly and not inside a submenu.
ext.contextMenus.onClicked.addListener((info, tab) => handleCommand(info.menuItemId, tab));

// A tab is on or off. Each tab that is on has a key of its own, so tabs never write over each other.
const onKey = (tabId) => `on:${tabId}`;
const isOn = async (tabId) => Boolean((await ext.storage.session.get(onKey(tabId)))[onKey(tabId)]);
const anyOn = async () => Object.keys(await ext.storage.session.get(null)).some((key) => key.startsWith("on:"));

// Changes to one tab happen one after another.
const queues = new Map();
function inTurn(tabId, job) {
  const run = (queues.get(tabId) ?? Promise.resolve()).then(job);
  queues.set(tabId, run.catch(() => {}));
  return run;
}

const PAGE_SCRIPTS = ["content.js", "offer.js"];

// The card each tab is waiting to see, kept so that switching off and on does not lose it.
const jobKey = (tabId) => `job:${tabId}`;
const awaiting = async (tabId, jobId) => { if (jobId) await ext.storage.session.set({ [jobKey(tabId)]: jobId }); };
async function seen(tabId, jobId) {
  const key = jobKey(tabId);
  if ((await ext.storage.session.get(key))[key] === jobId) await ext.storage.session.remove(key);
}
const tell = (tabId, message) => ext.tabs.sendMessage(tabId, message).catch(() => false);
async function showWritten(tabId) {
  const jobId = (await ext.storage.session.get(jobKey(tabId)))[jobKey(tabId)];
  if (!jobId || !(await isOn(tabId))) return false;
  await tell(tabId, { type: "preview", jobId });
  return true;
}

// Words typed on a new card are kept on this computer until the service says it has them.
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;
const draftKey = (id) => `draft:${id}`;
const sides = ({ question, answer }) => ({ question, answer });
const same = (a, b) => a.question.trim() === b.question.trim() && a.answer.trim() === b.answer.trim();
// Reads and writes of one card's kept words happen one after another.
const stored = (id, job) => inTurn(`kept:${id}`, job);
const fresh = (draft) => Date.now() - draft.at < KEPT_FOR;
const readDraft = async (id) => {
  const draft = (await ext.storage.local.get(draftKey(id)))[draftKey(id)];
  return draft && fresh(draft) ? draft : undefined;
};
const writeDraft = (draft) => ext.storage.local.set({ [draftKey(draft.id)]: draft });
const drop = (id) => stored(id, () => ext.storage.local.remove(draftKey(id)));
const amend = (id, change) =>
  stored(id, async () => {
    const draft = await readDraft(id);
    if (draft) await writeDraft({ ...draft, ...change });
  });

// The words the service last confirmed for each card, and the tab they came from.
const confirmed = new Map();

// `base` is what the typed words started from, which the service compares with its card.
// Gives back the kept words, without writing, when another tab typed them more recently.
const keepWords = ({ id, question, answer, base, limits, fits, closed, chosen, typedAt = 0 }, tab) =>
  stored(id, async () => {
    const old = await readDraft(id);
    if (old && old.tab !== tab && old.typedAt > typedAt && !same(old, { question, answer })) return sides(old);
    const last = confirmed.get(id);
    // What this tab sent before knows better than the page where its latest words started.
    const from = chosen ? base : old?.tab === tab ? old.base : last?.tab === tab ? last.words : base;
    await writeDraft({ id, question, answer, limits, fits, tab, base: from, typedAt, dismissed: closed, at: Date.now() });
  });

const confirm = (id, sent) =>
  stored(id, async () => {
    confirmed.set(id, { words: sides(sent), tab: sent.tab });
    const now = await readDraft(id);
    if (!now) return;
    if (same(now, sent)) await ext.storage.local.remove(draftKey(id));
    else if (now.tab === sent.tab) await writeDraft({ ...now, base: sides(sent) });
  });

const GONE = "That card is gone.";
const serverCard = async (id) => {
  const result = await api("/api/cards", undefined, SOON);
  return result.error ? result : { card: result.cards.find((card) => card.id === id), limits: result.limits };
};
const forgetCard = async (id) => {
  confirmed.delete(id);
  await drop(id);
};

// The service did not take the words. They stay kept unless the card is gone, and when the card
// has changed since they were typed, the reader picks.
async function refused(id, result) {
  if (result.code === 404) await forgetCard(id);
  if (result.code !== 409) return result;
  const { card, error, retry } = await serverCard(id);
  if (error) return { error, retry };
  // A checked card has no check of its own to come back to, so its words are shown again by themselves.
  if (card && !card.pending) await amend(id, { dismissed: false });
  if (card) return { conflict: sides(card), checked: !card.pending };
  await forgetCard(id);
  return { error: GONE, retry: false };
}

async function sendWords(id) {
  const draft = await stored(id, () => readDraft(id));
  // An earlier turn sent these words, or found there is no card for them.
  if (!draft) return confirmed.has(id) ? { saved: confirmed.get(id).words } : { error: GONE, retry: false };
  if (!draft.fits) return {};
  const result = await api("/api/hold", { id, ...sides(draft), base: draft.base }, SOON);
  if (result.error) return refused(id, result);
  await confirm(id, draft);
  return { saved: sides(draft) };
}
// One request at a time for each card, always with the latest words, so older ones never arrive after newer ones.
const waiting = new Map();
function push(id) {
  if (!waiting.has(id)) {
    waiting.set(id, inTurn(`send:${id}`, () => {
      waiting.delete(id);
      return sendWords(id);
    }));
  }
  return waiting.get(id);
}

async function accept(message, tab) {
  const { id, question, answer } = message;
  const typed = question !== undefined;
  const newer = typed ? await keepWords(message, tab) : undefined;
  if (newer) return { conflict: newer };
  return inTurn(`send:${id}`, async () => {
    const draft = typed ? await stored(id, () => readDraft(id)) : undefined;
    const base = typed ? (draft?.base ?? message.base) : undefined;
    const result = await api("/api/accept", { id, question, answer, base }, SOON);
    if (result.error) return refused(id, result);
    await drop(id);
    return result;
  });
}

// Where kept words stand against the card as the service has it now.
function standing(draft, card) {
  if (!card) return "gone";
  if (same(card, draft)) return "saved";
  // Words for a card checked elsewhere are the reader's to use or leave.
  return card.pending && same(card, draft.base) ? "ahead" : "changed";
}

// A card that was just written, along with any words typed on it that never reached the service.
async function withKept(job) {
  const { id } = job.card;
  // A page about to show the card afresh knows where its words start.
  confirmed.delete(id);
  const draft = await stored(id, () => readDraft(id));
  if (!draft) return job;
  if (same(job.card, draft)) {
    await drop(id);
    return job;
  }
  await amend(id, { dismissed: false });
  return { ...job, typed: sides(draft), typedAt: draft.typedAt, conflict: !same(job.card, draft.base) };
}

// Words that never reached the service come back, one card at a time, in a tab that is on.
async function revive(tabId) {
  const wanted = stillWanted(tabId);
  const drafts = Object.entries(await ext.storage.local.get(null))
    .filter(([key]) => key.startsWith("draft:"))
    .map(([, draft]) => draft)
    .sort((a, b) => b.at - a.at);
  for (const draft of drafts) {
    const { id } = draft;
    if (!fresh(draft)) {
      await drop(id);
      continue;
    }
    // Put away by the reader, or still open on a card in the tab where it was typed.
    if (draft.dismissed || (await tell(draft.tab, { type: "holding", id }))) continue;
    // Words on their way, sent as the last page was left, are waited for.
    await inTurn(`send:${id}`, () => {});
    if (!(await stored(id, () => readDraft(id)))) continue;
    const found = await serverCard(id);
    // With the service away the card still comes back, and the service compares it when it returns.
    const state = found.error ? "ahead" : standing(draft, found.card);
    if (state !== "ahead" && state !== "changed") {
      await drop(id);
      continue;
    }
    if (!wanted() || !(await isOn(tabId))) return;
    confirmed.delete(id);
    const card = { id, ...sides(found.card ?? draft.base) };
    const checked = Boolean(found.card) && !found.card.pending;
    const made = { card, limits: found.limits ?? draft.limits, typed: sides(draft), typedAt: draft.typedAt, conflict: state === "changed", checked };
    await tell(tabId, { type: "resume", made });
    return;
  }
}

async function mark(tabId, on) {
  await ext.action.setBadgeBackgroundColor({ tabId, color: "#1d57c9" });
  await ext.action.setBadgeText({ tabId, text: on ? "on" : "" });
  const title = on ? "Learn is on for this tab. Click to turn it off." : ext.runtime.getManifest().action.default_title;
  await ext.action.setTitle({ tabId, title });
}

const readable = (tabId) =>
  ext.scripting.executeScript({ target: { tabId }, func: () => true, injectImmediately: true }).then(() => true, () => false);

// Makes the page of an on tab match its state. Safe to repeat.
async function dress(tabId) {
  await mark(tabId, true);
  try {
    // Not waiting for the page to finish loading, so a slow page can be used.
    await ext.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS, injectImmediately: true });
  } catch {
    // A page Learn cannot read. The tab stays on for the next one.
  }
}
const refresh = (tabId) =>
  inTurn(tabId, async () => {
    if (!(await isOn(tabId))) return;
    await dress(tabId);
    // Not part of the tab's turn, because it may wait for the service.
    revive(tabId).catch(() => {});
  }).catch(() => {});

// Shuts down every Learn script in a page.
const stopScripts = (tabId) =>
  ext.scripting
    .executeScript({
      target: { tabId },
      injectImmediately: true,
      func: () => {
        // Copies from before a reload run apart from this code and cannot be called, only signalled.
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

// While you are working on Learn: changed files are picked up when you switch it on.
// A reload empties session storage, so the loaded version is noted once for each load.
async function latestVersion() {
  const browserName = ext.runtime.getURL("").startsWith("moz-extension:") ? "moz" : "chrome";
  return (await api(`/api/extension-version?browser=${browserName}`, undefined, 1_500)).version;
}
const noted = (async () => {
  if ((await ext.storage.session.get("loaded")).loaded !== undefined) return;
  await ext.storage.session.set({ loaded: (await latestVersion()) ?? "" });
})();

// A reload ends everything Learn is doing, so it only happens while no tab is on.
async function reloadedFor(tabId, latest) {
  await noted;
  if (!latest) return false;
  const { loaded } = await ext.storage.session.get("loaded");
  if (!loaded) await ext.storage.session.set({ loaded: latest });
  if (!loaded || loaded === latest || (await anyOn())) return false;
  await ext.storage.local.set({ resume: { tabId, at: Date.now() } });
  ext.runtime.reload();
  return true;
}

async function turnOn(tab, { checkFiles, said }) {
  if (!(await readable(tab.id))) return flag(tab.id, "Learn can't read this page.");
  // This also tells whether the service is running.
  const latest = await latestVersion();
  if (checkFiles && (await reloadedFor(tab.id, latest))) return;
  await ext.storage.session.set({ [onKey(tab.id)]: true });
  await dress(tab.id);
  await toast(tab, latest ? said : `${said} ${OFFLINE}`, latest ? undefined : "warn");
  showWritten(tab.id).then((shown) => shown || revive(tab.id)).catch(() => {});
}

async function turnOff(tab) {
  timesOff.set(tab.id, (timesOff.get(tab.id) ?? 0) + 1);
  await ext.storage.session.remove(onKey(tab.id));
  await mark(tab.id, false);
  await stopScripts(tab.id);
}

// The one place a tab is switched. `on` may be a function of how the tab is now.
async function setOn(tab, on, { checkFiles = true, said = "Learn is on for this tab." } = {}) {
  await inTurn(tab.id, async () => {
    const was = await isOn(tab.id);
    if (!(typeof on === "function" ? on(was) : on)) return turnOff(tab);
    return was ? dress(tab.id) : turnOn(tab, { checkFiles, said });
  });
}

const toggle = (tab) => setOn(tab, (was) => !was);
ext.action.onClicked.addListener(toggle);

ext.tabs.onUpdated.addListener((tabId, change) => { if (change.status) refresh(tabId); });
ext.tabs.onRemoved.addListener((tabId) => inTurn(tabId, () => ext.storage.session.remove([onKey(tabId), jobKey(tabId)])));

ext.runtime.onInstalled.addListener(async () => {
  // Earlier versions registered page scripts of their own, and kept a list of sites.
  await ext.scripting.unregisterContentScripts().catch(() => {});
  await ext.storage.local.remove("sites");
  await ext.contextMenus.removeAll();
  ext.contextMenus.create({ id: "save", title: "Save to Learn", contexts: ["selection"] });
  // Page scripts left over from before an update are shut down. Nothing is added to any page.
  for (const tab of await ext.tabs.query({ url: ["http://*/*", "https://*/*"] })) {
    // Touching a discarded tab would load it again.
    if (!tab.discarded) inTurn(tab.id, async () => { if (!(await isOn(tab.id))) await stopScripts(tab.id); });
  }
});

// The tab that was being switched on when the extension reloaded itself. It is not
// checked again, so a reload can never lead straight to another one.
(async () => {
  const { resume } = await ext.storage.local.get("resume");
  if (!resume) return;
  await ext.storage.local.remove("resume");
  // An old note is left over from a reload that never finished.
  if (Date.now() - resume.at > 30_000) return;
  const tab = await ext.tabs.get(resume.tabId).catch(() => null);
  if (tab) await setOn(tab, true, { checkFiles: false });
})();

const ROUTES = {
  "own-keep": ({ question, answer }) =>
    (question || answer ? ext.storage.local.set({ own: { question, answer, at: Date.now() } }) : ext.storage.local.remove("own")).then(() => ({})),
  "own-add": async ({ url, title, question, answer }) => {
    const result = await api("/api/new", { url, title, question, answer }, SOON);
    if (!result.error) await ext.storage.local.remove("own");
    return result;
  },
  // The button beside a highlight does the same as the shortcut.
  save: (_, sender) => handleCommand("save", sender.tab).then(() => ({})),
  hold: async (message, sender) => {
    const newer = await keepWords(message, sender.tab?.id);
    return newer ? { conflict: newer } : push(message.id);
  },
  accept: (message, sender) => accept(message, sender.tab?.id),
  dismiss: ({ id }) => amend(id, { dismissed: true }).then(() => ({})),
  forget: ({ id }) => forgetCard(id).then(() => ({})),
  job: async ({ jobId }, sender) => {
    const wanted = stillWanted(sender.tab?.id);
    const job = await api(`/api/job?id=${encodeURIComponent(jobId)}`);
    // An answer to a page that has since been switched off is shown nowhere.
    if (job.status !== "writing" && wanted()) await seen(sender.tab?.id, jobId);
    return job.card ? withKept(job) : job;
  },
  "put-away": ({ jobId }, sender) => seen(sender.tab?.id, jobId).then(() => ({})),
  idle: async (_, sender) => ({ on: await isOn(sender.tab?.id) }),
  // A page brought back by Back or Forward asks whether its tab is still on.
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
