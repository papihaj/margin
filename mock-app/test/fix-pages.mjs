// Drives the stack page and the sheet in Chromium, one fresh service for each step.
// Needs Playwright, as e2e.mjs does. Pass step numbers to run only those: node test/fix-pages.mjs 4 8
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import { seed } from "./fixtures.mjs";
import { chromium, sleep, expect } from "./browser.mjs";

const realNow = Date.now.bind(Date);
async function until(check, message, timeout = 6000) {
  const end = performance.now() + timeout;
  let last;
  while (performance.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(50);
  }
  throw new Error(`${message} (last: ${JSON.stringify(last)})`);
}

const browser = await chromium.launch({ channel: "chromium", headless: true });
const results = [];
const errors = [];

async function world() {
  const dataDir = seed(mkdtempSync(join(tmpdir(), "learn-fix-pages-")));
  let port = 0;
  let server = null;
  const start = async () => {
    server = await startServer({ port, dataDir, ai: fakeAi(20) });
    port = server.port;
  };
  await start();
  const base = `http://127.0.0.1:${port}`;
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const call = async (path, body) =>
    (await fetch(base + path, { headers: { "x-learn": "1", connection: "close" }, ...(body && { method: "POST", body: JSON.stringify(body) }) })).json();
  const open = async (path, init) => {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    if (init) await page.addInitScript(init);
    await page.goto(base + path);
    await sleep(600);
    return page;
  };
  const saved = () => JSON.parse(readFileSync(join(dataDir, "cards.json"), "utf8"));
  const card = (id) => saved().cards.find((c) => c.id === id);
  const view = async () => (await call("/api/state")).view;
  return {
    dataDir, base, call, open, saved, card, view, start,
    stop: async () => { await server.close(); server = null; },
    close: async () => { await context.close(); await server?.close(); },
  };
}

const only = process.argv.slice(2);
async function step(name, run) {
  if (only.length && !only.includes(name.split(":")[0])) return;
  const w = await world();
  try {
    await run(w);
    results.push(["PASS", name, ""]);
  } catch (error) {
    results.push(["FAIL", name, error.message.split("\n")[0]]);
  } finally {
    Date.now = realNow;
    await w.close();
  }
}

// The sheet lists the newest card first, which is the last of the three samples.
const TOP = "sample-spacing";
const row = (sheet, at = 0) => {
  const article = sheet.locator("#cards article").nth(at);
  return { article, question: article.locator("textarea.question"), answer: article.locator("textarea.answer") };
};
const leave = (page) => page.evaluate(() => document.activeElement.blur());
// Takes a card on the stack and opens its editor.
async function edit(w, stack) {
  await stack.keyboard.press(" ");
  await until(async () => (await w.view()).kind === "card", "no card");
  await sleep(300);
  await w.call("/api/action", { type: "editStart" });
  await until(async () => (await stack.locator(".card.edit textarea").count()) === 2, "no editor");
  await sleep(100);
  return (await w.view()).cardId;
}
const boxes = (stack) => stack.locator(".card.edit textarea").evaluateAll((all) => all.map((box) => box.value));
const footer = (stack) => stack.locator(".card.edit footer").innerText();
const header = (stack) => stack.locator(".card.edit header").innerText();
const stored = (page) => page.evaluate(() => localStorage.length);
async function restart(w) {
  await w.stop();
  await sleep(900);
  await w.start();
}
const press = (stack, name) => stack.locator(".card.edit footer button", { hasText: name }).click();

await step("1: a focused, untouched sheet row follows the card, and typing saves only its own side", async (w) => {
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.click();
  const { question, answer } = w.card(TOP);
  await w.call("/api/cards/update", { id: TOP, question, answer: "Changed on the stack." });
  await until(async () => (await r.answer.inputValue()) === "Changed on the stack.", "the row kept the old words", 3500);
  await r.question.press("End");
  await r.question.pressSequentially("!");
  await until(() => w.card(TOP).question === `${question}!`, "not saved");
  expect(w.card(TOP).answer === "Changed on the stack.", `answer went back to: ${w.card(TOP).answer} (was ${answer})`);
});

await step("1: typing before the row has refreshed still leaves the other side alone", async (w) => {
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.click();
  await w.call("/api/cards/update", { id: TOP, question: w.card(TOP).question, answer: "Changed a moment ago." });
  await r.question.fill("Typed straight away?");
  await leave(sheet);
  await until(() => w.card(TOP).question === "Typed straight away?", "not saved");
  expect(w.card(TOP).answer === "Changed a moment ago.", `answer is ${w.card(TOP).answer}`);
});

await step("1: a trailing space typed before a pause stays while the next word is typed", async (w) => {
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.fill("Why ");
  await sleep(2800);
  await r.question.press("End");
  await r.question.pressSequentially("so?");
  await until(() => w.card(TOP).question === "Why so?", `saved ${w.card(TOP).question}`);
  expect((await r.question.inputValue()) === "Why so?", await r.question.inputValue());
});

await step("1: the sheet's check adds the card without undoing words changed elsewhere", async (w) => {
  await w.stop();
  const data = w.saved();
  data.cards[2].pending = true;
  writeFileSync(join(w.dataDir, "cards.json"), JSON.stringify(data));
  await w.start();
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.fill("My new question?");
  await w.call("/api/cards/update", { id: TOP, question: w.card(TOP).question, answer: "Answer from the page." });
  await r.article.locator(".check").click();
  await until(() => !w.card(TOP).pending, "not checked");
  expect(w.card(TOP).question === "My new question?" && w.card(TOP).answer === "Answer from the page.", JSON.stringify(w.card(TOP)));
});

await step("2: a stack save keeps a sheet edit to the side not touched, even before the stack refreshes", async (w) => {
  const stack = await w.open("/stack");
  for (const wait of [900, 0]) {
    const id = await edit(w, stack);
    await stack.locator(".card.edit textarea").first().fill(`Question from the stack ${wait}`);
    await w.call("/api/cards/update", { id, question: w.card(id).question, answer: `Answer from the sheet ${wait}` });
    await sleep(wait);
    if (wait) expect((await boxes(stack))[1] === `Answer from the sheet ${wait}`, `untouched box shows ${(await boxes(stack))[1]}`);
    await stack.locator(".card.edit textarea").first().press("Enter");
    await until(async () => (await w.view()).kind === "card", "editor did not close");
    expect(w.card(id).question === `Question from the stack ${wait}` && w.card(id).answer === `Answer from the sheet ${wait}`, JSON.stringify([w.card(id).question, w.card(id).answer]));
    await stack.keyboard.press("Escape");
    await until(async () => (await w.view()).kind === "rest", "not at rest");
    await sleep(400);
  }
});

await step("3: words typed over a side that then changes are kept in view and not saved over it", async (w) => {
  const stack = await w.open("/stack");
  const id = await edit(w, stack);
  await stack.locator(".card.edit textarea").nth(1).fill("My answer.");
  await w.call("/api/cards/update", { id, question: w.card(id).question, answer: "Their newer answer." });
  await stack.locator(".card.edit textarea").nth(1).press("Enter");
  await sleep(800);
  expect(w.card(id).answer === "Their newer answer.", `overwritten with ${w.card(id).answer}`);
  expect((await boxes(stack))[1] === "My answer." && /Card changed/.test(await footer(stack)) && /Discard/.test(await footer(stack)), `${await boxes(stack)} | ${await footer(stack)}`);
  expect(/Not saved yet/.test(await header(stack)), await header(stack));
  await press(stack, "See newer");
  expect((await boxes(stack))[1] === "Their newer answer.", `${await boxes(stack)}`);
  await press(stack, "Use my words");
  expect((await boxes(stack))[1] === "My answer.", `${await boxes(stack)}`);
  await press(stack, "Save");
  await until(() => w.card(id).answer === "My answer.", "chosen words not saved");
  await until(async () => (await stack.evaluate(() => localStorage.length)) === 0, "draft kept after saving");
});

// Types over the answer, restarts the service, and waits for the editor to open again by itself.
async function leftBehind(w, stack, words, meanwhile) {
  const id = await edit(w, stack);
  await stack.locator(".card.edit textarea").nth(1).fill(words);
  await w.stop();
  await sleep(900);
  if (meanwhile) {
    const data = w.saved();
    data.cards.find((c) => c.id === id).answer = meanwhile;
    writeFileSync(join(w.dataDir, "cards.json"), JSON.stringify(data));
  }
  await w.start();
  await until(async () => (await w.view()).kind === "edit" && (await w.view()).cardId === id, "editor did not open again", 4000);
  await sleep(500);
  expect((await boxes(stack))[1] === words, `${await boxes(stack)}`);
  expect(/Not saved yet/.test(await header(stack)) && /Discard/.test(await footer(stack)), `${await header(stack)} | ${await footer(stack)}`);
  return id;
}

await step("3: after a restart the typed words open again, and never replace newer words unasked", async (w) => {
  const stack = await w.open("/stack");
  const id = await leftBehind(w, stack, "old half-finished dra", "The good final answer.");
  await stack.locator(".card.edit textarea").nth(1).press("Enter");
  await sleep(800);
  expect(w.card(id).answer === "The good final answer.", `overwritten with ${w.card(id).answer}`);
  await press(stack, "See newer");
  expect((await boxes(stack))[1] === "The good final answer.", `${await boxes(stack)}`);
  await stack.locator(".card.edit textarea").nth(1).click();
  await stack.keyboard.type("typed on top of the newer words");
  await stack.locator(".card.edit textarea").nth(1).press("Enter");
  await sleep(600);
  expect((await boxes(stack))[1] === "The good final answer.", `the newer words can be typed over: ${await boxes(stack)}`);
  expect((await w.view()).kind === "edit" && (await stored(stack)) === 1, "typed words were dropped without a choice");
  await press(stack, "Discard");
  await until(async () => (await w.view()).kind === "rest", "editor did not close");
  await sleep(500);
  expect(w.card(id).answer === "The good final answer." && (await stored(stack)) === 0, `${w.card(id).answer}, ${await stored(stack)} kept`);
  expect(!(await stack.getByRole("button", { name: /Unsaved words/ }).isVisible()), "still offered");
});

await step("3: after a restart the typed words can be saved when the card has not changed", async (w) => {
  const stack = await w.open("/stack");
  const id = await leftBehind(w, stack, "Finished after the restart.");
  expect(w.card(id).answer !== "Finished after the restart.", "saved without being asked");
  await stack.locator(".card.edit textarea").nth(1).press("Enter");
  await until(() => w.card(id).answer === "Finished after the restart.", "not saved");
  await until(async () => (await stored(stack)) === 0, "copy kept after saving");
});

await step("3: Escape sets recovered words aside, and the stack offers them again", async (w) => {
  const stack = await w.open("/stack");
  const id = await leftBehind(w, stack, "Keep me for later.");
  await stack.keyboard.press("Escape");
  await until(async () => (await w.view()).kind === "rest", "editor did not close");
  await sleep(700);
  expect((await w.view()).kind === "rest" && (await stored(stack)) === 1, "opened again at once, or dropped");
  await stack.getByRole("button", { name: /Unsaved words/ }).click({ timeout: 3000 });
  await until(async () => (await w.view()).cardId === id && (await boxes(stack))[1] === "Keep me for later.", "not offered back");
  await stack.reload();
  await sleep(800);
  expect((await boxes(stack))[1] === "Keep me for later.", `after reload ${await boxes(stack)}`);
});

await step("3: closing the stack page mid-edit brings the words back when it opens", async (w) => {
  const first = await w.open("/stack");
  const id = await edit(w, first);
  await first.locator(".card.edit textarea").nth(1).fill("Page closed on me.");
  await first.close();
  const again = await w.open("/stack");
  await until(async () => (await w.view()).cardId === id && (await boxes(again))[1] === "Page closed on me.", "not opened again", 3000);
  expect(/Not saved yet/.test(await header(again)), await header(again));
});

await step("3: Cancel on words just typed gives them up", async (w) => {
  const stack = await w.open("/stack");
  await edit(w, stack);
  await stack.locator(".card.edit textarea").nth(1).fill("Never mind.");
  expect(/In your own words/.test(await header(stack)), await header(stack));
  await stack.keyboard.press("Escape");
  await until(async () => (await w.view()).kind === "card", "editor did not close");
  expect((await stored(stack)) === 0, "kept after cancel");
});

await step("3: words left over that the card already says are dropped quietly", async (w) => {
  const stack = await w.open("/stack");
  await stack.evaluate(([id, sides]) => localStorage.setItem(`learn-typing-${id}`, JSON.stringify({ sides, base: ["a", "b"], mine: null })),
    ["sample-names", [w.card("sample-names").question, w.card("sample-names").answer]]);
  await stack.reload();
  await sleep(1500);
  expect((await w.view()).kind === "rest" && (await stored(stack)) === 0, `${JSON.stringify(await w.view())} ${await stored(stack)}`);
});

await step("3: a save pressed just as the service restarts keeps the typed words", async (w) => {
  const stack = await w.open("/stack");
  await edit(w, stack);
  await stack.locator(".card.edit textarea").nth(1).fill("Do not drop me.");
  // The page has not heard of the restart when Save is pressed.
  await stack.route("**/api/state", () => {});
  await sleep(500);
  await w.stop();
  await w.start();
  await stack.locator(".card.edit textarea").nth(1).press("Enter");
  await sleep(1200);
  const kept = await stack.evaluate(() => Object.values(localStorage).join());
  const written = w.saved().cards.some((c) => c.answer === "Do not drop me.");
  expect(written || kept.includes("Do not drop me."), `typed words are gone: ${kept}`);
});

await step("3: a draft saved by the earlier version does not replace the card", async (w) => {
  const stack = await w.open("/stack");
  await stack.evaluate(() => ["sample-names", "sample-subagent", "sample-spacing"].forEach((id) => localStorage.setItem(`learn-typing-${id}`, JSON.stringify(["Old words?", "Old answer."]))));
  const id = await edit(w, stack);
  const before = w.card(id).question;
  await stack.locator(".card.edit textarea").first().press("Enter");
  await sleep(800);
  expect(w.card(id).question === before, `overwritten with ${w.card(id).question}`);
  expect((await boxes(stack))[0] === "Old words?", `${await boxes(stack)}`);
});

await step("4: a sheet edit made while the service is down is marked, then saved when it returns", async (w) => {
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await w.stop();
  await r.question.fill("Typed while it was down?");
  await leave(sheet);
  await sleep(4500);
  expect(/not saved/i.test(await r.article.innerText()), `the row looks saved: ${await r.article.innerText()}`);
  await w.start();
  await until(() => w.card(TOP).question === "Typed while it was down?", "never saved", 7000);
  await until(async () => !/not saved/i.test(await r.article.innerText()), "still marked");
});

const choice = (r, name) => r.article.getByRole("button", { name, exact: true });
async function offlineEdit(w, words) {
  const sheet = await w.open("/cards");
  await w.stop();
  await row(sheet).question.fill(words);
  await leave(sheet);
  await sleep(600);
  return sheet;
}

await step("4: an offline sheet edit never replaces words that changed meanwhile", async (w) => {
  const sheet = await offlineEdit(w, "Older offline words?");
  const r = row(sheet);
  const data = w.saved();
  data.cards[2].question = "Newer words?";
  writeFileSync(join(w.dataDir, "cards.json"), JSON.stringify(data));
  await w.start();
  await sleep(4500);
  expect(w.card(TOP).question === "Newer words?", `overwritten with ${w.card(TOP).question}`);
  expect((await r.question.inputValue()) === "Older offline words?" && /Changed elsewhere/.test(await r.article.innerText()), await r.article.innerText());
  await sheet.goto("about:blank");
  await sleep(500);
  expect(w.card(TOP).question === "Newer words?", `leaving overwrote it with ${w.card(TOP).question}`);
  await sheet.goto(`${w.base}/cards`);
  await sleep(900);
  expect((await r.question.inputValue()) === "Older offline words?", "typed words lost");
  await choice(r, "See newer words").click();
  expect((await r.question.inputValue()) === "Newer words?", await r.question.inputValue());
  await sleep(2600);
  expect((await stored(sheet)) === 1 && w.card(TOP).question === "Newer words?", "typed words dropped, or saved unasked");
  expect(await r.question.evaluate((box) => box.readOnly), "the newer words can be typed over");
  await choice(r, "Use my words").click();
  await until(() => w.card(TOP).question === "Older offline words?", "chosen words not saved");
  await until(async () => (await stored(sheet)) === 0, "copy kept after saving");
});

await step("4: words typed while the service is down come back after closing the sheet, for the reader to save", async (w) => {
  const sheet = await offlineEdit(w, "Closed before it came back?");
  const before = w.saved().cards[2].question;
  await sheet.goto("about:blank");
  await w.start();
  await sheet.goto(`${w.base}/cards`);
  const r = row(sheet);
  await sleep(900);
  expect((await r.question.inputValue()) === "Closed before it came back?" && /Not saved yet/.test(await r.article.innerText()), await r.article.innerText());
  await r.question.click();
  await leave(sheet);
  await sleep(2600);
  expect(w.card(TOP).question === before, "saved without being asked");
  await choice(r, "Save").click();
  await until(() => w.card(TOP).question === "Closed before it came back?", "not saved");
  await until(async () => (await stored(sheet)) === 0 && !/Not saved/.test(await r.article.innerText()), "copy or mark left behind");
});

await step("4: Discard on recovered words shows the card's own and removes the copy", async (w) => {
  const sheet = await offlineEdit(w, "Throw me away?");
  const before = w.saved().cards[2].question;
  await sheet.goto("about:blank");
  await w.start();
  await sheet.goto(`${w.base}/cards`);
  const r = row(sheet);
  await choice(r, "Discard").click({ timeout: 3000 });
  await sleep(2600);
  expect(w.card(TOP).question === before && (await r.question.inputValue()) === before && (await stored(sheet)) === 0, `${w.card(TOP).question} | ${await r.question.inputValue()}`);
  expect(!/Not saved/.test(await r.article.innerText()), "mark stayed");
});

await step("4: Discard while the service is down stops the retry", async (w) => {
  const sheet = await offlineEdit(w, "Changed my mind?");
  const before = w.saved().cards[2].question;
  const r = row(sheet);
  await choice(r, "Discard").click({ timeout: 3000 });
  await w.start();
  await sleep(4500);
  expect(w.card(TOP).question === before && (await r.question.inputValue()) === before && (await stored(sheet)) === 0, w.card(TOP).question);
});

await step("4: Escape keeps words that clashed, and Discard gives them up", async (w) => {
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.click();
  await r.question.fill("Half typed?");
  await w.call("/api/cards/update", { id: TOP, question: "Changed meanwhile?", answer: w.card(TOP).answer });
  await sleep(2600);
  await r.question.press("Escape");
  await sleep(900);
  expect(w.card(TOP).question === "Changed meanwhile?" && (await r.question.inputValue()) === "Half typed?", `${w.card(TOP).question} | ${await r.question.inputValue()}`);
  await choice(r, "Discard").click();
  await sleep(600);
  expect(w.card(TOP).question === "Changed meanwhile?" && (await r.question.inputValue()) === "Changed meanwhile?" && (await stored(sheet)) === 0, await r.question.inputValue());
  expect(!/Changed elsewhere/.test(await r.article.innerText()), "note stayed");
});

await step("5: Enter on the focused Cancel button cancels", async (w) => {
  const stack = await w.open("/stack");
  const id = await edit(w, stack);
  const before = w.card(id).question;
  await stack.locator(".card.edit textarea").first().fill("UNWANTED half typed words");
  await stack.locator(".card.edit footer button", { hasText: "Cancel" }).focus();
  await stack.keyboard.press("Enter");
  await until(async () => (await w.view()).kind === "card", "editor still open");
  expect(w.card(id).question === before, `saved ${w.card(id).question}`);
});

const composing = (page, key, extra) =>
  page.evaluate(([key, extra]) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra })), [key, extra]);

await step("5: Enter and Escape during input method composition do nothing", async (w) => {
  const stack = await w.open("/stack");
  const id = await edit(w, stack);
  const before = w.card(id).question;
  await stack.locator(".card.edit textarea").first().fill("にほん");
  for (const [key, extra] of [["Enter", { isComposing: true }], ["Enter", { keyCode: 229 }], ["Escape", { isComposing: true }], ["Escape", { keyCode: 229 }]]) {
    await composing(stack, key, extra);
    await sleep(500);
    expect((await w.view()).kind === "edit" && w.card(id).question === before, `stack acted on ${key} ${JSON.stringify(extra)}`);
  }
  const sheet = await w.open("/cards");
  const r = row(sheet);
  await r.question.click();
  await r.question.fill("にほん");
  for (const [key, extra] of [["Enter", { isComposing: true }], ["Enter", { keyCode: 229 }], ["Escape", { isComposing: true }], ["Escape", { keyCode: 229 }]]) {
    await composing(sheet, key, extra);
    const kept = await r.question.evaluate((box) => document.activeElement === box && box.value === "にほん");
    expect(kept, `sheet acted on ${key} ${JSON.stringify(extra)}`);
  }
});

await step("6: each delete on the sheet can be undone", async (w) => {
  const sheet = await w.open("/cards");
  for (let i = 0; i < 2; i++) {
    await row(sheet).article.locator(".delete").click();
    await until(() => w.saved().cards.length === 2 - i, "not deleted");
    await sleep(200);
  }
  await sheet.locator("#undo button").click();
  await until(() => w.saved().cards.length === 2, "first undo failed");
  await sheet.locator("#undo button").click({ timeout: 2000 });
  await until(() => w.saved().cards.length === 3, "second undo failed");
  await until(async () => !(await sheet.locator("#undo").isVisible()), "undo still offered");
});

const heights = (sheet) => sheet.locator("#cards textarea").evaluateAll((all) => all.map((box) => Math.round(box.getBoundingClientRect().height)));

await step("7: rows keep their height after searching and resizing", async (w) => {
  const sheet = await w.open("/cards");
  await sheet.locator("#find").fill("subagent");
  await sheet.setViewportSize({ width: 800, height: 700 });
  await sleep(300);
  await sheet.locator("#find").fill("");
  await sleep(300);
  expect((await heights(sheet)).every((h) => h >= 28), `${await heights(sheet)}`);
});

await step("7: a row changed while hidden by search is the right height when shown", async (w) => {
  const sheet = await w.open("/cards");
  await sheet.locator("#find").fill("subagent");
  await w.call("/api/cards/update", { id: "sample-names", question: w.card("sample-names").question, answer: "Changed while hidden. ".repeat(12).trim() });
  await sleep(2600);
  await sheet.locator("#find").fill("");
  await sleep(300);
  const fits = await sheet.locator("#cards textarea").evaluateAll((all) => all.map((box) => [box.clientHeight, box.scrollHeight]));
  expect(fits.every(([shown, full]) => shown >= 28 && full <= shown + 2), JSON.stringify(fits));
});

await step("8: a single click takes or flips at once, and two separate slow clicks do not edit", async (w) => {
  const stack = await w.open("/stack");
  let began = performance.now();
  await stack.locator("#pile").click();
  await until(async () => (await w.view()).kind === "card", "no card");
  expect(performance.now() - began < 600, `taking took ${Math.round(performance.now() - began)}ms`);
  await sleep(600);
  began = performance.now();
  await stack.locator("#floating .face.front .words").click();
  await until(async () => (await w.view()).face === "back", "no flip");
  const took = performance.now() - began;
  expect(took < 600, `flip took ${Math.round(took)}ms`);
  await sleep(700);
  await stack.locator("#floating .face.back .words").click();
  await sleep(900);
  expect((await w.view()).kind === "card" && (await w.view()).face === "front", JSON.stringify(await w.view()));
});

await step("8: neither a double click nor the e key opens the editor", async (w) => {
  const stack = await w.open("/stack");
  const stays = async (what) => {
    await sleep(700);
    expect((await w.view()).kind === "card" && (await stack.locator("textarea").count()) === 0, `${what}: ${JSON.stringify(await w.view())}`);
  };
  await stack.locator("#pile").dblclick();
  await stays("double click on the stack");
  await stack.locator("#floating .card").dblclick();
  await stays("double click on the card");
  await stack.keyboard.press("e");
  await stays("e");
});

async function showAnswer(w, stack) {
  await stack.keyboard.press(" ");
  await until(async () => (await w.view()).kind === "card", "no card");
  await sleep(600);
  const id = (await w.view()).cardId;
  await stack.keyboard.press(" ");
  await stack.waitForFunction(() => document.querySelector(".card .face.back")?.inert === false);
  return { id, shown: performance.now() };
}

await step("9: space on the answer is ignored just after it shows, and later counts as Got it", async (w) => {
  const stack = await w.open("/stack");
  for (const gap of [0, 100]) {
    const { id, shown } = await showAnswer(w, stack);
    const before = JSON.stringify(w.card(id).schedule);
    await sleep(gap);
    await stack.keyboard.press(" ");
    expect(performance.now() - shown < 230, `the press came too late to test, ${Math.round(performance.now() - shown)}ms`);
    await sleep(600);
    expect((await w.view()).cardId === id && JSON.stringify(w.card(id).schedule) === before, `rated ${gap}ms after the answer`);
    await stack.keyboard.press(" ");
    await until(async () => (await w.view()).cardId !== id, "a later space did not rate");
    expect(w.card(id).schedule.reps === 1 && w.card(id).schedule.intervalDays === 1, JSON.stringify(w.card(id).schedule));
    expect(w.card(id).schedule.lapses === 0, "space counted as Again");
    await stack.keyboard.press("Escape");
    await sleep(600);
  }
});

const ratings = [
  ["the 1 key", "bad", (stack) => stack.keyboard.press("1")],
  ["the 2 key", "good", (stack) => stack.keyboard.press("2")],
  ["a click on Again", "bad", (stack) => stack.locator(".card .back button", { hasText: "Again" }).dispatchEvent("click")],
  ["a click on Got it", "good", (stack) => stack.locator(".card .back button", { hasText: "Got it" }).dispatchEvent("click")],
];
for (const [how, rating, rate] of ratings) {
  await step(`9: ${how} rates as soon as the answer shows`, async (w) => {
    const stack = await w.open("/stack");
    const { id, shown } = await showAnswer(w, stack);
    await rate(stack);
    expect(performance.now() - shown < 230, `the press came too late to test, ${Math.round(performance.now() - shown)}ms`);
    await until(async () => (await w.view()).cardId !== id, "not rated", 2000);
    const { reps, lapses, intervalDays } = w.card(id).schedule;
    expect(rating === "good" ? reps === 1 && intervalDays === 1 && lapses === 0 : reps === 0 && lapses === 1, JSON.stringify(w.card(id).schedule));
  });
}

await step("11: a sheet save while the stack editor is open leaves the cursor where it is", async (w) => {
  const stack = await w.open("/stack");
  const id = await edit(w, stack);
  const answer = stack.locator(".card.edit textarea").nth(1);
  await answer.click();
  await answer.evaluate((box) => { box.setSelectionRange(5, 5); window.held = box; });
  await w.call("/api/cards/update", { id, question: "Changed under the editor?", answer: w.card(id).answer });
  await sleep(900);
  const now = await stack.evaluate(() => [document.activeElement === window.held, document.activeElement.selectionStart]);
  expect(now[0] && now[1] === 5, `same box ${now[0]}, cursor at ${now[1]}`);
  expect((await boxes(stack))[0] === "Changed under the editor?", `${await boxes(stack)}`);
});

const macApp = () => {
  window.asked = [];
  window.webkit = { messageHandlers: { learn: { postMessage: (message) => window.asked.push(message.cmd) } } };
};
// Leaves one card due, rates it bad, and waits for the message that ends the round.
async function finishRound(w, stack) {
  await w.stop();
  const data = w.saved();
  data.cards = data.cards.slice(0, 1);
  writeFileSync(join(w.dataDir, "cards.json"), JSON.stringify(data));
  await w.start();
  await sleep(900);
  await stack.keyboard.press(" ");
  await until(async () => (await w.view()).kind === "card", "no card");
  await sleep(400);
  await stack.keyboard.press(" ");
  await sleep(900);
  await stack.keyboard.press("1");
  await until(async () => (await w.view()).kind === "notice", "no message");
  await sleep(600);
  await stack.evaluate(() => window.asked.splice(0));
}
const asked = (stack) => stack.evaluate(() => window.asked.splice(0).filter((cmd) => cmd !== "keys"));
const later = (ms) => (Date.now = () => realNow() + ms);

await step("14: a message that times out leaves the stack on screen", async (w) => {
  const stack = await w.open("/stack", macApp);
  await finishRound(w, stack);
  later(21_000);
  await until(async () => (await w.view()).kind === "rest", "did not time out");
  await sleep(700);
  expect(!(await asked(stack)).includes("done"), "the stack was put away");
});

for (const [how, close] of [
  ["a click", (stack) => stack.locator("#floating .words").click()],
  ["Escape", (stack) => stack.keyboard.press("Escape")],
  ["the Close button", (stack) => stack.locator("#floating button", { hasText: "Close" }).click()],
]) {
  await step(`14: a message closed with ${how} leaves the stack on screen, and a due card is still announced`, async (w) => {
    const stack = await w.open("/stack", macApp);
    await finishRound(w, stack);
    await close(stack);
    await until(async () => (await w.view()).kind === "rest", "not closed");
    await sleep(700);
    const first = await asked(stack);
    expect(!first.length, `asked ${first}`);
    later(11 * 60_000);
    await until(async () => (await asked(stack)).includes("news"), "a due card did not bring the stack back", 2000);
  });
}

await step("font: long text is shrunk only as far as it needs, with reduced motion too", async (w) => {
  await w.stop();
  const data = w.saved();
  data.cards = data.cards.slice(0, 1);
  data.cards[0].question = "Why does a long question about tool design still need to fit the card? ".repeat(3).slice(0, 200);
  writeFileSync(join(w.dataDir, "cards.json"), JSON.stringify(data));
  await w.start();
  const sizes = [];
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const stack = await w.open("/stack");
    await stack.emulateMedia({ reducedMotion });
    await w.call("/api/action", { type: "dismiss" });
    await sleep(600);
    await w.call("/api/action", { type: "take" });
    await sleep(900);
    sizes.push(await stack.locator("#floating .front .words").evaluate((e) => [getComputedStyle(e).fontSize, e.scrollHeight <= e.clientHeight, getComputedStyle(e).lineHeight === getComputedStyle(e.closest(".face")).getPropertyValue("--line")]));
    await stack.close();
  }
  expect(sizes[0].join() === sizes[1].join() && sizes[1][1] && sizes[1][2], JSON.stringify(sizes));
});

await browser.close();
for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
const failed = results.filter(([status]) => status === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed, ${errors.length} unexpected page errors`);
if (errors.length) console.log([...new Set(errors)].join("\n"));
process.exit(failed || errors.length ? 1 : 0);
