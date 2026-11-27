// Runs the built Mac app against a test service and checks its window and what it draws.
// The panel appears on screen for a few seconds. Needs a signed in macOS desktop.
// It cannot press the hot key. The pointer and the Mac's corner setting are pretend ones, so
// your own pointer and settings are not touched. Exports go to a temporary folder.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, copyFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { seed } from "./fixtures.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const shots = join(root, "test-output");
mkdirSync(shots, { recursive: true });
const debug = mkdtempSync(join(tmpdir(), "learn-native-"));
const PORT = 4779;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const DOCK = "local.learn.test.dock";
const SETTINGS = "local.learn.test.settings";
const defaults = (...args) => {
  try {
    return execFileSync("defaults", args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return null;
  }
};
const realBefore = defaults("read", "com.apple.dock", "wvous-br-corner");
const clear = () => [DOCK, SETTINGS].forEach((domain) => defaults("delete", domain));
clear();

const downloadsDir = mkdtempSync(join(tmpdir(), "learn-nd-downloads-"));
const server = await startServer({ port: PORT, dataDir: seed(mkdtempSync(join(tmpdir(), "learn-nd-"))), ai: fakeAi(1500), downloadsDir });
const call = (path, body) =>
  fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { "x-learn": "1" }, ...(body && { method: "POST", body: JSON.stringify(body) }) }).then((r) => r.json());

const pointerFile = join(debug, "pointer");
let app, exited, log = "";
async function launch(extra) {
  writeFileSync(pointerFile, "-1000 -1000");
  exited = false;
  app = spawn(join(root, "build/Learn.app/Contents/MacOS/Learn"), {
    env: { ...process.env, LEARN_PORT: String(PORT), LEARN_DEBUG_DIR: debug, LEARN_DOCK_DOMAIN: DOCK, LEARN_SETTINGS: SETTINGS, LEARN_FAKE_POINTER: pointerFile, ...extra },
  });
  app.stdout.on("data", (d) => (log += d));
  app.stderr.on("data", (d) => (log += d));
  app.on("exit", () => (exited = true));
  await sleep(1500);
}
async function quit() {
  if (exited) return;
  app.kill("SIGINT");
  await sleep(500);
  if (!exited) throw new Error("app did not quit");
}

let failed = 0;
function report(name, checks, note = "") {
  const bad = Object.entries(checks).filter(([, ok]) => !ok).map(([label]) => label);
  failed += bad.length;
  console.log(`${bad.length ? "FAIL" : "PASS"}  ${name.padEnd(16)} ${note} ${bad.join("; ")}`);
}
async function look(name, checks, wait = 1300) {
  await sleep(wait);
  rmSync(join(debug, "panel.json"), { force: true });
  app.kill("SIGUSR1");
  for (let i = 0; i < 50 && !existsSync(join(debug, "panel.json")); i++) await sleep(100);
  const facts = JSON.parse(readFileSync(join(debug, "panel.json"), "utf8"));
  copyFileSync(join(debug, "panel.png"), join(shots, `native-${name}.png`));
  const [x, y, w, h] = facts.frame;
  const [sx, sy, sw] = facts.screen;
  report(name, {
    ...(facts.shown && !facts.moved && { "sits in the bottom right corner": Math.abs(x + w - (sx + sw)) < 1 && Math.abs(y - sy) < 1 }),
    "floats above normal windows": facts.level > 0,
    "is not closed": facts.visible,
    "set to appear over full screen apps": facts.overFullScreen && facts.joinsAllSpaces,
    // Only the card list, an ordinary window, may bring Learn to the front.
    ...(!facts.cardsOpen && { "never makes itself the front app": facts.frontApp !== "local.learn.mock" }),
    ...checks(facts, w, h),
  }, `${w}x${h} shown=${facts.shown} keyboard=${facts.isKey} front=${facts.frontApp.split(".").at(-1)}`);
  return facts;
}
const hidden = { "is out of sight": (f) => !f.shown && f.alpha === 0, "lets clicks through": (f) => f.clickThrough };
const isHidden = (f) => Object.fromEntries(Object.entries(hidden).map(([k, check]) => [k, check(f)]));
const isShown = (f) => ({ "is on screen": f.shown && f.alpha === 1, "can be clicked": !f.clickThrough });

const command = async (text, wait = 600) => {
  writeFileSync(join(debug, "command"), text);
  app.kill("SIGUSR2");
  await sleep(wait);
};
const view = async () => (await call("/api/state")).view;
// A card saved from a page, and the reader's check.
async function newCard(highlight) {
  const { jobId } = await call("/api/capture", { url: "https://blog.example/n", title: "New", highlight, context: `A ${highlight} long enough to make a card out of for this test.` });
  await sleep(2200);
  return (await call(`/api/job?id=${jobId}`)).card.id;
}
const small = (f, w, h) => Math.abs(w - 390 * 0.8) < 1 && Math.abs(h - 330 * 0.8) < 1 && Math.abs(f.scale - 0.8) < 0.001;

try {
  // An earlier version switched off the corner action and remembered what it had been.
  // Its saved size, "behind" and corner mode are ignored.
  defaults("write", DOCK, "wvous-br-corner", "-int", "1");
  defaults("write", SETTINGS, "cornerBefore", "-string", "14");
  defaults("write", SETTINGS, "mode", "-string", "corner");
  defaults("write", SETTINGS, "scale", "-float", "1.6");
  defaults("write", SETTINGS, "behind", "-bool", "true");
  await launch({});
  report("corner returned", { "Mac corner action restored": defaults("read", DOCK, "wvous-br-corner") === "14", "forgotten afterwards": defaults("read", SETTINGS, "cornerBefore") === null });
  const base = await look("rest", (f, w, h) => ({
    ...isShown(f), "fixed size": small(f, w, h), "leaves the keyboard alone": !f.isKey, "hot key registered": f.hotKeyRegistered,
    "short menu with a way out": f.menu.join("|") === "Open Learn…|Collapse cards|Quit Learn", "floats above the Dock": f.level > 20,
  }));
  report("above the Dock", { "bottom of the card window is on the usable screen": base.frame[1] >= base.screen[1] - 1 });

  await call("/api/action", { type: "take" });
  await look("front", (f, w, h) => ({ "same size": small(f, w, h), "takes the keyboard": f.isKey }));
  await call("/api/action", { type: "flip" });
  await look("back", (f) => ({ "keeps the keyboard": f.isKey }));
  await call("/api/action", { type: "dismiss" });
  await look("after", (f) => ({ "gives the keyboard back": !f.isKey }));
  await call("/api/action", { type: "take" });
  await call("/api/action", { type: "editStart" });
  await look("edit", (f) => ({ "takes the keyboard to edit": f.isKey }));
  await call("/api/action", { type: "dismiss" });
  await call("/api/action", { type: "dismiss" });
  await sleep(600);

  // Real mouse and key events delivered to the card window, as macOS would send them.
  await command("click:200,200,1", 1000);
  report("real click", { "clicking the stack takes a card": (await view()).kind === "card" });
  await look("hand", (f) => ({ "has the keyboard": f.isKey }));
  const seen = new Set();
  let presses = 0;
  while ((await view()).kind === "card" && presses < 20) {
    seen.add((await view()).cardId);
    await command("key:space", 900);
    if (presses === 0) await look("answer", () => ({}), 300);
    await command("key:space", 900);
    presses += 2;
  }
  const end = await view();
  const total = (await call("/api/state")).count;
  report("space bar", { "went through every card with only space": seen.size === total && end.kind === "notice" && end.again }, `${seen.size} of ${total} cards, ${presses} presses`);
  await look("finished", () => ({}), 400);
  await command("key:space", 900);
  report("go again", { "space starts every card again": (await view()).via === "practice" });
  for (let i = 0; i < total * 2 + 2 && (await view()).kind === "card"; i++) await command("key:space", 900);
  report("second round", { "ran to the end again": (await view()).again === true });
  await command("click:60,272,1", 1000);
  await look("stays-when-done", (f) => isShown(f));
  report("closed the message", { "the stack rests on screen": (await view()).kind === "rest" });
  const waiting = await newCard("fresh idea");
  await call("/api/accept", { id: waiting });
  await look("new-card", (f) => isShown(f));
  await call("/api/action", { type: "dismiss" });
  await sleep(600);

  await command("click:200,200,2", 1500);
  report("double click", { "takes or flips a card and opens no editor": (await view()).kind === "card" });
  await call("/api/action", { type: "editStart", cardId: (await view()).cardId });
  await sleep(900);
  await look("editor", (f) => ({ "has the keyboard": f.isKey }), 400);
  await command("click:318,272,1", 1200);
  report("save button", { "clicking Save saves and returns to the card": (await view()).kind === "card" });

  await command("menu:Collapse cards", 900);
  await look("collapsed", (f) => ({ ...isHidden(f), "gave the keyboard back": !f.isKey }));
  await call("/api/action", { type: "dismiss" });
  await command("menu:Show cards");
  await look("shown-again", (f) => isShown(f));

  // Dragging, including to the other screen.
  const [homeX, homeY] = base.frame;
  const drag = async (dx, dy) => {
    const [x, y] = (await look("before-drag", () => ({}), 200)).frame;
    writeFileSync(pointerFile, `${x + 160} ${y + 96} 1`);
    await command(`eval:(() => { const p = document.getElementById("pile"); const r = p.getBoundingClientRect(); const send = (type, x) => p.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: r.y + 100 })); send("pointerdown", r.x + 100); send("pointermove", r.x + 130); })()`);
    writeFileSync(pointerFile, `${x + 160 + dx} ${y + 96 + dy} 1`);
    await sleep(400);
    writeFileSync(pointerFile, `${x + 160 + dx} ${y + 96 + dy} 0`);
    await sleep(500);
  };
  await drag(-420, 260);
  const moved = await look("dragged", (f) => ({ "moved": f.moved && Math.abs(f.frame[0] - (homeX - 420)) < 2 }));
  if (moved.screens.length > 1) {
    const [sx, sy, sw, sh] = moved.screens[1];
    const [x, y, w, h] = moved.frame;
    await drag(Math.round(sx + (sw - w) / 2 - x), Math.round(sy + (sh - h) / 2 - y));
    await look("other-screen", (f) => ({ "sits on the second screen": f.frame[0] >= sx - 1 && f.frame[0] + f.frame[2] <= sx + sw + 1 }));
  }
  console.log(`      screens found: ${moved.screens.length}`);
  const left = await look("left-there", () => ({}), 200);
  await quit();
  // The corner was already given back, so a corner switched off since then is left alone.
  defaults("write", DOCK, "wvous-br-corner", "-int", "1");
  await launch({});
  report("only once", { "corner left alone": defaults("read", DOCK, "wvous-br-corner") === "1" });
  await look("place-kept", (f) => ({ "comes back where it was left": Math.abs(f.frame[0] - left.frame[0]) < 2 && Math.abs(f.frame[1] - left.frame[1]) < 2 }));
  const [x, y] = (await look("before-home", () => ({}), 200)).frame;
  await drag(Math.round(homeX - x), Math.round(homeY - y));
  await look("home-again", (f) => ({ "back in the corner": !f.moved }));

  // The Learn window.
  await command("menu:Open Learn…", 2500);
  await look("learn-window", (f) => ({ "opens its own window": f.cardsOpen && f.cardsKey }));
  copyFileSync(join(debug, "cards.png"), join(shots, "native-cards.png"));
  await command(`cards-eval:document.getElementById("export").click()`, 1200);
  report("export", { "a file arrives in the export folder": readdirSync(downloadsDir).length === 1 });
  await command(`cards-eval:(() => { const box = document.querySelector("#cards textarea"); box.focus(); box.value = "Typed in the Mac window?"; box.dispatchEvent(new Event("input")); })()`);
  await command("close-cards:now", 1500);
  report("card list saves", { "words saved when the window closed": (await call("/api/cards")).cards.some((c) => c.question === "Typed in the Mac window?") });
  await command("menu:Open Learn…", 2500);
  await command(`cards-eval:document.getElementById("quit").click()`, 1500);
  report("quit from the window", { "Quit Learn closes the app": exited });
  await quit();

  // A corner the person changed afterwards is not overwritten when giving it back.
  clear();
  defaults("write", DOCK, "wvous-br-corner", "-int", "4");
  defaults("write", SETTINGS, "cornerBefore", "-string", "14");
  await launch({});
  report("later choice", { "newer corner setting kept": defaults("read", DOCK, "wvous-br-corner") === "4" });
  await command("menu:Quit Learn", 1000);
  report("quit from the menu", { "Quit Learn closes the app": exited });
  report("your settings", { "real Mac corner setting unchanged": defaults("read", "com.apple.dock", "wvous-br-corner") === realBefore });
  console.log(log.trim().split("\n")[0]);
} finally {
  if (!exited) app.kill("SIGKILL");
  clear();
  await server.close();
}
console.log(`${failed} failed checks`);
process.exit(failed ? 1 : 0);
