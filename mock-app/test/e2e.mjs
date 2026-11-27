// Drives the real extension in Chromium against the real card service and stack page.
// Cards are written by the stand-in so results are repeatable.
// Needs Playwright. Set PLAYWRIGHT to its folder if `import "playwright"` does not resolve.
// Keyboard shortcuts cannot be pressed from here, so the extension's command handler is called directly.
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, cpSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { ankiText } from "../server/anki.mjs";
import { seed } from "./fixtures.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href : "playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const shots = join(root, "test-output");
mkdirSync(shots, { recursive: true });
const dataDir = seed(mkdtempSync(join(tmpdir(), "learn-e2e-")));
// Stands in for your Downloads folder. The real one is never written to.
const downloadsDir = mkdtempSync(join(tmpdir(), "learn-e2e-downloads-"));
const revealed = [];
// A private port, so a Learn you are running is never touched.
const PORT = 4788;
const BASE = `http://127.0.0.1:${PORT}`;
const saved = () => JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const extension = mkdtempSync(join(tmpdir(), "learn-ext-"));
cpSync(join(root, "extension"), extension, { recursive: true });
// Point the copy at the test port, and open Learn's page layer so the test can read it.
const rewrite = (file, from, to) => {
  const source = readFileSync(join(extension, file), "utf8");
  if (!source.includes(from)) throw new Error(`${file} no longer contains ${from}`);
  writeFileSync(join(extension, file), source.replace(from, to));
};
rewrite("background.js", "http://127.0.0.1:4777", BASE);
rewrite("content.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
rewrite("offer.js", 'attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');

const serve = (ai, dir = dataDir) => startServer({
  port: PORT, dataDir: dir, ai, downloadsDir, reveal: (file) => revealed.push(file), extensionDirs: { chrome: extension, moz: extension },
});
let server = await serve(fakeAi(900));
// How many cards Claude was asked to write.
const asked = [];
let restarting = false;
const swapService = async (next) => {
  restarting = true;
  await server.close();
  server = await next();
  await stack.waitForResponse(`${BASE}/api/state`);
  await sleep(300);
  restarting = false;
};
const restart = (delay) => {
  const ai = fakeAi(delay);
  return swapService(() => serve({ ...ai, draft: (input) => (asked.push(input), ai.draft(input)) }));
};
const REFUSED = /net::ERR_(CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE)/;
const unexpected = (message) => message.type() === "error" && !offlineExpected && !(restarting && REFUSED.test(message.text()));
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "learn-profile-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 760 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

const results = [];
const errors = [];
let offlineExpected = false;
async function step(name, run) {
  try {
    const note = await run();
    results.push(["PASS", name, note ?? ""]);
  } catch (error) {
    const seen = await state().catch(() => null);
    results.push(["FAIL", name, `${error.message.split("\n")[0]} | view ${JSON.stringify(seen?.view)} | card ${seen?.card?.question?.slice(0, 60)}`]);
    // One failure should not spill into the next step.
    await calm().catch(() => {});
  }
}
const expect = (condition, message) => { if (!condition) throw new Error(message); };
async function until(check, message, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(100);
  }
  throw new Error(`${message} (last: ${JSON.stringify(last)})`);
}
function watch(page, label) {
  page.on("pageerror", (error) => errors.push(`${label}: ${error.message}`));
  page.on("console", (message) => {
    if (unexpected(message)) errors.push(`${label} console: ${message.text()}`);
  });
}

const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
worker.on("console", (message) => { if (unexpected(message)) errors.push(`worker: ${message.text()}`); });
const extensionId = new URL(worker.url()).host;

const stack = await context.newPage();
watch(stack, "stack");
await stack.setViewportSize({ width: 560, height: 420 });
await stack.goto(`${BASE}/stack`);
const demo = await context.newPage();
watch(demo, "demo");
// The same as clicking Learn's button on that tab.
const turnOn = async (page = demo) => {
  await worker.evaluate(async (url) => {
    const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url);
    await setOn(tab, true);
  }, page.url());
  await until(() => page.evaluate(() => Boolean(document.querySelector("learn-notes"))), "Learn did not turn on");
};

const state = () => stack.evaluate(() => fetch("/api/state", { headers: { "x-learn": "1" } }).then((r) => r.json()));
const act = (body) => stack.evaluate((b) => fetch("/api/action", { method: "POST", headers: { "x-learn": "1" }, body: JSON.stringify(b) }).then((r) => r.json()), body);
const calm = async () => {
  for (let i = 0; i < 3 && (await state()).view.kind !== "rest"; i++) await act({ type: "dismiss" });
};
const command = (name, page = demo) =>
  worker.evaluate(async ([name, url]) => {
    const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url);
    await handleCommand(name, tab);
  }, [name, page.url()]);
const select = (page, phrase) =>
  page.evaluate((phrase) => {
    for (const block of document.querySelectorAll("article p, article h1, article h2")) {
      const node = [...block.childNodes].find((n) => n.nodeType === 3 && n.data.includes(phrase));
      if (!node) continue;
      const range = document.createRange();
      range.setStart(node, node.data.indexOf(phrase));
      range.setEnd(node, node.data.indexOf(phrase) + phrase.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      block.scrollIntoView({ block: "center" });
      return true;
    }
    throw new Error(`no text ${phrase}`);
  }, phrase);
const toastText = (page = demo) => page.evaluate(() => document.querySelector("learn-notes")?.shadowRoot.querySelector(".toast")?.textContent ?? "");
const toastIs = (pattern, page = demo) => until(async () => pattern.test(await toastText(page)), `toast did not show ${pattern}`);
// The card Learn shows on the page.
const onPage = (page = demo) =>
  page.evaluate(() => {
    const card = document.querySelector("learn-notes")?.shadowRoot?.querySelector(".card");
    return card ? { writing: card.classList.contains("writing"), text: card.textContent, check: Boolean(card.querySelector(".check")), box: card.getBoundingClientRect().toJSON() } : null;
  });
const cardReady = (page = demo) => until(async () => { const c = await onPage(page); return c?.check && c; }, "no card with a check");
const shownByLearn = (page = demo) =>
  page.evaluate(() => [...(document.querySelector("learn-notes")?.shadowRoot?.children ?? [])].filter((e) => e.localName !== "style").map((e) => e.className));
async function staysClear(page = demo, ms = 1500) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const left = await shownByLearn(page);
    expect(!left.length, `the page still shows ${JSON.stringify(left)}`);
  }
}
const watchFlight = (page = demo) =>
  page.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    window.flight = [];
    const look = () => {
      if (!card.isConnected) return;
      const box = card.getBoundingClientRect();
      window.flight.push({ x: box.left + box.width / 2, y: box.top + box.height / 2, opacity: Number(getComputedStyle(card).opacity) });
      requestAnimationFrame(look);
    };
    look();
  });
async function flewAway(page = demo) {
  const path = await page.evaluate(() => window.flight);
  const [from, to] = [path[0], path.at(-1)];
  const { width, height } = page.viewportSize();
  expect(to.x > from.x && to.y > from.y && to.x > width * 0.8 && to.y > height * 0.8, `card did not head for the bottom right ${JSON.stringify([from, to])}`);
  expect(from.opacity === 1 && to.opacity < 0.6, `card did not fade ${JSON.stringify([from, to])}`);
}
const openEditor = async () => {
  await until(async () => (await state()).view.kind === "card", "no card to edit");
  await act({ type: "editStart" });
  await until(async () => (await stack.locator(".card.edit textarea").count()) === 2, "no editor");
};
const stackThickness = () => stack.evaluate(() => Number(document.getElementById("sheet").dataset.thick ?? 0));
const pressCheck = (page = demo) => page.locator("learn-notes .card .check").click();
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });
const visibleText = (selector) => stack.locator(selector).innerText();

await step("shortcuts are declared and assigned", async () => {
  const commands = await worker.evaluate(() => chrome.commands.getAll());
  return commands.map((c) => `${c.name}=${c.shortcut || "none"}`).join(" ");
});

await step("the resting stack is a whole flashcard with the next question on top", async () => {
  await until(async () => (await state()).top?.question, "nothing on top");
  await sleep(400);
  await shot(stack, "00-resting");
  const card = await stack.locator("#pile").evaluate((e) => ({ w: e.offsetWidth, h: e.offsetHeight, bottom: e.getBoundingClientRect().bottom, height: innerHeight }));
  expect(card.w === 340 && card.h === 224 && card.bottom <= card.height, JSON.stringify(card));
  expect((await visibleText("#pile-text")) === (await state()).top.question, "top question not shown");
});

await step("taking the card picks up the one that was on top", async () => {
  const shown = (await state()).top.question;
  await stack.locator("#pile").click();
  await until(async () => (await state()).card?.question === shown, "a different card came up");
  await calm();
});

await step("the demo page says how to try Learn, and its tab can be turned on", async () => {
  await demo.goto(`${BASE}/demo`);
  const note = await demo.locator(".try").innerText();
  expect(/Click the Learn button/.test(note) && !/⌥E|⌥R|second article|corner stack/.test(note), note);
  await turnOn();
  await toastIs(/Learn is on for this tab\./);
});

await step("saving shows the card on the page with no deck, and only the green check adds it", async () => {
  await calm();
  const before = (await state()).count;
  await select(demo, "context window");
  await command("save");
  await until(async () => (await onPage())?.writing, "no card being written");
  const animation = demo.locator("learn-notes .card .writer[role=status]");
  await animation.waitFor({ state: "visible", timeout: 1000 });
  expect((await animation.innerText()).trim() === "Writing your card", await animation.innerText());
  expect((await animation.locator("svg path.word").count()) > 0, "no words being written");
  const pencil = () => animation.locator("svg .pencil").boundingBox();
  const pencilAt = await pencil();
  await sleep(150);
  expect(JSON.stringify(await pencil()) !== JSON.stringify(pencilAt), "the pencil does not move");
  expect(JSON.stringify(await shownByLearn()) === '["card writing"]', `while writing, the page shows ${JSON.stringify(await shownByLearn())}`);
  await shot(demo, "05-writing-card");
  const ready = await cardReady();
  expect((await demo.locator("learn-notes .writer").count()) === 0, "the writing animation stayed on the ready card");
  await sleep(500);
  await shot(demo, "07-card-with-check");
  expect(/context window/.test(ready.text) && /room for the next step/.test(ready.text), ready.text);
  expect(!/⌥|⌃|esc/i.test(ready.text) && !(await toastText()), `commands shown: ${ready.text} ${await toastText()}`);
  const inside = ready.box.left >= 0 && ready.box.right <= 1200 && ready.box.top >= 0 && ready.box.bottom <= 760;
  expect(inside, JSON.stringify(ready.box));
  expect((await state()).count === before && (await state()).view.kind === "rest", "joined the deck before the check");
  const card = saved().cards.at(-1);
  expect(card.source.highlight === "context window" && card.source.url === `${BASE}/demo` && card.pending, "wrong source");
  expect(JSON.stringify(await shownByLearn()) === '["card"]', `with the card ready, the page shows ${JSON.stringify(await shownByLearn())}`);
  const stackThin = await stackThickness();
  await watchFlight();
  await pressCheck();
  await sleep(250);
  await shot(demo, "07b-flying");
  await until(async () => (await state()).count === before + 1 && !(await onPage()), "did not join the deck");
  await flewAway();
  await staysClear();
  expect((await state()).top.question === card.question && !saved().cards.at(-1).pending, "not on top");
  await until(async () => (await stackThickness()) > stackThin, "desktop stack did not get thicker");
  await shot(demo, "07c-added");
  return `stack ${stackThin} to ${await stackThickness()}px`;
});

await step("the new card is as big as the desktop stack card, never scrolls, keeps typed words, and the check adds them", async () => {
  await calm();
  await demo.goto(`${BASE}/demo`);
  await select(demo, "subagent");
  await command("save");
  await cardReady();
  const layout = () => demo.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    const box = card.getBoundingClientRect();
    return {
      width: card.offsetWidth,
      height: card.offsetHeight,
      hidden: [card, ...card.querySelectorAll("*")].filter((e) => e.clientHeight && e.scrollHeight > e.clientHeight + 1).map((e) => e.className),
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    };
  });
  await sleep(500);
  const first = await layout();
  expect(first.width === 272 && first.height >= 179 && first.inside && !first.hidden.length, JSON.stringify(first));
  const question = demo.locator("learn-notes .card .question");
  const answer = demo.locator("learn-notes .card .answer");
  const made = () => saved().cards.findLast((c) => c.source.highlight === "subagent");
  await question.fill("why ".repeat(50).trim());
  await answer.fill("because ".repeat(37).trim());
  const long = await layout();
  expect(long.inside && !long.hidden.length, `longest card ${JSON.stringify(long)}`);
  await shot(demo, "26-longest-card");
  await question.fill("q".repeat(201));
  const hint = () => demo.evaluate(() => document.querySelector("learn-notes").shadowRoot.querySelector(".card small").textContent);
  expect(/Shorten the question by 1\./.test(await hint()), await hint());
  await question.press("Enter");
  await sleep(300);
  expect(made().pending && (await onPage()), "added an over-long card");
  await demo.evaluate(() => { window.pageKeys = 0; for (const t of ["keydown", "keypress", "keyup"]) document.addEventListener(t, () => window.pageKeys++); });
  await question.fill("");
  await question.pressSequentially("Why use a subagent?");
  await until(() => made().question === "Why use a subagent?", "typed words not saved");
  expect(made().pending, "typing added the card");
  expect((await demo.evaluate(() => window.pageKeys)) === 0, "page shortcuts saw the typing");
  await shot(demo, "27-editing-card");
  await answer.fill("");
  await answer.pressSequentially("It keeps long work out of the main context");
  const before = (await state()).count;
  await watchFlight();
  await answer.press("Enter");
  await sleep(300);
  await shot(demo, "28-into-the-deck");
  await until(async () => (await state()).count === before + 1 && !(await onPage()), "did not join the deck");
  await flewAway();
  await staysClear();
  expect(made().answer === "It keeps long work out of the main context" && !made().pending, JSON.stringify(made()));
  expect((await state()).top.question === "Why use a subagent?", `the stack shows ${(await state()).top.question}`);
  await shot(demo, "29-added");
  await calm();
  return `${first.width}x${first.height}, longest ${long.height}px tall`;
});

await step("highlighting with the mouse shows Save card; clicking saves; fields show nothing", async () => {
  await calm();
  await demo.goto(`${BASE}/demo`);
  const words = demo.getByText("Descriptions help too");
  await words.scrollIntoViewIfNeeded();
  await sleep(300);
  const offer = () => demo.evaluate(() => Boolean(document.querySelector("learn-offer")?.shadowRoot?.querySelector("button")));
  const box = await words.boundingBox();
  await demo.mouse.move(box.x + 2, box.y + 12);
  await demo.mouse.down();
  await demo.mouse.move(box.x + 150, box.y + 12, { steps: 8 });
  await demo.mouse.up();
  await until(offer, "no button");
  await shot(demo, "25-save-button");
  const picked = (await demo.evaluate(() => getSelection().toString())).trim();
  const count = saved().cards.length;
  await demo.locator("learn-offer button", { hasText: "Save card" }).click();
  await until(() => saved().cards.some((c) => c.source.highlight === picked), `"${picked}" not saved`);
  expect(saved().cards.length === count + 1 && !(await offer()), "saved twice or button stayed");
  await cardReady();
  await pressCheck();
  await sleep(800);
  // A script on the page cannot press it.
  await demo.mouse.click(5, 5);
  await demo.evaluate(() => document.body.insertAdjacentHTML("afterbegin", "<textarea>private words being typed</textarea>"));
  await demo.locator("textarea").selectText();
  await demo.locator("textarea").dispatchEvent("mouseup");
  await sleep(400);
  expect(!(await offer()), "button showed inside a text box");
  await calm();
  return picked;
});

await step("a failed save is explained on the card", async () => {
  await demo.evaluate(() => document.querySelector("article").insertAdjacentHTML("beforeend", "<p>Here is a [fail] sample sentence that is long enough to count.</p>"));
  await select(demo, "[fail] sample");
  await command("save");
  await until(async () => /pretend failure/.test((await onPage())?.text ?? ""), "no explanation");
  await sleep(300);
  await shot(demo, "08-failed");
  expect((await state()).view.kind === "rest", "stack showed something");
});

await step("review from the stack: take, flip, rate good, schedule saved", async () => {
  await demo.goto("about:blank");
  await calm();
  const reviewed = saved().daily.reviewed;
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  const id = (await state()).view.cardId;
  await sleep(600);
  await shot(stack, "10-review-front");
  const shown = () => stack.locator(".card .face").evaluateAll((faces) => faces.map((f) => getComputedStyle(f).visibility).join());
  expect((await shown()) === "visible,hidden", `answer could show through the question: ${await shown()}`);
  await stack.keyboard.press("2");
  await sleep(400);
  expect((await state()).view.face === "front", "rated before seeing the answer");
  await stack.keyboard.press("3");
  await sleep(300);
  expect((await state()).view.cardId === id && (await state()).view.face === "front", "3 is not a rating");
  await stack.keyboard.press(" ");
  await sleep(700);
  await shot(stack, "11-review-back");
  const keys = await stack.locator(".card .back .key").allInnerTexts();
  expect(keys.map((k) => k.replace(/\s+/g, " ").trim()).join("|") === "1 Again|2 Got it", keys.join("|"));
  const [again, got] = await stack.locator(".card .back .key").evaluateAll((all) => all.map((b) => ({ left: b.offsetLeft, right: b.offsetLeft + b.offsetWidth, top: b.offsetTop })));
  expect(again.top === got.top && again.right <= got.left, `not side by side ${JSON.stringify([again, got])}`);
  expect((await shown()) === "hidden,visible", `question could show through the answer: ${await shown()}`);
  await stack.keyboard.press(" ");
  await until(async () => { const v = (await state()).view; return v.cardId !== id && (v.face === "front" || v.kind === "notice"); }, "no next card");
  const card = saved().cards.find((c) => c.id === id);
  expect(card.schedule.intervalDays >= 1 && saved().daily.reviewed === reviewed + 1, JSON.stringify(card.schedule));
});

await step("space alone goes through the cards and ends with a message that a click closes", async () => {
  await calm();
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  let seen = 0;
  while ((await state()).view.kind === "card" && seen < 6) {
    const id = (await state()).view.cardId;
    await sleep(500);
    await stack.keyboard.press(" ");
    await until(async () => (await state()).view.face === "back", "space did not show the answer");
    await sleep(700);
    await stack.keyboard.press(" ");
    await until(async () => (await state()).view.cardId !== id, "space did not move on");
    seen++;
  }
  const text = (await state()).view.text;
  expect(seen >= 2 && /All done|enough for today/.test(text), `${seen} cards then ${text}`);
  await sleep(500);
  await shot(stack, "23-done");
  const footer = await visibleText("#floating");
  expect(!/esc/i.test(footer), footer);
  await stack.locator("#floating .words").click();
  await until(async () => (await state()).view.kind === "rest", "click did not close the message");
  return `${seen} cards, then "${text}"`;
});

await step("with nothing due, space alone goes through every card again", async () => {
  await calm();
  await until(async () => /go through your cards again/.test(await visibleText("#pile-text")), "stack does not offer it");
  const before = JSON.stringify(saved().cards);
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.via === "practice", "click did not start");
  const seen = new Set();
  while ((await state()).view.kind === "card") {
    const id = (await state()).view.cardId;
    seen.add(id);
    await until(async () => (await stack.locator(`.card[data-card="card:${id}"]`).count()) === 1, "card not drawn");
    await sleep(500);
    await stack.keyboard.press(" ");
    await until(async () => (await state()).view.face === "back", "no answer");
    await sleep(700);
    await stack.keyboard.press(" ");
    await until(async () => (await state()).view.cardId !== id, "did not move on");
  }
  expect(seen.size === saved().cards.length && JSON.stringify(saved().cards) === before, `${seen.size} of ${saved().cards.length}`);
  await until(async () => /Go through again/.test(await visibleText("#floating")), "no offer to repeat");
  await sleep(500);
  await shot(stack, "24-all-again");
  await stack.keyboard.press(" ");
  await until(async () => (await state()).view.via === "practice", "space did not start again");
  await calm();
  return `${seen.size} cards`;
});

await step("no card shows when it was saved or where it came from, resting or in the hand", async () => {
  await calm();
  const titles = [...new Set(saved().cards.map((c) => c.source.title))];
  const bare = async (selector) => {
    const words = await visibleText(selector);
    expect(!/saved \d|saved today|weeks ago|double.?click/i.test(words) && !titles.some((title) => words.includes(title)), words);
  };
  await bare("#pile");
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  await sleep(400);
  await bare(".card .front");
  await stack.keyboard.press(" ");
  await until(async () => (await state()).view.face === "back", "no answer");
  await sleep(400);
  await bare(".card .back");
  expect((await stack.locator("#close").count()) === 0, "a close button is on the stack");
  await calm();
});

await step("dragging the answer right counts as good", async () => {
  // Start a fresh day of reviews so there is a card to drag.
  await calm();
  await swapService(() => {
    const data = saved();
    data.daily = { date: "", reviewed: 0 };
    data.cards.forEach((c) => (c.schedule.due = Date.now() - 1000));
    writeFileSync(join(dataDir, "cards.json"), JSON.stringify(data));
    return serve(fakeAi(900));
  });
  await sleep(800);
  await until(async () => (await state()).view.kind === "rest" && (await stack.locator("#floating > *").count()) === 0, "stack not at rest");
  await stack.mouse.move(5, 5);
  await sleep(500);
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  const id = (await state()).view.cardId;
  await sleep(600);
  await stack.locator(".card .front .words").click();
  await until(async () => (await state()).view.face === "back", "click did not flip");
  await sleep(700);
  const box = await stack.locator(".card").boundingBox();
  await stack.mouse.move(box.x + 100, box.y + 90);
  await stack.mouse.down();
  await stack.mouse.move(box.x + 230, box.y + 95, { steps: 8 });
  await stack.mouse.up();
  await until(async () => (await state()).view.cardId !== id, "drag did nothing");
  expect(saved().cards.find((c) => c.id === id).schedule.reps >= 1, "not scheduled");
});

await step("editing keeps your words, even while the page keeps updating", async () => {
  await calm();
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  const id = (await state()).view.cardId;
  await sleep(500);
  await openEditor();
  await stack.locator("textarea").first().fill("Why do <b>my words</b> stay exactly as typed?");
  await stack.locator("textarea").first().press("End");
  await stack.keyboard.type(" 1 2 3 e");
  await sleep(900);
  await shot(stack, "12-edit");
  const lines = await stack.locator(".card.edit textarea").evaluateAll((boxes) => boxes.map((box) => (box.clientHeight - 4) / parseFloat(getComputedStyle(box).lineHeight)));
  const inCard = await stack.locator(".card.edit footer").evaluate((e) => e.getBoundingClientRect().height > 0 && e.offsetTop + e.offsetHeight <= e.parentElement.clientHeight);
  expect(lines.every((n) => n === 3) && inCard, `editor shows ${lines} lines, footer inside ${inCard}`);
  const save = await stack.locator(".card.edit .key.main").evaluate((e) => ({ text: e.innerText, bottom: e.getBoundingClientRect().bottom, card: e.closest(".card").getBoundingClientRect().bottom }));
  expect(/Save/.test(save.text) && save.bottom <= save.card + 2, JSON.stringify(save));
  await stack.keyboard.press("Meta+Enter");
  await until(() => saved().cards.find((c) => c.id === id).editedAt, "not saved");
  expect(saved().cards.find((c) => c.id === id).question === "Why do <b>my words</b> stay exactly as typed? 1 2 3 e", saved().cards.find((c) => c.id === id).question);
  await until(async () => (await visibleText(".card .front .words")).includes("<b>my words</b>"), "text not shown literally");
});

await step("a single click still flips, and an empty side says why it will not save", async () => {
  await openEditor();
  await stack.locator("textarea").nth(1).fill("");
  await stack.keyboard.press("Meta+Enter");
  await until(async () => /Both sides need/.test(await visibleText(".card.edit footer")), "no explanation");
  await stack.keyboard.press("Escape");
  await until(async () => (await state()).view.kind === "card", "no card");
  await sleep(600);
  const face = (await state()).view.face;
  await stack.locator(`.card .${face} .words`).click();
  await until(async () => (await state()).view.face !== face, "click did not flip");
});

await step("words typed in the editor survive a service restart", async () => {
  await calm();
  await stack.locator("#pile").click();
  await openEditor();
  const id = (await state()).view.cardId;
  await stack.locator("textarea").first().fill("Half typed thought");
  offlineExpected = true;
  await server.close();
  await until(async () => /words are kept/i.test(await visibleText(".card.edit footer")), "editor vanished");
  server = await serve(fakeAi(300));
  // The editor opens again on the same card, with the words, marked as not saved.
  await until(async () => (await state()).view.kind === "edit" && (await state()).view.cardId === id, "editor did not open again");
  await until(async () => (await stack.locator("textarea").first().inputValue()) === "Half typed thought" && /Not saved yet/.test(await visibleText(".card.edit header")), "words not shown as unsaved");
  offlineExpected = false;
  // Put away without choosing, the words are still there the next time this card is edited.
  await calm();
  for (let i = 0; i < 8 && (await state()).view.cardId !== id; i++) {
    await calm();
    await act({ type: "take" });
  }
  expect((await state()).view.cardId === id, "could not pick the same card");
  await sleep(500);
  await openEditor();
  expect((await stack.locator("textarea").first().inputValue()) === "Half typed thought", "typing lost");
  await stack.keyboard.press("Escape");
  await until(async () => (await state()).view.kind === "card", "no card");
  await sleep(400);
});

await step("very long text still fits the card", async () => {
  await openEditor();
  await stack.locator("textarea").first().fill("Why does a long question matter? ".repeat(9).slice(0, 200));
  await stack.locator("textarea").nth(1).fill("Because a longer answer must still be readable. ".repeat(9).slice(0, 300));
  await stack.keyboard.press("Meta+Enter");
  await sleep(800);
  await shot(stack, "13-long");
  const sizes = [];
  for (const side of ["front", "back"]) {
    const fit = await stack.locator(`.card .${side} .words`).evaluate((e) => ({ over: e.scrollHeight - e.clientHeight, size: getComputedStyle(e).fontSize,
      line: getComputedStyle(e).lineHeight, rule: getComputedStyle(e.closest(".face")).getPropertyValue("--line") }));
    expect(fit.over <= 0, `${side} overflows by ${fit.over}px at ${fit.size}`);
    expect(fit.rule === fit.line, `${side} lines of text are ${fit.line} apart and the ruled lines ${fit.rule}`);
    sizes.push(`${side} ${fit.size}`);
  }
  return sizes.join(", ");
});

await step("delete asks twice, and escape calls it off", async () => {
  const count = saved().cards.length;
  await stack.keyboard.press("Backspace");
  await until(async () => /Keep it/.test(await visibleText(".card .front")), "no warning");
  await stack.keyboard.press("Escape");
  await until(async () => (await state()).view.kind === "card" && !(await state()).view.confirmDelete, "not called off");
  await stack.keyboard.press("Backspace");
  await until(async () => /Keep it/.test(await visibleText(".card .front")), "no warning");
  expect(saved().cards.length === count, "deleted on first press");
  await stack.keyboard.press("Backspace");
  await until(() => saved().cards.length === count - 1, "not deleted");
});

await step("pages made of plain boxes and tables send the words around the highlight", async () => {
  await calm();
  const filler = "<span>filler about gardening and weather. </span>".repeat(200);
  await demo.goto(`${BASE}/demo`);
  await demo.evaluate((filler) => {
    document.body.innerHTML = `<table><tr><td><div>${filler}</div><div id="here">One helper works in a fresh context and reports back to its caller.</div></td></tr></table>`;
    const node = document.getElementById("here").firstChild;
    const range = document.createRange();
    range.setStart(node, node.data.indexOf("fresh context"));
    range.setEnd(node, node.data.indexOf("fresh context") + 13);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, filler);
  await command("save");
  await until(() => saved().cards.some((c) => c.source.highlight === "fresh context" && /reports back/.test(c.answer)), "wrong context");
  await calm();
});

await step("text in a form field can be saved, a password never is", async () => {
  await demo.goto(`${BASE}/demo`);
  await demo.evaluate(() => (document.body.innerHTML = '<textarea>Spacing reviews apart makes recall harder and so stronger.</textarea><input type="password" value="hunter2secretvalue">'));
  await demo.locator("input").evaluate((e) => { e.focus(); e.select(); });
  const picked = await demo.evaluate(() => String(getSelection()));
  // Let the note about the previous card come and go first.
  await sleep(1500);
  const count = saved().cards.length;
  await command("save");
  await sleep(1500);
  expect(saved().cards.length === count && !saved().cards.some((c) => /hunter2|••/.test(JSON.stringify(c))), "password was read");
  const note = await toastText();
  expect(/doesn't read private fields/.test(note), `selection "${picked}", note "${note}"`);
  expect(!(await onPage()), "a card opened over a password field");
  await demo.locator("textarea").evaluate((e) => { e.focus(); e.setSelectionRange(0, 7); });
  await command("save");
  await until(() => saved().cards.some((c) => c.source.highlight === "Spacing"), "form text not saved");
  await calm();
});

await step("the page cannot see what Learn writes on it", async () => {
  const published = readFileSync(join(root, "extension/content.js"), "utf8");
  expect(published.includes('attachShadow({ mode: "closed" })') && !published.includes("CSS.highlights"), "page can read Learn's notes");
});

// A real drag across the start of some words.
async function drag(locator, width = 150) {
  await locator.scrollIntoViewIfNeeded();
  await sleep(200);
  const box = await locator.boundingBox();
  await demo.mouse.move(box.x + 1, box.y + Math.min(12, box.height / 2));
  await demo.mouse.down();
  await demo.mouse.move(box.x + Math.min(width, box.width - 1), box.y + Math.min(12, box.height / 2), { steps: 8 });
  await demo.mouse.up();
  return (await demo.evaluate(() => getSelection().toString())).replace(/\s+/g, " ").trim();
}
const offered = () =>
  demo.evaluate(() => [...(document.querySelector("learn-offer")?.shadowRoot?.querySelectorAll("button") ?? [])]
    .map((b) => ({ text: b.textContent, box: b.getBoundingClientRect().toJSON() })));
const offeredOne = (message = "no button") => until(async () => { const b = await offered(); return b.length && b; }, message);
const pressSave = () => demo.locator("learn-offer button", { hasText: "Save card" }).click();
const within = (box, page = demo) => {
  const { width, height } = page.viewportSize();
  return box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height;
};
const answerField = () => demo.locator("learn-notes .card .answer");

let heard;
await step("a highlight offers Save card alone, with no Check me beside it, and sends nothing", async () => {
  await calm();
  await restart(900);
  await demo.setViewportSize({ width: 1200, height: 760 });
  await demo.goto(`${BASE}/demo`);
  const count = saved().cards.length;
  heard = await drag(demo.getByText("What comes back matters"), 230);
  const buttons = await offeredOne();
  await sleep(500);
  await shot(demo, "30-save-button-alone");
  expect((await offered()).map((b) => b.text).join("|") === "Save card", JSON.stringify(await offered()));
  expect((await demo.getByText("Check me").count()) === 0 && (await demo.getByRole("button", { name: "Check me" }).count()) === 0, "a Check me control is showing");
  expect(within(buttons[0].box), JSON.stringify(buttons));
  expect(!asked.length && saved().cards.length === count, "highlighting sent something");
  return heard;
});

await step("typing on a card does not reach the page's shortcuts", async () => {
  await pressSave();
  await cardReady();
  await sleep(450);
  await demo.evaluate(() => {
    window.heard = { page: [], early: [] };
    for (const type of ["keydown", "keypress", "keyup", "input"]) {
      document.addEventListener(type, (e) => window.heard.page.push(`document ${type} ${e.key ?? e.data}`));
      window.addEventListener(type, (e) => window.heard.page.push(`window ${type} ${e.key ?? e.data}`));
    }
    window.addEventListener("keydown", (e) => window.heard.early.push(e.key), { capture: true });
  });
  await answerField().click();
  await demo.keyboard.press("Meta+a");
  await demo.keyboard.type("j/k? G");
  await demo.keyboard.press("Shift+Enter");
  await demo.keyboard.type("second line");
  await sleep(300);
  const heardByPage = await demo.evaluate(() => window.heard);
  expect(!heardByPage.page.length, heardByPage.page.slice(0, 5).join(", "));
  const typed = await answerField().innerText();
  expect(typed === "j/k? G\nsecond line" && saved().cards.at(-1).pending && !(await offered()).length, JSON.stringify(typed));
  return `document and window listeners saw nothing; a capture-phase window listener still saw ${heardByPage.early.length} keys: ${heardByPage.early.slice(0, 5).join(" ")}`;
});

await step("Enter that belongs to an input method does not add the card", async () => {
  await answerField().press("Meta+a");
  await answerField().evaluate((field) => field.addEventListener("keydown", (e) => (field.dataset.ime = `${e.key} ${e.isComposing} ${e.keyCode} ${e.isTrusted}`)));
  const cdp = await context.newCDPSession(demo);
  await cdp.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 });
  await sleep(500);
  const seen = await answerField().evaluate((field) => field.dataset.ime);
  expect(/true$/.test(seen) && /(true \d+|229) /.test(seen), `the key was not a composing key: ${seen}`);
  expect((await onPage()) && saved().cards.at(-1).pending && (await answerField().innerText()).includes("にほん"), "the card was added or lost");
  await cdp.send("Input.insertText", { text: "日本" });
  await cdp.detach();
  return `keydown seen as "${seen}"`;
});

await step("Escape closes the card, keeps the words, and gives the page its shortcuts back", async () => {
  const count = saved().cards.length;
  // Plain words again, so the later font checks do not meet this step's Japanese ones.
  await answerField().fill("A noisy result uses up room.");
  await demo.keyboard.press("Escape");
  await demo.keyboard.press("Escape");
  await until(async () => !(await onPage()), "Escape did not close the card");
  await demo.evaluate(() => (window.after = 0, document.addEventListener("keydown", () => window.after++)));
  await demo.keyboard.press("j");
  expect((await demo.evaluate(() => window.after)) === 1, "the page lost its shortcuts after the card closed");
  await until(() => saved().cards.at(-1).answer === "A noisy result uses up room.", "words lost as the card closed");
  expect(saved().cards.length === count && saved().cards.at(-1).source.highlight === heard, "the closed card changed the cards");
});

await step("saving an added card's highlight again says so, and shows no card", async () => {
  const again = async () => {
    await demo.goto(`${BASE}/demo`);
    expect((await drag(demo.getByText("What comes back matters"), 230)) === heard, "a different highlight");
    await offeredOne();
    await pressSave();
  };
  await again();
  await cardReady();
  await pressCheck();
  await until(async () => !(await onPage()), "did not join the deck");
  const count = saved().cards.length;
  await again();
  await toastIs(/You already saved that one\./);
  expect(saved().cards.length === count && !(await onPage()), "saved twice or showed a card");
});

await step("the Save card button and the card stay on screen at the edges and in narrow or short windows", async () => {
  await restart(300);
  await demo.goto(`${BASE}/demo`);
  const sizes = [];
  const shut = () => demo.locator("learn-notes .card .shut").click();
  const saveAndLook = async (name) => {
    const buttons = await offeredOne(`no button at ${name}`);
    expect(buttons.every((b) => within(b.box)), `${name} ${JSON.stringify(buttons)}`);
    await pressSave();
    const card = await cardReady();
    await sleep(450);
    const { box } = await onPage();
    expect(within(box), `${name} ${JSON.stringify(card.box)} ${JSON.stringify(box)}`);
  };
  for (const [name, place] of [["bottom right", "right:0;bottom:0"], ["top left", "left:0;top:0"], ["bottom left", "left:0;bottom:0"], ["top right", "right:0;top:0"]]) {
    await demo.evaluate(([name, place]) => {
      document.querySelector("#corner")?.remove();
      document.body.insertAdjacentHTML("beforeend", `<div id="corner" style="position:fixed;${place};background:#fff;white-space:nowrap">${name} edge words</div>`);
    }, [name, place]);
    await drag(demo.locator("#corner"), 200);
    await saveAndLook(name);
    await shut();
  }
  await demo.goto(`${BASE}/demo`);
  const low = demo.getByText("When two tools sound alike");
  await low.evaluate((e) => scrollBy(0, e.getBoundingClientRect().bottom - innerHeight + 4));
  await drag(low, 230);
  await saveAndLook("near the bottom");
  await shot(demo, "31-card-bottom-edge");
  for (const [width, height] of [[360, 640], [900, 300], [320, 200]]) {
    await demo.setViewportSize({ width, height });
    await sleep(300);
    const { box } = await onPage();
    expect(within(box), `${width}x${height} ${JSON.stringify(box)}`);
    const check = await demo.locator("learn-notes .card .check").boundingBox();
    expect(check.y >= 0 && check.y + check.height <= height, `the check is off screen at ${width}x${height} ${JSON.stringify(check)}`);
    sizes.push(`${width}x${height} card ${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  await shut();
  await demo.setViewportSize({ width: 360, height: 640 });
  await demo.goto(`${BASE}/demo`);
  await drag(demo.getByText("Errors deserve the same care"), 150);
  await saveAndLook("narrow");
  await shot(demo, "32-card-narrow");
  await shut();
  await demo.setViewportSize({ width: 1200, height: 760 });
  await calm();
  return sizes.join(", ");
});

const ownCard = async (page = demo) => {
  await page.evaluate(() => getSelection().removeAllRanges());
  await command("save", page);
  return cardReady(page);
};
const side = (name) => demo.locator("learn-notes .card").getByRole("textbox", { name, exact: true });
const focused = () => demo.evaluate(() => document.querySelector("learn-notes")?.shadowRoot.activeElement?.ariaLabel ?? null);
const checkIsOff = () => demo.locator("learn-notes .card .check").getAttribute("aria-disabled");
const keptWords = () => worker.evaluate(async () => (await chrome.storage.local.get("own")).own ?? null);

await step("saving with nothing highlighted opens a blank card, and Tab and Enter add your own words without Claude", async () => {
  await calm();
  await restart(300);
  await demo.goto(`${BASE}/demo`);
  const writes = asked.length;
  const cards = saved().cards.length;
  const count = (await state()).count;
  await ownCard();
  await sleep(450);
  const size = await demo.locator("learn-notes .card").evaluate((card) => [card.offsetWidth, card.offsetHeight]);
  expect(size[0] === 272 && size[1] >= 179 && within((await onPage()).box), `${size} ${JSON.stringify((await onPage()).box)}`);
  expect((await demo.locator("learn-notes .card").getByRole("textbox").count()) === 2, "not two fields");
  expect((await side("Question").innerText()) === "" && (await side("Answer").innerText()) === "", "the card is not blank");
  expect((await focused()) === "Question", `focus is on ${await focused()}`);
  expect((await checkIsOff()) === "true" && !(await toastText()), "an empty card can be added, or a message showed");
  await shot(demo, "33-own-blank");
  await demo.keyboard.type("Why write a card myself?");
  await demo.keyboard.press("Tab");
  expect((await focused()) === "Answer", `Tab moved to ${await focused()}`);
  await demo.keyboard.press("Shift+Tab");
  expect((await focused()) === "Question", `Shift Tab moved to ${await focused()}`);
  await demo.keyboard.press("Tab");
  await demo.keyboard.type("Putting it in my own words helps.");
  expect((await checkIsOff()) === "false" && saved().cards.length === cards, "added before Enter, or the check stayed off");
  await shot(demo, "34-own-typed");
  await watchFlight();
  await demo.keyboard.press("Enter");
  await until(async () => (await state()).count === count + 1 && !(await onPage()), "did not join the deck");
  await flewAway();
  await staysClear();
  const card = saved().cards.at(-1);
  expect(saved().cards.length === cards + 1 && card.question === "Why write a card myself?" && card.answer === "Putting it in my own words helps.", JSON.stringify(card));
  expect(!card.pending && card.source.url === `${BASE}/demo` && card.source.highlight === "", JSON.stringify(card));
  expect(asked.length === writes && (await state()).top.question === card.question, `Claude was asked ${asked.length - writes} times`);
  await until(async () => (await keptWords()) === null, "added words are still kept");
  await ownCard();
  expect((await side("Question").innerText()) === "" && (await side("Answer").innerText()) === "", "the next card is not blank");
});

await step("unfinished words on your own card come back next time, and the green check adds them", async () => {
  await calm();
  await demo.goto(`${BASE}/demo`);
  const cards = saved().cards.length;
  await ownCard();
  await side("Question").fill("Why keep half a card?");
  await side("Question").press("Enter");
  await sleep(500);
  expect(saved().cards.length === cards && (await onPage()), "added a card with one side");
  await demo.locator("learn-notes .card .shut").click();
  expect(!(await onPage()), "the card did not close");
  await demo.goto(`${BASE}/demo?again`);
  await ownCard();
  expect((await side("Question").innerText()) === "Why keep half a card?" && (await side("Answer").innerText()) === "", (await onPage()).text);
  await side("Answer").fill("a".repeat(301));
  await side("Answer").press("Enter");
  await sleep(500);
  expect(/Shorten the answer by 1\./.test((await onPage()).text) && (await checkIsOff()) === "true" && saved().cards.length === cards, "added an over-long card");
  await side("Answer").fill("So the thought is not lost.");
  await demo.keyboard.press("Escape");
  await demo.keyboard.press("Escape");
  await until(async () => !(await onPage()), "Escape did not close the card");
  await ownCard();
  expect((await side("Answer").innerText()) === "So the thought is not lost.", (await onPage()).text);
  await pressCheck();
  await until(() => saved().cards.length === cards + 1, "the check added nothing");
  expect(saved().cards.at(-1).question === "Why keep half a card?" && !saved().cards.at(-1).pending, JSON.stringify(saved().cards.at(-1)));
  await until(async () => (await keptWords()) === null && !(await onPage()), "words or card left behind");
});

await step("with the service stopped, your own card keeps its words and adds them later", async () => {
  await calm();
  await demo.goto(`${BASE}/demo`);
  const cards = saved().cards.length;
  await ownCard();
  await side("Question").fill("Why wait for the service?");
  await side("Answer").fill("The words are kept until it answers.");
  offlineExpected = true;
  await server.close();
  await side("Answer").press("Enter");
  await until(async () => /isn't running/.test((await onPage())?.text ?? ""), "no explanation");
  expect((await keptWords())?.question === "Why wait for the service?", "words not kept");
  server = await serve(fakeAi(300));
  await until(async () => (await stack.locator("#pile:not(.away)").count()) === 1, "the stack did not recover");
  await sleep(500);
  offlineExpected = false;
  await side("Answer").press("Enter");
  await until(() => saved().cards.length === cards + 1, "not added once the service returned");
  await until(async () => !(await onPage()), "the card stayed");
});

await step("saving from inside an embedded frame explains why instead of opening a card", async () => {
  await demo.goto(`${BASE}/demo`);
  await demo.evaluate(() => (document.body.innerHTML = '<iframe srcdoc="<p>Words inside a frame.</p>" style="width:300px;height:100px"></iframe>'));
  await demo.frameLocator("iframe").locator("p").click();
  await command("save");
  await toastIs(/can't read text inside an embedded frame/);
  expect(!(await onPage()), "a card opened");
});

const openCards = async (init) => {
  const all = await context.newPage();
  watch(all, "cards");
  if (init) await all.addInitScript(init);
  await all.setViewportSize({ width: 1100, height: 760 });
  await all.goto(`${BASE}/cards`);
  await until(async () => (await all.locator("#cards article").count()) === saved().cards.length, "not all cards shown");
  return all;
};

await step("every card can be seen and edited on one sheet", async () => {
  await calm();
  const all = await openCards();
  await sleep(300);
  await shot(all, "20-all-sheet");
  expect((await all.getByRole("button", { name: /^(Wall|Sheet|Settings|Open Markdown folder)$/ }).count()) === 0, "old buttons are still there");
  expect((await all.locator("#quit").isHidden()) && !/draft/i.test(await all.locator("body").innerText()), "app-only or draft wording in a browser");
  const rows = await all.locator("#cards article").evaluateAll((rows) => rows.map((r) => r.querySelector(".question").getBoundingClientRect().left));
  expect(new Set(rows.map(Math.round)).size === 1, `not one row a card: ${rows}`);
  const first = all.locator("#cards article:not(.waiting)").first();
  await first.locator("textarea.question").fill("Why edit everything in one place?");
  await until(() => saved().cards.some((c) => c.question === "Why edit everything in one place?"), "not saved");
  await first.locator("textarea.answer").fill("");
  await until(async () => /not saved/.test(await all.locator("#status").innerText()), "empty answer accepted silently");
  expect(saved().cards.every((c) => c.answer.length > 0), "empty answer saved");
  await first.locator("textarea.answer").press("Escape");
  // Typing is not overwritten by the page refreshing itself.
  await first.locator("textarea.answer").focus();
  await all.keyboard.press("End");
  await all.keyboard.type(" Still typing", { delay: 40 });
  await sleep(2500);
  expect((await first.locator("textarea.answer").inputValue()).endsWith("Still typing"), "typing overwritten");
  await first.locator("textarea.answer").blur();
  await all.locator("#find").fill("everything in one");
  expect((await all.locator("#cards article:visible").count()) === 1, "find did not narrow");
  await all.locator("#find").fill("");
  const count = saved().cards.length;
  await first.locator(".delete").click();
  await until(() => saved().cards.length === count - 1, "not deleted");
  await shot(all, "22-undo");
  await all.locator("#undo button").click();
  await until(() => saved().cards.length === count && saved().cards.some((c) => c.question === "Why edit everything in one place?"), "undo failed");
  await first.locator("textarea.question").fill("Saved as the page closes");
  await all.close({ runBeforeUnload: true });
  await until(() => saved().cards.some((c) => c.question === "Saved as the page closes"), "last words lost on close");
});

await step("the third column on the All cards page is a link to the page each card came from", async () => {
  await calm();
  const all = await openCards();
  const rows = await all.locator("#cards article").evaluateAll((rows) => rows.map((row) => {
    const link = row.querySelector(".meta a");
    return { href: link?.getAttribute("href"), text: link?.textContent, left: link?.getBoundingClientRect().left, right: link?.getBoundingClientRect().right,
      answerRight: row.querySelector(".answer").getBoundingClientRect().right, rowRight: row.getBoundingClientRect().right, meta: row.querySelector(".meta").textContent };
  }));
  const cards = saved().cards;
  expect(JSON.stringify(rows.map((r) => r.href).sort()) === JSON.stringify(cards.map((c) => c.source.url).sort()), JSON.stringify(rows.map((r) => r.href)));
  expect(rows.every((r) => r.text === r.href.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")), JSON.stringify(rows.map((r) => r.text)));
  expect(rows.every((r) => r.left >= r.answerRight && r.right <= r.rowRight), `not in the third column ${JSON.stringify(rows[0])}`);
  expect(!cards.some((c) => rows.some((r) => r.meta.includes(c.source.title))), "a page title is still shown");
  await all.locator("#find").fill("example.com/sample-spacing");
  expect((await all.locator("#cards article:visible").count()) === 1, "find did not match the address");
  await all.locator("#find").fill("");
  await shot(all, "20b-all-links");
  await all.locator(`#cards .meta a[href="${BASE}/demo"]`).first().click();
  await all.waitForURL(`${BASE}/demo`);
  await all.close();
});

const waitingFor = (highlight) => saved().cards.find((c) => c.source.highlight === highlight);
const saveUnchecked = async (words) => {
  await demo.goto(`${BASE}/demo`);
  await demo.evaluate((words) => document.querySelector("article h1").insertAdjacentHTML("afterend", `<p>The ${words} idea is explained in a sentence that is long enough to count.</p>`), words);
  await select(demo, words);
  await command("save");
  await cardReady();
};

await step("an unchecked card waits, and saving the highlight again shows it to be checked", async () => {
  await calm();
  const count = (await state()).count;
  await saveUnchecked("patient waiting");
  await demo.locator("learn-notes .card .question").fill("Why does patience pay?");
  await demo.locator("learn-notes .card .answer").click();
  await until(() => waitingFor("patient waiting").question === "Why does patience pay?", "typed words not saved");
  await demo.goto("about:blank");
  await restart(300);
  expect(waitingFor("patient waiting").pending && (await state()).count === count, "joined the deck by itself");
  const cards = saved().cards.length;
  await saveUnchecked("patient waiting");
  const shown = await onPage();
  expect(/Why does patience pay\?/.test(shown.text) && !/already saved/.test(await toastText()), `${shown.text} | ${await toastText()}`);
  expect(saved().cards.length === cards, "a second card was made");
  await sleep(500);
  await shot(demo, "30-waiting-shown-again");
  await demo.goto(`${BASE}/demo`);
});

await step("waiting cards are at the top of the sheet, marked, editable, and added with their check", async () => {
  await saveUnchecked("second wait");
  const all = await openCards();
  const waiting = all.locator("#cards article.waiting");
  await until(async () => (await waiting.count()) === saved().cards.filter((c) => c.pending).length, "waiting cards not marked");
  const total = await waiting.count();
  const order = await all.locator("#cards article").evaluateAll((rows) => rows.map((r) => r.classList.contains("waiting")));
  expect(total >= 2 && order.slice(0, total).every(Boolean) && !order.slice(total).some(Boolean), `order ${order}`);
  const row = waiting.filter({ hasText: "Waiting for your check" }).first();
  expect((await row.locator(".check").count()) === 1 && (await row.locator(".delete").count()) === 1, "no check or delete");
  expect((await all.locator("#cards article:not(.waiting) .check").count()) === 0, "a check on a checked card");
  await sleep(300);
  await shot(all, "21-all-sheet-waiting");
  const count = (await state()).count;
  // Delete and bring back: it is still waiting.
  await row.locator(".delete").click();
  await until(async () => (await waiting.count()) === total - 1, "not deleted");
  await all.locator("#undo button").click();
  await until(async () => (await waiting.count()) === total, "not brought back");
  expect((await state()).count === count, "came back into the deck");
  // Edit, then check straight away, before the words have saved themselves.
  const at = await all.locator("#cards article.waiting .question").evaluateAll((boxes) => boxes.findIndex((box) => box.value === "Why does patience pay?"));
  const mine = all.locator("#cards article.waiting").nth(at);
  await mine.locator("textarea.answer").fill("Because the check is yours to give.");
  await mine.locator(".check").click();
  await until(() => !waitingFor("patient waiting").pending, "check did nothing");
  expect(waitingFor("patient waiting").answer === "Because the check is yours to give." && (await state()).count === count + 1, JSON.stringify(waitingFor("patient waiting")));
  await until(async () => (await all.locator("#cards article.waiting").count()) === total - 1, "still marked");
  await all.close();
});

await step("a check on the page does not undo words changed and checked in the Learn window", async () => {
  await calm();
  await saveUnchecked("two places");
  const all = await openCards();
  const at = await all.locator("#cards article.waiting .question").evaluateAll((boxes) => boxes.findIndex((box) => /two places/.test(box.value)));
  const row = all.locator("#cards article.waiting").nth(at);
  const id = waitingFor("two places").id;
  await row.locator("textarea.answer").fill("Reworded in the Learn window.");
  await row.locator(".check").click();
  await until(() => !waitingFor("two places").pending, "not checked");
  await all.close();
  await demo.bringToFront();
  await pressCheck();
  await sleep(1800);
  expect(saved().cards.find((c) => c.id === id).answer === "Reworded in the Learn window.", saved().cards.find((c) => c.id === id).answer);
});

await step("a card arriving while you type does not take the cursor away", async () => {
  const all = await openCards();
  const box = all.locator("#cards article:not(.waiting) textarea.question").first();
  await box.click();
  await box.evaluate((e) => e.setSelectionRange(e.value.length, e.value.length));
  await all.keyboard.type(" first");
  await saveUnchecked("late arrival");
  await until(async () => (await all.locator("#cards article").count()) === saved().cards.length, "new card not listed");
  await all.keyboard.type(" second");
  expect((await box.inputValue()).endsWith("first second"), await box.inputValue());
  await all.close();
});

await step("Export for Anki writes the checked cards to Downloads under a new name each time", async () => {
  await calm();
  const all = await openCards();
  const waiting = saved().cards.filter((c) => c.pending).length;
  const box = all.locator("#cards article:not(.waiting) textarea.question").first();
  await box.fill("Typed a moment before exporting?");
  await all.locator("#export").click();
  const status = () => all.locator("#status").innerText();
  await until(async () => /Saved \d+ cards to learn-anki-[\d-]+\.txt in Downloads\./.test(await status()), "no confirmation");
  expect(waiting > 0 && new RegExp(`${waiting} still waiting`).test(await status()), await status());
  const [name] = readdirSync(downloadsDir);
  const text = readFileSync(join(downloadsDir, name), "utf8");
  expect(text === ankiText(saved().cards.filter((c) => !c.pending)) && text.includes("Typed a moment before exporting?"), text);
  expect(revealed.at(-1) === join(downloadsDir, name), `revealed ${revealed}`);
  await sleep(200);
  await shot(all, "22b-exported");
  await all.locator("#export").click();
  await until(() => readdirSync(downloadsDir).length === 2, "no second file");
  expect(readFileSync(join(downloadsDir, name), "utf8") === text, "the first file changed");
  await all.close();
  return readdirSync(downloadsDir).join(" ");
});

// A pretend Mac app, which records what the page asks of it.
const macApp = () => {
  window.asked = [];
  window.webkit = { messageHandlers: { learn: { postMessage: (message) => window.asked.push(message) } } };
};

await step("in the Mac app the Learn window can quit", async () => {
  const all = await openCards(macApp);
  await all.locator("#quit").click();
  expect(JSON.stringify(await all.evaluate(() => window.asked)) === '[{"cmd":"quit"}]', "quit not asked");
  await sleep(200);
  await shot(all, "22c-cards-in-app");
  await all.close();
});

await step("in the Mac app the stack asks only for the keyboard, dragging and news", async () => {
  await calm();
  const panel = await context.newPage();
  watch(panel, "app stack");
  await panel.addInitScript(macApp);
  await panel.setViewportSize({ width: 390, height: 330 });
  await panel.goto(`${BASE}/stack`);
  const asked = () => panel.evaluate(() => window.asked.splice(0).map((m) => (m.cmd === "keys" ? `keys ${m.focus}` : m.cmd)).join());
  await sleep(800);
  expect((await asked()) === "keys false", "asked for something at rest");
  expect((await panel.locator("#close, #grip").count()) === 0, "a close button or grip is on the stack");
  await sleep(300);
  await shot(panel, "31-app-stack");
  const resting = await panel.locator("#pile").boundingBox();
  await panel.mouse.move(resting.x + 60, resting.y + 60);
  await panel.mouse.down();
  await panel.mouse.move(resting.x + 20, resting.y + 20, { steps: 4 });
  await panel.mouse.up();
  expect((await asked()) === "drag", "dragging the stack does not move the window");
  expect((await state()).view.kind === "rest", "a drag took a card");
  await panel.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  await sleep(600);
  await shot(panel, "32-app-card");
  expect((await asked()) === "keys true", "no keyboard for the card");
  await calm();
  await sleep(600);
  expect((await asked()) === "keys false", "keyboard kept");
  const { jobId } = await panel.evaluate(() => fetch("/api/capture", { method: "POST", headers: { "x-learn": "1" }, body: JSON.stringify({ url: "https://blog.example/n", highlight: "fresh news", context: "Some fresh news in a sentence long enough to make a card from." }) }).then((r) => r.json()));
  const job = await until(() => panel.evaluate((id) => fetch(`/api/job?id=${id}`, { headers: { "x-learn": "1" } }).then((r) => r.json()).then((j) => j.status === "added" && j), jobId), "no card");
  await sleep(600);
  expect((await asked()) === "", "an unchecked card brought the stack out");
  await panel.evaluate((id) => fetch("/api/accept", { method: "POST", headers: { "x-learn": "1" }, body: JSON.stringify({ id }) }), job.card.id);
  await sleep(800);
  expect((await asked()) === "news", "a card joining the deck was not announced");
  await panel.close();
});

await step("a Chrome page that cannot be read gets a warning on the icon, not a crash", async () => {
  const internal = await context.newPage();
  await internal.goto("chrome://version");
  await internal.bringToFront();
  const badge = await worker.evaluate(async () => {
    await handleCommand("save");
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return chrome.action.getBadgeText({ tabId: tab.id });
  });
  await internal.close();
  expect(badge === "!", `badge "${badge}"`);
});

await step("with the service stopped, the page and the stack say so, then recover", async () => {
  await demo.goto(`${BASE}/demo`);
  await calm();
  offlineExpected = true;
  await server.close();
  await select(demo, "teammate");
  await command("save");
  await toastIs(/isn't running/);
  await until(async () => /has stopped/.test(await visibleText("#floating")), "stack silent");
  await sleep(500);
  await shot(stack, "18-offline");
  server = await serve(fakeAi(300));
  await until(async () => (await stack.locator("#pile:not(.away)").count()) === 1 && !/has stopped/.test(await visibleText("#floating")), "did not recover");
  await sleep(800);
  offlineExpected = false;
});

await step("first run with no cards shows how to start", async () => {
  offlineExpected = true;
  await server.close();
  server = await serve(fakeAi(300), mkdtempSync(join(tmpdir(), "learn-empty-")));
  await until(async () => /No cards yet/.test(await visibleText("#pile")), "no empty message");
  expect(!/⌥S/.test(await visibleText("#pile")), "the resting stack says how to add");
  await sleep(600);
  offlineExpected = false;
  await shot(stack, "19-empty");
  await stack.locator("#pile").click();
  await until(async () => /No cards yet.*press ⌥S/s.test(await visibleText("#floating")), "the card does not say how to start");
});

// The fonts the browser really drew each piece of text with.
async function drawn(page, within) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root: top } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const found = [];
  const all = (node) => (node.nodeType === 3 ? node.nodeValue : [...(node.children ?? []), ...(node.shadowRoots ?? [])].map(all).join(""));
  const walk = async (node, inside) => {
    const classes = node.attributes?.[node.attributes.indexOf("class") + 1] ?? "";
    inside ||= within.some((name) => node.localName === name || (node.attributes?.includes("class") && classes.split(" ").includes(name.slice(1))));
    if (["style", "script", "head"].includes(node.localName)) return;
    const words = (node.children ?? []).filter((child) => child.nodeType === 3).map((child) => child.nodeValue).join("").trim();
    if (inside && words && node.nodeId) {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId: node.nodeId });
      // The browser counts the letters of everything inside the node, so symbols are looked for there too.
      if (fonts.length) found.push({ words, whole: all(node), fonts });
    }
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) await walk(child, inside);
  };
  await walk(top, false);
  await cdp.detach();
  return found;
}
// Every letter is drawn by the Avenir Next that macOS includes. Key symbols it has no shape for may differ.
async function inAvenir(page, within, ...needed) {
  await page.evaluate(() => document.fonts.ready);
  await sleep(250);
  const found = await drawn(page, within);
  for (const { words, whole, fonts } of found) {
    const symbols = (whole.match(/[⌥⌃✕↵⌫▤→]/g) ?? []).length;
    const other = fonts.filter((f) => !(!f.isCustomFont && /^Avenir Next/.test(f.familyName))).reduce((sum, f) => sum + f.glyphCount, 0);
    expect(other <= symbols, `"${words.slice(0, 50)}" drawn with ${fonts.map((f) => `${f.familyName}${f.isCustomFont ? "" : " (system)"} x${f.glyphCount}`)}`);
  }
  for (const words of needed) expect(found.some((f) => f.words.includes(words)), `"${words}" was not looked at, only ${found.map((f) => f.words.slice(0, 20))}`);
  return found.length;
}
const STRICT = "default-src 'none'; style-src 'unsafe-inline'";
const outside = [];
context.on("request", (request) => {
  if (/^https?:/.test(request.url()) && !["127.0.0.1", "localhost"].includes(new URL(request.url()).hostname)) outside.push(request.url());
});
await context.route(`${BASE}/strict`, (route) => route.fulfill({
  contentType: "text/html; charset=utf-8",
  headers: { "content-security-policy": STRICT },
  body: '<!doctype html><title>A strict page</title><body style="font:20px Georgia;margin:60px"><p id="words">Łódź cafés show that a long, noisy result fills the context window and leaves less room.</p>',
}));
// Learn adds no font of its own to a page, and fetches none.
const addedFonts = (page) => page.evaluate(() => document.fonts.size);
const fontRequests = [];
context.on("request", (request) => { if (request.resourceType() === "font" || /\.(woff2?|ttf|otf)(\?|$)/.test(request.url())) fontRequests.push(request.url()); });

await step("on a page with a strict content policy, everything Learn writes there is drawn in Avenir Next, with nothing loaded", async () => {
  await restart(900);
  await calm();
  await demo.setViewportSize({ width: 1200, height: 760 });
  await demo.goto(`${BASE}/strict`);
  // The tab was left on by earlier steps. Off first, to see what an off tab has.
  await worker.evaluate(async (url) => { const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url); await setOn(tab, false); }, demo.url());
  await demo.reload();
  await sleep(700);
  await worker.evaluate(async (url) => { const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url); await setOn(tab, true); }, demo.url());
  let looked = await inAvenir(demo, ["learn-notes"], "Learn is on for this tab.");
  await shot(demo, "40-font-toast");
  await drag(demo.locator("#words"), 330);
  await offeredOne();
  looked += await inAvenir(demo, ["learn-offer"], "Save card");
  await shot(demo, "41-font-buttons");
  await pressSave();
  await demo.locator("learn-notes .card .writer").waitFor();
  looked += await inAvenir(demo, ["learn-notes"], "Writing your card");
  await shot(demo, "42-font-writing");
  await cardReady();
  await sleep(500);
  looked += await inAvenir(demo, ["learn-notes"], "Why does", "Łódź", "Click the words to change them");
  await shot(demo, "44-font-card");
  await pressCheck();
  await until(async () => !(await onPage()), "did not join the deck");
  await staysClear();
  expect((await demo.evaluate(() => getComputedStyle(document.body).fontFamily)) === "Georgia", "the page's own font changed");
  await worker.evaluate(async (url) => { const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url); await setOn(tab, false); }, demo.url());
  expect((await addedFonts(demo)) === 0 && !fontRequests.length, `a font was loaded: ${fontRequests}`);
  const published = JSON.parse(readFileSync(join(root, "extension/manifest.json"), "utf8"));
  expect(!published.web_accessible_resources, "web pages can reach the extension's files");
  return `${looked} pieces of text`;
});

await step("the desktop stack, the All cards page and the demo's instructions are drawn in Avenir Next", async () => {
  await restart(300);
  await calm();
  await until(async () => (await state()).top, "nothing on the stack");
  await sleep(500);
  let looked = await inAvenir(stack, ["body"], (await state()).top.question.slice(0, 20));
  await shot(stack, "46-font-stack");
  await stack.locator("#pile").click();
  await until(async () => (await state()).view.kind === "card", "no card");
  await sleep(600);
  looked += await inAvenir(stack, ["body"], "Show answer", "space");
  await shot(stack, "47-font-stack-card");
  await openEditor();
  await sleep(500);
  looked += await inAvenir(stack, ["body"], "In your own words", "Cancel");
  await shot(stack, "48-font-stack-edit");
  await calm();
  const all = await openCards(macApp);
  looked += await inAvenir(all, ["body"], "Learn", "Export for Anki", "Quit Learn", "Waiting for your check");
  await all.locator("#find").fill("no card says this");
  looked += await inAvenir(all, ["body"], "No card has that word.");
  await all.locator("#find").fill("");
  await shot(all, "49-font-cards");
  await all.close();
  await demo.goto(`${BASE}/demo`);
  looked += await inAvenir(demo, [".try"], "Try it.", "toolbar or extensions menu");
  const article = await drawn(demo, ["article"]);
  expect(article.length > 5 && !article.some((a) => a.fonts.some((f) => /Avenir/.test(f.familyName))), "the article's own text changed");
  await shot(demo, "50-font-demo");
  expect(!outside.length, `asked outside this computer: ${outside}`);
  return `${looked} pieces of text`;
});

await context.close();
await server.close();
for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
const failed = results.filter(([status]) => status === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed, ${errors.length} unexpected page errors`);
if (errors.length) console.log([...new Set(errors)].join("\n"));
process.exit(failed || errors.length ? 1 : 0);
