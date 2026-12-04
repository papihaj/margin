const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, net, powerMonitor, screen, session, shell, systemPreferences } = require("electron");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { shapeOf } = require("./library");
const { makeRoutes, startServer, checkRegularly } = require("./server");
const Placement = require("./placement");
const Update = require("./update");
const { updateKey } = require("./package.json");

const environment = process.env;
const resources = __dirname;
const wantedPort = Number(environment.MARGIN_PORT ?? 4777);
const dataFolder = environment.MARGIN_DATA ?? path.join(app.getPath("appData"), "Margin");
const extensionFolder = environment.MARGIN_EXTENSION_DIR ?? path.join(os.homedir(), "Margin Extension");
const testFolder = environment.MARGIN_TEST_DIR;
const icon = path.join(resources, "extension/icons/128.png");
const feed = (testFolder && environment.MARGIN_UPDATE_FEED) || Update.FEED;
const looksForUpdates = Boolean(updateKey) && (!testFolder || environment.MARGIN_TEST_UPDATES === "1");
const DAY = 86_400_000;

fs.mkdirSync(path.join(dataFolder, "Browser"), { recursive: true });
app.setPath("userData", path.join(dataFolder, "Browser"));
app.setAppUserModelId("local.margin.app");

const settingsFile = path.join(dataFolder, "settings.json");
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
} catch {}
const setting = (name, fallback) => settings[name] ?? fallback;
function keep(name, value) {
  settings[name] = value;
  try {
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  } catch {}
}

const hidden = () => setting("hidden", false) === true;
const onTop = () => setting("onTop", true) === true;
const compact = () => setting("compact", false) === true;
const dark = () => setting("dark", false) === true;
const tossing = () => setting("toss", !systemPreferences.getAnimationSettings().prefersReducedMotion) === true;
const noteSize = () => (Object.hasOwn(Placement.SIZES, settings.size) ? settings.size : "medium");

let routes;
let library;
let address;
let tray;
let windows = [];
let host = null;
let hostReady = false;
let waiting = [];
let leaving = [];
let dragged = null;
let dragTimer = null;
let allNotes = null;
let applying = false;
let restarting = false;
let restarts = [];
let quitting = false;
let flushing = false;
let updating = false;
const typing = new Map();
const crumpled = new Map();

const areaAt = (point) => screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).workArea;
const middle = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const same = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const pagePreferences = { preload: path.join(__dirname, "preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false };

function openOutside(link) {
  if (/^https?:\/\//i.test(link)) shell.openExternal(link);
}

class NoteWindow {
  constructor(key, frame, shape) {
    Object.assign(this, { key, frame, shape, notes: [], win: null, ready: false, visible: false, closed: false, sent: "", solid: true, compact: compact(), tossing: tossing(), dark: dark() });
  }

  get ids() {
    return this.notes.map((note) => note.id);
  }

  get topID() {
    return [...this.notes].sort((a, b) => b.z - a.z || b.createdAt - a.createdAt)[0]?.id ?? "";
  }

  get live() {
    return this.win && !this.win.isDestroyed();
  }

  attach(win) {
    if (this.closed) return win.destroy();
    this.win = win;
    win.setBounds(this.frame);
    win.on("close", (event) => { if (!quitting) event.preventDefault(); });
    win.webContents.on("render-process-gone", restartNotes);
    win.webContents.on("did-fail-load", (_, code, __, ___, isMainFrame) => { if (isMainFrame && code !== -3) setTimeout(restartNotes, 1000); });
    win.webContents.on("before-input-event", (event, input) => { if (undoesGrouping(this, input)) event.preventDefault(); });
    win.webContents.on("did-finish-load", () => {
      if (finishClosing(this)) return;
      this.ready = true;
      this.sent = "";
      this.zoom();
      this.stretch();
      this.push();
      this.render();
    });
  }

  run(code) {
    if (this.live) this.win.webContents.executeJavaScript(code).catch(() => {});
  }

  setFrame(frame) {
    this.frame = frame;
    if (this.live) this.win.setBounds(frame);
  }

  setShape(shape) {
    const changed = JSON.stringify(shape) !== JSON.stringify(this.shape);
    this.shape = shape;
    if (!this.ready) return;
    this.zoom();
    if (changed) this.stretch();
  }

  zoom() {
    this.run(`void (document.documentElement.style.zoom = ${Placement.zoom(this.shape)})`);
  }

  stretch() {
    this.run(`void window.reshape(${this.shape.wide}, ${this.shape.tall})`);
  }

  show(notes) {
    this.notes = notes;
    this.push();
  }

  push() {
    if (!this.ready) return;
    const call = `void window.show(${JSON.stringify(this.notes)}, ${this.compact}, ${this.tossing}, ${this.dark})`;
    if (call === this.sent) return;
    this.sent = call;
    this.run(call);
  }

  reveal(visible) {
    this.visible = visible;
    this.render();
  }

  render() {
    if (!this.live || !this.ready) return;
    if (!this.visible) return this.win.hide();
    if (this.win.isVisible()) return;
    this.win.showInactive();
    this.win.setBounds(this.frame);
  }

  close() {
    this.closed = true;
    if (this.live) {
      typing.delete(this.win.webContents.id);
      this.win.destroy();
    }
  }
}

function noteOptions(frame) {
  return {
    ...frame,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    thickFrame: false,
    roundedCorners: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: onTop(),
    title: "Margin note",
    ...(process.platform === "win32" && { type: "toolbar" }),
    webPreferences: pagePreferences,
  };
}

function startHost() {
  hostReady = false;
  const window = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: pagePreferences });
  host = window;
  window.on("close", (event) => { if (!quitting) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(({ url }) => (url === `${address}/note` && waiting.length
    ? { action: "allow", overrideBrowserWindowOptions: noteOptions(waiting[0].frame) }
    : { action: "deny" }));
  window.webContents.on("did-create-window", (child) => waiting.shift()?.attach(child));
  window.webContents.on("render-process-gone", restartNotes);
  window.webContents.on("did-finish-load", () => {
    if (hostReady) return;
    hostReady = true;
    apply();
  });
  const load = () => {
    if (host !== window || window.isDestroyed()) return;
    window.loadURL(`${address}/note`).catch(() => setTimeout(load, 1000));
  };
  load();
}

function restartNotes() {
  if (restarting || quitting) return;
  restarting = true;
  restarts = [...restarts.filter((at) => Date.now() - at < 60_000), Date.now()];
  const delay = restarts.length > 6 ? 30_000 : restarts.length > 3 ? 5_000 : 100;
  setImmediate(() => {
    clearInterval(dragTimer);
    dragged = null;
    [...windows, ...leaving].forEach((window) => window.close());
    windows = [];
    leaving = [];
    waiting = [];
    host?.destroy();
    host = null;
    hostReady = false;
    setTimeout(() => {
      restarting = false;
      startHost();
    }, delay);
  });
}

function makeWindow(key, frame, shape) {
  const window = new NoteWindow(key, frame, shape);
  waiting.push(window);
  host.webContents.executeJavaScript("void window.open('/note')", true).catch(() => {});
  return window;
}

function close(window) {
  if (!window.live || window.ready) return window.close();
  window.win.hide();
  leaving.push(window);
}

function finishClosing(window) {
  const at = leaving.indexOf(window);
  if (at < 0) return false;
  leaving.splice(at, 1);
  window.close();
  return true;
}

function applySoon() {
  if (applying) return;
  applying = true;
  setImmediate(() => {
    applying = false;
    apply();
  });
}

function apply() {
  if (!hostReady || dragged || restarting || quitting) return;
  const piles = new Map();
  for (const note of library.notes) {
    const key = note.group?.id ?? note.id;
    if (!piles.has(key)) piles.set(key, []);
    piles.get(key).push(note);
  }
  const saved = (key) => {
    const first = piles.get(key)?.[0];
    if (!first || first.x === undefined || first.y === undefined) return null;
    const shape = shapeOf(first);
    const frame = Placement.frame(first.x, first.y, shape);
    return Placement.fit(frame, shape, areaAt(middle(frame)));
  };

  const spare = [...windows];
  const matched = new Map();
  const take = (key, at) => matched.set(key, spare.splice(at, 1)[0]);
  for (const key of piles.keys()) {
    const at = spare.findIndex((window) => window.key === key);
    if (at >= 0) take(key, at);
  }
  for (const key of piles.keys()) {
    if (matched.has(key)) continue;
    const ids = new Set(piles.get(key).map((note) => note.id));
    const nearby = spare.filter((window) => window.ids.some((id) => ids.has(id)));
    const best = nearby.find((window) => same(window.frame, saved(key))) ?? nearby[0];
    if (best) take(key, spare.indexOf(best));
  }
  spare.forEach(close);

  const next = [];
  const unplaced = [];
  for (const [key, pile] of piles) {
    const shape = shapeOf(pile[0]);
    let frame = saved(key);
    const fresh = !frame;
    if (fresh) {
      const cursor = screen.getCursorScreenPoint();
      frame = Placement.near(cursor, unplaced.length, shape, areaAt(cursor));
      unplaced.push({ ids: pile.map((note) => note.id), x: frame.x, y: frame.y });
    }
    const window = matched.get(key) ?? makeWindow(key, frame, shape);
    window.key = key;
    window.setShape(shape);
    if (!same(window.frame, frame)) window.setFrame(frame);
    window.show(pile);
    if (fresh || (!hidden() && !window.visible)) {
      window.reveal(true);
      if (window.live && window.ready) window.win.moveTop();
    }
    next.push(window);
  }
  windows = next;
  for (const place of unplaced) {
    try {
      library.place(place);
    } catch {}
  }
}

function pickUp(window, id, whole) {
  const top = window.notes.find((note) => note.id === id);
  if (!whole && window.notes.length > 1 && top) {
    const rest = makeWindow(window.key, window.frame, window.shape);
    rest.show(window.notes.filter((note) => note.id !== id));
    windows.push(rest);
    if (!hidden()) rest.reveal(true);
    window.key = id;
    window.show([{ ...top, group: undefined }]);
  }
  dragged = window;
  if (window.live) window.win.moveTop();
}

function startDrag(window, id, whole) {
  if (dragged) return;
  pickUp(window, id, whole);
  const at = screen.getCursorScreenPoint();
  const offset = { x: at.x - window.frame.x, y: at.y - window.frame.y };
  window.letGo = () => drop(window, areaAt(screen.getCursorScreenPoint()));
  dragTimer = setInterval(() => {
    const now = screen.getCursorScreenPoint();
    window.setFrame({ ...window.frame, x: now.x - offset.x, y: now.y - offset.y });
  }, 16);
}

function startResize(window, grip) {
  if (dragged) return;
  dragged = window;
  const from = screen.getCursorScreenPoint();
  const was = window.shape;
  const start = window.frame;
  const area = areaAt(middle(start));
  const pull = () => {
    const at = screen.getCursorScreenPoint();
    const next = Placement.resized(was, start, grip, { x: at.x - from.x, y: at.y - from.y }, area);
    window.setShape(next.shape);
    window.setFrame({ ...next.frame, x: Math.round(next.frame.x), y: Math.round(next.frame.y) });
  };
  window.letGo = () => {
    pull();
    dragged = null;
    try {
      library.resize(window.ids, window.shape, window.frame.x, window.frame.y);
    } catch {
      applySoon();
    }
  };
  dragTimer = setInterval(pull, 16);
}

function release(window) {
  if (dragged !== window) return;
  clearInterval(dragTimer);
  window.letGo();
}

function drop(window, area) {
  window.setFrame(Placement.fit(window.frame, window.shape, area));
  const paper = Placement.paper(window.frame, window.shape);
  const gap = (other) => {
    const under = middle(Placement.paper(other.frame, other.shape));
    return Math.max(Math.abs(under.x - middle(paper).x), Math.abs(under.y - middle(paper).y));
  };
  const target = windows.filter((other) => other !== window && other.visible).sort((a, b) => gap(a) - gap(b))[0];
  const onto = target && gap(target) <= Placement.stacking() ? target : null;
  const at = onto?.frame ?? window.frame;
  dragged = null;
  const carried = window.topID;
  try {
    library.place({ ids: window.ids, x: at.x, y: at.y, onto: onto?.topID });
  } catch {
    return applySoon();
  }
  if (!onto) return;
  apply();
  const merged = windows.find((one) => one.ids.includes(carried));
  if (merged?.live) merged.win.focus();
}

function undoesGrouping(window, input) {
  if (input.type !== "keyDown" || !input.control || input.shift || input.alt || input.meta || input.key.toLowerCase() !== "z") return false;
  if (typing.get(window.win.webContents.id) === window.topID) return false;
  return library.ungroup();
}

function letClicksThrough() {
  if (dragged) return;
  const at = screen.getCursorScreenPoint();
  const within = (box) => at.x >= box.x && at.x < box.x + box.width && at.y >= box.y && at.y < box.y + box.height;
  for (const window of windows) {
    if (!window.live || !window.visible) continue;
    const solid = !within(window.frame) || within(Placement.grown(Placement.paper(window.frame, window.shape), 10 * Placement.zoom(window.shape)));
    if (solid === window.solid) continue;
    window.solid = solid;
    window.win.setIgnoreMouseEvents(!solid);
  }
}

function inUse() {
  if (dragged) return new Set(windows.flatMap((window) => window.ids));
  const focused = BrowserWindow.getFocusedWindow();
  const id = focused && typing.get(focused.webContents.id);
  return new Set(id ? [id] : []);
}

function fly(from, diameter, kind) {
  const bin = screen.getPrimaryDisplay().workArea;
  const to = { x: bin.x + 40, y: bin.y + 40 };
  const left = Math.round(Math.min(from.x, to.x) - 140);
  const top = Math.round(Math.min(from.y, to.y) - 300);
  const window = new BrowserWindow({
    x: left,
    y: top,
    width: Math.round(Math.abs(from.x - to.x) + 280),
    height: Math.round(Math.abs(from.y - to.y) + 440),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    thickFrame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
  });
  window.setIgnoreMouseEvents(true);
  window.loadFile(path.join(resources, "flight.html"), { query: { fromX: String(from.x - left), fromY: String(from.y - top), toX: String(to.x - left), toY: String(to.y - top), diameter: String(diameter), kind } })
    .then(() => {
      window.showInactive();
      setTimeout(() => window.destroy(), 1150);
    })
    .catch(() => window.destroy());
}

function toss(ids) {
  for (const id of ids) {
    const kind = crumpled.get(id);
    if (!crumpled.delete(id)) continue;
    const window = windows.find((one) => one.visible && one.ids.includes(id));
    if (window) fly(middle(window.frame), Math.round(62 * Placement.zoom(window.shape)), kind);
  }
}

function gather() {
  setHidden(false);
  const area = areaAt(screen.getCursorScreenPoint());
  const taken = [];
  for (const window of [...windows].sort((a, b) => b.frame.width * b.frame.height - a.frame.width * a.frame.height)) {
    const spot = Placement.free(taken, area, window.shape);
    taken.push(Placement.paper(spot, window.shape));
    try {
      library.place({ ids: window.ids, x: Math.round(spot.x), y: Math.round(spot.y) });
    } catch {}
  }
}

function setHidden(hide) {
  keep("hidden", hide);
  windows.forEach((window) => window.reveal(!hide));
  fillMenu();
  report();
}

async function flush() {
  const pages = [...windows.filter((window) => window.ready && window.live).map((window) => window.win), hostReady ? host : null, allNotes]
    .filter((window) => window && !window.isDestroyed());
  const saving = Promise.all(pages.map((window) => window.webContents.executeJavaScript("(async () => { await window.flush?.(); })()").catch(() => {})));
  return Promise.race([saving.then(() => true), new Promise((done) => setTimeout(done, 2000, false))]);
}

async function redraw() {
  const answered = await flush();
  const rebuild = () => {
    if (dragged) return setTimeout(rebuild, 200);
    Placement.setSize(noteSize());
    if (!answered) return restartNotes();
    windows.forEach(close);
    windows = [];
    apply();
  };
  rebuild();
}

const tell = (message, detail) => dialog.showMessageBox({ type: "info", title: "Margin", message, detail });

async function install(installer) {
  await flush();
  await new Promise((started, failed) => {
    const child = spawn(installer, ["--updated"], { detached: true, stdio: "ignore" });
    child.once("error", failed);
    child.once("spawn", () => {
      child.unref();
      started();
    });
  });
  quitting = true;
  app.quit();
}

async function checkForUpdate(asked) {
  if (!looksForUpdates || updating) return;
  updating = true;
  let chosen = false;
  try {
    const release = await Update.findUpdate({ fetch: net.fetch, feed, key: updateKey, current: app.getVersion() });
    keep("checkedForUpdates", Date.now());
    if (!release) {
      if (asked) await tell("Margin is up to date.", `You have version ${app.getVersion()}.`);
      return;
    }
    const { response } = await dialog.showMessageBox({ type: "info", title: "Margin", message: `Margin ${release.version} is available.`, detail: "Margin will download it, install it and open again. This can take a few minutes. Your notes stay where they are.", buttons: ["Install update", "Later"], defaultId: 0, cancelId: 1, noLink: true });
    if (response !== 0) return;
    chosen = true;
    await install(await Update.fetchInstaller({ fetch: net.fetch, feed, release }));
  } catch (error) {
    console.error(error.message);
    if (asked || chosen) await tell("Margin couldn't update.", "Nothing was changed. Check your internet connection and try again later.");
  } finally {
    updating = false;
  }
}

function checkDaily() {
  if (Date.now() - setting("checkedForUpdates", 0) >= DAY) checkForUpdate(false);
}

const tellsAboutFading = () => library.fading && !setting("toldAboutFading", false);
const opensAtLogin = () => !testFolder && app.getLoginItemSettings().openAtLogin;

function folderReady() {
  try {
    return JSON.parse(fs.readFileSync(path.join(extensionFolder, "manifest.json"), "utf8")).name === "Margin";
  } catch {
    return false;
  }
}

function report() {
  if (!allNotes || allNotes.isDestroyed()) return;
  const state = { hidden: hidden(), onTop: onTop(), size: noteSize(), compact: compact(), dark: dark(), toss: tossing(), fading: library.fading, notice: tellsAboutFading(), login: opensAtLogin(), connected: routes.browserSeen !== null, folderReady: folderReady(), updates: looksForUpdates };
  allNotes.webContents.executeJavaScript(`void (window.setState && window.setState(${JSON.stringify(state)}))`).catch(() => {});
}

function change(name, value) {
  switch (name) {
    case "shown":
      return setHidden(value === false);
    case "onTop":
      keep("onTop", value !== false);
      redraw();
      break;
    case "dark":
    case "compact":
    case "toss":
      keep(name, value === true);
      for (const window of windows) {
        window[name === "toss" ? "tossing" : name] = value === true;
        window.push();
      }
      break;
    case "fading":
      try {
        library.setFading(value !== false);
        keep("fading", library.fading);
      } catch {
        shell.beep();
      }
      break;
    case "size":
      if (!Object.hasOwn(Placement.SIZES, value)) return;
      keep("size", value);
      redraw();
      break;
    case "login":
      if (!testFolder) app.setLoginItemSettings({ openAtLogin: value === true });
      break;
  }
  report();
}

function openAll(section) {
  const created = !allNotes || allNotes.isDestroyed();
  if (created) {
    allNotes = new BrowserWindow({ width: 980, height: 700, minWidth: 480, minHeight: 360, show: false, title: "Margin", icon, backgroundColor: "#ffffff", autoHideMenuBar: true, webPreferences: pagePreferences });
    const window = allNotes;
    window.on("closed", () => { if (allNotes === window) allNotes = null; });
    window.webContents.on("did-finish-load", report);
    window.webContents.on("render-process-gone", () => window.destroy());
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || !input.control || input.key.toLowerCase() !== "w") return;
      event.preventDefault();
      window.close();
    });
  }
  if (created || !allNotes.isVisible() || section) {
    allNotes.loadURL(`${address}/notes${section ? `?tab=${section}` : ""}`, { extraHeaders: "pragma: no-cache\n" }).catch(() => {});
  }
  if (allNotes.isMinimized()) allNotes.restore();
  allNotes.show();
  allNotes.focus();
}

function fillMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Margin", accelerator: "Control+Alt+N", registerAccelerator: false, click: () => openAll() },
    { label: hidden() ? "Show notes" : "Hide notes", accelerator: "Control+Alt+L", registerAccelerator: false, click: () => setHidden(!hidden()) },
    { label: "Gather notes on this screen", click: gather },
    { type: "separator" },
    { label: "Quit Margin", click: () => app.quit() },
  ]));
}

function installExtension() {
  const bundled = path.join(resources, "extension");
  try {
    const there = fs.lstatSync(extensionFolder, { throwIfNoEntry: false });
    if (there?.isSymbolicLink()) return;
    if (there) {
      const inside = fs.readdirSync(extensionFolder);
      if (!folderReady() && inside.some((name) => name !== "desktop.ini")) return;
    }
    fs.cpSync(bundled, extensionFolder, { recursive: true });
  } catch {}
}

function receive(event, body) {
  if (!body || typeof body !== "object" || !event.senderFrame?.url.startsWith(`${address}/`)) return;
  const window = windows.find((one) => one.live && one.win.webContents === event.sender);
  if (body.cmd === "typing") return typing.set(event.sender.id, String(body.id ?? ""));
  if (body.cmd === "drag") return window && startDrag(window, String(body.id ?? ""), body.whole === true);
  if (body.cmd === "resize") return window && startResize(window, String(body.grip ?? "br"));
  if (body.cmd === "release") return window && release(window);
  if (body.cmd === "crumpled") return window && crumpled.set(String(body.id ?? ""), String(body.kind ?? "ball"));
  if (!allNotes || event.sender !== allNotes.webContents) return;
  if (body.cmd === "state") report();
  if (body.cmd === "set") change(String(body.name ?? ""), body.value);
  if (body.cmd === "gather") gather();
  if (body.cmd === "told") {
    keep("toldAboutFading", true);
    report();
  }
  if (body.cmd === "demo") openOutside(`${address}/demo`);
  if (body.cmd === "extension") shell.showItemInFolder(extensionFolder);
  if (body.cmd === "update") checkForUpdate(true);
  if (body.cmd === "quit") app.quit();
}

function fail(title, detail) {
  dialog.showErrorBox(title, detail);
  app.exit(1);
}

async function begin() {
  if (process.platform === "win32") Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_, __, answer) => answer(false));
  try {
    routes = makeRoutes({ environment, resources, dataFolder, extensionFolder, fading: setting("fading", true) === true, trash: (file) => shell.trashItem(path.resolve(file)) });
  } catch (error) {
    return fail("Margin can't open your notes.", error.message);
  }
  library = routes.library;
  Placement.setSize(noteSize());
  routes.noteLook = () => ({ size: Placement.SIZES[noteSize()], compact: compact(), dark: dark() });
  try {
    const server = await startServer(routes, wantedPort);
    address = `http://127.0.0.1:${server.address().port}`;
  } catch {
    return fail("Margin can't start.", `If Margin is already open, use the note icon near the clock. If not, another app is using port ${wantedPort}, which Margin needs.`);
  }
  library.tidy();
  installExtension();
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32, quality: "best" }));
  tray.setToolTip("Margin");
  tray.on("click", () => openAll());
  fillMenu();
  if (!testFolder) {
    globalShortcut.register("Control+Alt+L", () => setHidden(!hidden()));
    globalShortcut.register("Control+Alt+N", () => openAll());
  }
  library.onChange = applySoon;
  library.onTrash = toss;
  library.held = inUse;
  let lastSeen = 0;
  routes.onBrowser = () => {
    if (Date.now() - lastSeen < 2000) return;
    lastSeen = Date.now();
    setImmediate(report);
  };
  ipcMain.on("learn", receive);
  const check = () => library.purge().catch(() => {}).then(applySoon);
  for (const name of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(name, applySoon);
  powerMonitor.on("resume", check);
  await library.purge().catch(() => {});
  checkRegularly(library, check);
  setInterval(letClicksThrough, 60);
  startHost();
  if (!setting("welcomed", false)) {
    keep("welcomed", true);
    openAll("setup");
  } else if (tellsAboutFading()) {
    openAll();
  }
  if (looksForUpdates) {
    setTimeout(checkDaily, 10_000);
    setInterval(checkDaily, 3_600_000);
  }
  console.log(`Margin ready on ${address}`);
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on("second-instance", () => { if (address) openAll(); });
  app.on("window-all-closed", () => {});
  app.on("web-contents-created", (_, contents) => {
    contents.on("will-navigate", (event, link) => {
      if (address && link === `${address}/note`) return;
      event.preventDefault();
      if (!address || !link.startsWith(`${address}/`)) openOutside(link);
    });
    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: "deny" };
    });
  });
  app.on("before-quit", (event) => {
    if (quitting || !address) return;
    event.preventDefault();
    if (flushing) return;
    flushing = true;
    flush().finally(() => {
      quitting = true;
      app.quit();
    });
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.whenReady().then(begin).catch((error) => fail("Margin can't start.", error.message));
}
