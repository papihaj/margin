// The card: putting them away, the keyboard, small windows, the blank card, and what is left behind.
// Needs Playwright, like e2e.mjs. Screenshots go to test-output/.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  article, click, command, drag, expect, learnElements, listeners, offered, reachable, ready, retype, rig, root, scripts, select, sleep, ui, until,
} from "./fix-ext-rig.mjs";

const shots = join(root, "test-output");
mkdirSync(shots, { recursive: true });
const r = await rig(4811);
r.front.page("/a", article());
r.front.page("/keys", article(`<input id="field" style="position:fixed;right:10px;top:10px">`));
r.front.page("/private", article(`<input type="password" id="secret" value="hunter2secret"><iframe id="frame" srcdoc="<p>inside the frame</p>"></iframe>`));
const gone = async (page) => !(await ui(page)).card;
// Each save needs words that have no card yet.
let run = 0;
const dragFresh = async (page) => {
  await page.evaluate((n) => { two.textContent = `Run ${n}: names carry the choice between tools that sound alike.`; }, ++run);
  await drag(page, "#two", 220);
};
const saveByButton = async (page) => {
  await dragFresh(page);
  await page.locator("learn-offer button", { hasText: "Save card" }).click();
};

await r.step("D: the close control puts the card away and leaves it waiting", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await page.screenshot({ path: join(shots, "fix-ext-card.png") });
  await page.locator("learn-notes .card [aria-label='Put this card away']").click({ timeout: 1500 });
  await until(() => gone(page), "card stayed", 2000);
  expect(r.card(id).pending, "not waiting");
  await until(async () => !(await ui(page)).deck, "deck stayed", 3000);
});

await r.step("D: Escape leaves the words first, then puts the card away", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await page.locator("learn-notes .card .answer").click();
  await page.keyboard.press("Escape");
  expect((await ui(page)).card === "ready", "the first Escape closed it while typing");
  await page.keyboard.press("Escape");
  await until(() => gone(page), "card stayed", 2000);
  expect(r.card(id).pending, "not waiting");
});

await r.step("D: a card still being written can be put away", async () => {
  const page = await r.fresh();
  r.delay = 4000;
  await saveByButton(page);
  await until(async () => (await ui(page)).card === "writing", "no card being written");
  await page.keyboard.press("Escape");
  await sleep(5000);
  expect((await gone(page)) && !(await ui(page)).deck, JSON.stringify(await ui(page)));
});

await r.step("E: Enter right after Save card adds the card", async () => {
  const page = await r.fresh();
  const count = r.cards().length;
  await saveByButton(page);
  await ready(page);
  await sleep(450);
  await page.keyboard.press("Enter");
  await until(() => r.cards().length === count + 1 && !r.cards().at(-1).pending, "not added", 3000);
});

await r.step("E: Enter is left alone once the reader has clicked or typed elsewhere", async () => {
  const page = await r.fresh("/keys");
  r.delay = 1500;
  const count = r.cards().length;
  await saveByButton(page);
  await sleep(300);
  await page.locator("#field").click();
  await ready(page);
  await sleep(450);
  expect((await page.evaluate(() => document.activeElement.id)) === "field", "the card took the focus");
  await page.keyboard.press("Enter");
  await page.evaluate(() => field.blur());
  await page.keyboard.press("Enter");
  await sleep(800);
  expect(r.cards().length === count + 1 && r.cards().at(-1).pending, "added although the reader had moved on");
});

await r.step("F: a click on the card's bare parts keeps the keyboard", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  for (const part of [".card header", ".card footer small"]) {
    await page.locator(`learn-notes ${part}`).click({ position: { x: 20, y: 5 } });
    await page.keyboard.press("Space");
    await page.keyboard.press("PageDown");
    await sleep(400);
    expect((await page.evaluate(() => scrollY)) === 0, `after clicking ${part} the page scrolled`);
  }
  await page.keyboard.press("Enter");
  await until(() => !r.card(id).pending, "Enter did not add the card", 3000);
});

await r.step("F: Escape after a click on the card's bare parts puts it away", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await page.locator("learn-notes .card header").click({ position: { x: 20, y: 5 } });
  await page.keyboard.press("Escape");
  await until(() => gone(page), "Escape did not close the card", 2000);
  expect(r.card(id).pending, "not waiting");
});

for (const [width, height] of [[1000, 380], [600, 300], [320, 500], [320, 200]]) {
  await r.step(`I: the check stays on screen with a long card at ${width}x${height}`, async () => {
    const page = await r.fresh("/a", { width, height });
    await r.saveCard(page);
    await retype(page, "answer", "word ".repeat(59).trim());
    await retype(page, "question", "question ".repeat(22).trim());
    await sleep(300);
    expect((await reachable(page, "learn-notes", ".card footer button")) === "yes", `check ${await reachable(page, "learn-notes", ".card footer button")}`);
    expect((await reachable(page, "learn-notes", ".card .shut")) === "yes", `close ${await reachable(page, "learn-notes", ".card .shut")}`);
    const box = await page.evaluate(() => {
      const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
      const sides = card.querySelector(".sides");
      return { ...card.getBoundingClientRect().toJSON(), scrolls: sides?.scrollHeight > sides?.clientHeight };
    });
    await page.screenshot({ path: join(shots, `fix-ext-small-${width}x${height}.png`) });
    expect(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height, JSON.stringify(box));
    return `card ${Math.round(box.width)}x${Math.round(box.height)}, words scroll: ${box.scrolls}`;
  });
}

await r.step("I: the check stays on screen after an over-long paste and after the window shrinks", async () => {
  const page = await r.fresh();
  await r.saveCard(page, "#three");
  await page.locator("learn-notes .card .answer").click();
  await page.keyboard.insertText("pasted words ".repeat(200));
  await sleep(300);
  expect((await reachable(page, "learn-notes", ".card footer button")) === "yes", `paste: ${await reachable(page, "learn-notes", ".card footer button")}`);
  await page.screenshot({ path: join(shots, "fix-ext-overlimit.png") });
  await page.setViewportSize({ width: 500, height: 200 });
  await sleep(300);
  expect((await reachable(page, "learn-notes", ".card footer button")) === "yes", `resize: ${await reachable(page, "learn-notes", ".card footer button")}`);
});

await r.step("K: the buttons leave when the shortcut or right-click item brings up something of Learn", async () => {
  const page = await r.fresh();
  await dragFresh(page);
  expect(await offered(page), "no buttons to begin with");
  await command(r.worker, page, "save");
  await sleep(1500);
  await page.keyboard.press("Shift");
  await sleep(150);
  expect(!(await offered(page)), "buttons still showing");
});

for (const when of ["written", "shown"]) {
  await r.step(`L: a second save while a card is ${when}, then putting it away, leaves no deck behind`, async () => {
    const page = await r.fresh();
    if (when === "written") {
      r.delay = 3000;
      await select(page, "#one", "context window");
      await command(r.worker, page, "save");
      await sleep(1200);
    } else await r.saveCard(page);
    await select(page, "#two", "names carry");
    await command(r.worker, page, "save");
    await sleep(300);
    expect((await ui(page)).cards === 1, `${(await ui(page)).cards} cards`);
    await page.locator("learn-notes .card .shut").click();
    await sleep(9000);
    expect(!(await ui(page)).deck && !(await ui(page)).card, JSON.stringify(await ui(page)));
  });
}

await r.step("S: off and on while a card from Save card is written shows it again", async () => {
  const page = await r.fresh();
  r.delay = 2500;
  await saveByButton(page);
  await until(async () => (await ui(page)).card === "writing", "no card being written");
  await click(r.worker, page);
  await sleep(300);
  expect(await gone(page), "an off tab kept the card");
  await click(r.worker, page);
  await ready(page, 8000);
  expect((await ui(page)).cards === 1, `${(await ui(page)).cards} cards`);
  await click(r.worker, page);
  await click(r.worker, page);
  await sleep(1500);
  expect(await gone(page), "a card already shown came back after another off and on");
});

await r.step("S: off and on while the save is still being asked for shows the card", async () => {
  const page = await r.fresh();
  r.front.slow.set("/api/capture", 1500);
  await saveByButton(page);
  await sleep(300);
  await click(r.worker, page);
  await click(r.worker, page);
  await ready(page, 8000);
});

const clean = async (page) => ({ scripts: await scripts(r.worker, page), elements: await learnElements(page), listeners: (await listeners(r.context, page)).length });
const left = (state) => !state.scripts && !state.elements && !state.listeners;
for (const [how, finish] of [
  ["added", (page) => page.locator("learn-notes .card footer button").click()],
  ["put away", (page) => page.locator("learn-notes .card [aria-label='Put this card away']").click({ timeout: 1500 })],
  ["put away after typing", async (page) => {
    await page.locator("learn-notes .card .answer").click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.type(" typed");
    await page.locator("learn-notes .card .shut").click();
  }],
]) {
  await r.step(`T: an off tab is left as it was once the shortcut's card is ${how}`, async () => {
    const page = await r.open("/a");
    const { id } = await r.saveCard(page);
    expect((await scripts(r.worker, page)) === "__learn", "no script while the card shows");
    await finish(page);
    await until(async () => left(await clean(page)), "left behind", 10_000).catch(async (error) => { throw new Error(`${error.message.split(" (")[0]} ${JSON.stringify(await clean(page))}`); });
    if (how === "put away after typing") expect(r.card(id).answer.endsWith("typed"), r.card(id).answer);
    // The next shortcut starts afresh.
    await r.saveCard(page, "#two");
  });
}

await r.step("T: an off tab is cleared after a note, too", async () => {
  const page = await r.open("/private");
  await page.locator("#secret").focus();
  await command(r.worker, page, "save");
  await until(async () => /private fields/.test((await ui(page)).toast), "no note");
  await until(async () => left(await clean(page)), "left behind", 8000);
});

await r.step("T: an on tab keeps its scripts when nothing is showing", async () => {
  const page = await r.fresh();
  await sleep(5500);
  expect((await scripts(r.worker, page)) === "__learn,__learnOffer", await scripts(r.worker, page));
  await drag(page, "#two", 220);
  expect(await offered(page), "no buttons");
});

await r.step("U: a stuck service is reported within seconds of Save", async () => {
  const page = await r.fresh();
  r.front.slow.set("/api/capture", Infinity);
  await sleep(4800);
  const started = Date.now();
  await saveByButton(page);
  await until(async () => /isn't answering/.test((await ui(page)).toast), "nothing said", 9000);
  return `${((Date.now() - started) / 1000).toFixed(1)}s`;
});

const watchForDeck = (page) =>
  page.evaluate(() => {
    const root = document.querySelector("learn-notes").shadowRoot;
    window.decks = 0;
    const look = () => { window.decks += root.querySelectorAll(".deck").length; };
    new MutationObserver(look).observe(root, { childList: true, subtree: true });
    look();
  });

await r.step("V: the pencil writes while the card is written, then the checked card flies to the bottom right, fades and goes, with no deck", async () => {
  const page = await r.fresh();
  r.delay = 2000;
  const count = r.cards().length;
  await saveByButton(page);
  await page.locator("learn-notes .card .writer[role=status]").waitFor({ timeout: 3000 });
  await watchForDeck(page);
  const writing = await page.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    const writer = card.querySelector(".writer[role=status]");
    const pencil = writer.querySelector("svg .pencil");
    return { text: writer.textContent, words: writer.querySelectorAll("svg path.word").length, pencil: Boolean(pencil), moving: pencil?.getAnimations().length ?? 0, width: card.offsetWidth, height: card.offsetHeight };
  });
  expect(writing.text === "Writing your card" && writing.words > 1 && writing.pencil && writing.moving > 0, JSON.stringify(writing));
  expect(writing.width >= 272 && writing.height >= 179, `card being written ${writing.width}x${writing.height}`);
  await ready(page);
  await sleep(500);
  const shown = await page.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    return { writers: card.querySelectorAll(".writer").length, width: card.offsetWidth, height: card.offsetHeight };
  });
  expect(!shown.writers && shown.width >= 272 && shown.height >= 179, JSON.stringify(shown));
  await page.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    window.flight = [];
    const read = () => {
      if (!card.isConnected) return;
      const box = card.getBoundingClientRect();
      window.flight.push({ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), opacity: Number(getComputedStyle(card).opacity) });
      requestAnimationFrame(read);
    };
    read();
  });
  await page.locator("learn-notes .card footer button").click();
  await until(() => gone(page), "the checked card stayed", 3000);
  const flight = await page.evaluate(() => window.flight);
  const [from, to] = [flight[0], flight.at(-1)];
  expect(from.opacity === 1 && to.opacity < 0.5 && to.x > from.x + 150 && to.y > from.y + 150, `from ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
  expect(r.cards().length === count + 1 && !r.cards().at(-1).pending, "not added");
  await sleep(1000);
  expect((await page.evaluate(() => window.decks)) === 0 && !(await ui(page)).deck, "a deck showed on the page");
  return `centre ${from.x},${from.y} to ${to.x},${to.y}, opacity ${to.opacity.toFixed(2)}`;
});

const own = (page) =>
  page.evaluate(() => {
    const root = document.querySelector("learn-notes")?.shadowRoot;
    const card = root?.querySelector(".card");
    if (!card) return null;
    return {
      fields: [...card.querySelectorAll("[role=textbox]")].map((field) => `${field.ariaLabel}=${field.innerText.trim()}`).join("|"),
      focused: root.activeElement?.ariaLabel ?? "",
      disabled: card.querySelector(".check")?.ariaDisabled,
      hint: card.querySelector("footer small")?.textContent ?? "",
      toast: root.querySelector(".toast")?.textContent ?? "",
      width: card.offsetWidth,
      height: card.offsetHeight,
    };
  });
const EMPTY = "Question=|Answer=";
const blank = async (page) => {
  await command(r.worker, page, "save");
  await page.locator("learn-notes .card .question").waitFor({ timeout: 4000 });
  await sleep(400);
  return own(page);
};
const write = async (page, question, answer) => {
  await page.locator("learn-notes .card .question").click();
  await page.keyboard.type(question);
  await page.keyboard.press("Tab");
  await page.keyboard.type(answer);
};
const putAway = async (page) => {
  await page.locator("learn-notes .card .shut").click();
  await until(() => gone(page), "the blank card stayed", 2000);
};
const keptOwn = () => r.worker.evaluate(async () => (await chrome.storage.local.get("own")).own ?? null);

await r.step("W: save with nothing highlighted opens a blank card, and Tab and Enter add it without Claude", async () => {
  const page = await r.fresh();
  const count = r.cards().length;
  const drafts = r.drafts;
  r.front.asked.length = 0;
  await page.evaluate(() => { window.heard = []; document.addEventListener("keydown", (event) => window.heard.push(event.key)); });
  const opened = await blank(page);
  expect(opened.fields === EMPTY && opened.focused === "Question" && opened.disabled === "true" && !opened.toast, JSON.stringify(opened));
  expect(opened.width >= 272 && opened.height >= 179, `blank card ${opened.width}x${opened.height}`);
  expect(r.cards().length === count, "a card was made before anything was typed");
  await page.screenshot({ path: join(shots, "fix-ext-blank-card.png") });
  await page.keyboard.type("What is a blank card?");
  await page.keyboard.press("Tab");
  expect((await own(page)).focused === "Answer", `Tab went to "${(await own(page)).focused}"`);
  await page.keyboard.type("A card in your own words.");
  expect((await own(page)).disabled === "false", "the check is still off");
  await page.keyboard.press("Enter");
  await until(() => r.cards().length === count + 1, "not added", 3000);
  await until(() => gone(page), "the added card stayed", 3000);
  const made = r.cards().at(-1);
  expect(made.question === "What is a blank card?" && made.answer === "A card in your own words." && !made.pending, JSON.stringify(made));
  expect(made.source.url === `${r.base}/a` && made.source.title === "Article" && made.source.highlight === "", JSON.stringify(made.source));
  expect(r.drafts === drafts && r.front.asked.includes("/api/new") && !r.front.asked.includes("/api/capture"), `drafts ${r.drafts - drafts}, asked ${r.front.asked}`);
  expect((await page.evaluate(() => window.heard.join())) === "", `the page heard ${await page.evaluate(() => window.heard.join())}`);
  expect(!(await ui(page)).deck, "a deck showed on the page");
  expect((await blank(page)).fields === EMPTY, "the added words came back");
});

await r.step("W: the green check adds a blank card, and nothing is added while a side is empty or too long", async () => {
  const page = await r.fresh();
  const count = r.cards().length;
  await blank(page);
  await page.keyboard.press("Enter");
  expect((await own(page)).hint === "The question is empty.", (await own(page)).hint);
  await page.keyboard.type("Why check by hand?");
  await page.keyboard.press("Enter");
  expect((await own(page)).hint === "The answer is empty.", (await own(page)).hint);
  await page.locator("learn-notes .card .check").click({ force: true });
  await page.locator("learn-notes .card .answer").click();
  await page.keyboard.insertText("a".repeat(301));
  expect((await own(page)).hint === "Shorten the answer by 1." && (await own(page)).disabled === "true", JSON.stringify(await own(page)));
  await page.keyboard.press("Enter");
  await sleep(700);
  expect(r.cards().length === count, "added although it did not fit");
  await page.keyboard.press("Backspace");
  expect((await own(page)).disabled === "false", JSON.stringify(await own(page)));
  await page.locator("learn-notes .card .check").click();
  await until(() => r.cards().length === count + 1, "not added", 3000);
  expect(r.cards().at(-1).answer === "a".repeat(300) && !r.cards().at(-1).pending, JSON.stringify(r.cards().at(-1)));
  await until(() => gone(page), "the added card stayed", 3000);
});

await r.step("W: unfinished words on a blank card come back after Escape, a reload, a closed tab and on another page", async () => {
  let page = await r.fresh();
  const count = r.cards().length;
  await blank(page);
  await write(page, "Half a question", "half an answer");
  const typed = "Question=Half a question|Answer=half an answer";
  await page.keyboard.press("Escape");
  expect((await own(page))?.fields === typed, "the first Escape closed it while typing");
  await page.keyboard.press("Escape");
  await until(() => gone(page), "Escape did not close the blank card", 2000);
  expect((await blank(page)).fields === typed, `after Escape: ${(await own(page)).fields}`);
  await page.reload();
  await sleep(800);
  expect(!(await own(page)), "the blank card came back by itself");
  expect((await blank(page)).fields === typed, `after a reload: ${(await own(page)).fields}`);
  await page.close();
  page = await r.fresh("/keys");
  expect((await blank(page)).fields === typed, `in a new tab: ${(await own(page)).fields}`);
  expect(r.cards().length === count, "unfinished words made a card");
  await page.locator("learn-notes .card .check").click();
  await until(() => r.cards().length === count + 1, "not added", 3000);
  expect(r.cards().at(-1).source.url === `${r.base}/keys`, r.cards().at(-1).source.url);
  await until(() => gone(page), "the added card stayed", 3000);
  expect((await blank(page)).fields === EMPTY && !(await keptOwn()), "the added words were kept");
});

await r.step("W: blank card words that were cleared or are a week old do not come back", async () => {
  const page = await r.fresh();
  await blank(page);
  await write(page, "Soon cleared", "soon gone");
  for (const side of ["question", "answer"]) {
    await page.locator(`learn-notes .card .${side}`).click();
    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Backspace");
  }
  await until(async () => !(await keptOwn()), "cleared words stayed kept", 3000);
  await putAway(page);
  expect((await blank(page)).fields === EMPTY, (await own(page)).fields);
  await write(page, "A week old", "too old");
  await until(async () => (await keptOwn())?.answer === "too old", "not kept", 3000);
  await putAway(page);
  await r.worker.evaluate(async () => {
    const { own } = await chrome.storage.local.get("own");
    await chrome.storage.local.set({ own: { ...own, at: Date.now() - 8 * 24 * 3600 * 1000 } });
  });
  expect((await blank(page)).fields === EMPTY, (await own(page)).fields);
});

await r.step("W: with the service stopped the blank card says so, keeps the words and adds them once it is back", async () => {
  const page = await r.fresh();
  const count = r.cards().length;
  await r.stop();
  await blank(page);
  await write(page, "Added later?", "after the service is back");
  await page.keyboard.press("Enter");
  await until(async () => /isn't running/.test((await own(page))?.hint), "nothing said", 7000);
  expect((await keptOwn())?.answer === "after the service is back", JSON.stringify(await keptOwn()));
  await r.serve();
  await page.keyboard.press("Enter");
  await until(() => gone(page), "the added card stayed", 4000);
  expect(r.cards().length === count + 1 && r.cards().at(-1).answer === "after the service is back" && !r.cards().at(-1).pending, JSON.stringify(r.cards().slice(count)));
  expect(!(await keptOwn()), "the added words were kept");
});

for (const how of ["added", "put away"]) {
  await r.step(`W: an off tab is left as it was once a blank card is ${how}`, async () => {
    const page = await r.open("/a");
    await blank(page);
    expect((await scripts(r.worker, page)) === "__learn", await scripts(r.worker, page));
    await write(page, "On an off tab?", "the card still works");
    if (how === "added") await page.keyboard.press("Enter");
    else await putAway(page);
    await until(async () => left(await clean(page)), "left behind", 10_000);
    if (how === "added") expect(r.cards().at(-1).answer === "the card still works" && !r.cards().at(-1).pending, JSON.stringify(r.cards().at(-1)));
    else expect((await blank(page)).fields === "Question=On an off tab?|Answer=the card still works", (await own(page)).fields);
  });
}

for (const [where, id, message] of [["a password field", "secret", /doesn't read private fields/], ["an embedded frame", "frame", /can't read text inside an embedded frame/]]) {
  await r.step(`W: save from ${where} shows a message and no blank card`, async () => {
    const page = await r.fresh("/private");
    const count = r.cards().length;
    await page.evaluate((id) => { getSelection().removeAllRanges(); document.getElementById(id).focus(); }, id);
    expect((await page.evaluate(() => document.activeElement.id)) === id, "not focused");
    await command(r.worker, page, "save");
    await until(async () => message.test((await ui(page)).toast), `no message: ${(await ui(page)).toast}`, 3000);
    await sleep(500);
    expect(!(await ui(page)).card && r.cards().length === count, JSON.stringify(await ui(page)));
  });
}

await r.finish();
