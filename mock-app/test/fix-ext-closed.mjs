// The same key behaviour with Learn's shadow roots closed, as shipped. The page and the test
// cannot look inside them, so everything here is driven by mouse and keys and read from the
// service. Needs Playwright, like e2e.mjs.
import { article, command, expect, listeners, learnElements, rig, scripts, select, sleep, until } from "./fix-ext-rig.mjs";

const r = await rig(4814, { closed: true });
r.front.page("/a", article());
r.front.page("/trap", `<title>trap</title><body style="font:18px sans-serif;margin:40px"><div id="m" style="border:2px solid;padding:20px;width:640px"><p id="in">Inside words: names carry the choice between tools that sound alike.</p><input id="field"></div>
<script>field.focus();document.addEventListener("focusin", (e) => { if (!m.contains(e.target)) field.focus() }, true)</script>`);
r.front.page("/shadow", `<title>s</title><body style="font:18px sans-serif;margin:40px"><x-doc id="x"></x-doc><script>customElements.define("x-doc", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<p id="s">Shadow text: names carry the choice between tools that sound alike.</p>' } })</script>`);
const save = async (page, selector, phrase) => {
  await select(page, selector, phrase);
  const count = r.cards().length;
  await command(r.worker, page, "save");
  await until(() => r.cards().length === count + 1, "not written");
  await sleep(1400);
  return r.cards().at(-1);
};

await r.step("closed: the page cannot look inside Learn", async () => {
  const page = await r.fresh();
  expect((await page.evaluate(() => document.querySelector("learn-notes").shadowRoot)) === null, "open");
});

// The card sits under the highlight, so one of its sides is reached with the mouse.
const clickCard = async (page) => {
  const line = await page.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().toJSON());
  await page.mouse.click(line.x + line.width / 2, line.bottom + 14 + 34 + 10);
};
const typedOn = (card, words) => until(() => [r.card(card.id).question, r.card(card.id).answer].includes(words), `not typed on the card ${JSON.stringify(r.card(card.id))}`, 4000);

await r.step("closed: the shortcut does not save words from the card", async () => {
  const page = await r.fresh();
  const card = await save(page, "#two", "names carry");
  await clickCard(page);
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("my own typed explanation");
  await typedOn(card, "my own typed explanation");
  await page.keyboard.press("Meta+a");
  const count = r.cards().length;
  await command(r.worker, page, "save");
  await sleep(1500);
  expect(r.cards().length === count, `saved "${r.cards().at(-1)?.source.highlight}"`);
});

await r.step("closed: a focus trap does not take the typing on the card", async () => {
  const page = await r.fresh("/trap");
  const card = await save(page, "#in", "names carry");
  await clickCard(page);
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("hello");
  expect((await page.evaluate(() => field.value)) === "", await page.evaluate(() => field.value));
  await typedOn(card, "hello");
});

await r.step("closed: Enter adds the card, and the off tab is left as it was", async () => {
  const page = await r.open("/a");
  const card = await save(page, "#one", "context window");
  await page.keyboard.press("Enter");
  await until(() => !r.card(card.id).pending, "not added", 3000);
  await until(async () => !(await scripts(r.worker, page)) && !(await learnElements(page)) && !(await listeners(r.context, page)).length, "left behind", 10_000);
});

await r.step("closed: Escape puts the card away", async () => {
  const page = await r.open("/a");
  await save(page, "#two", "names carry the choice");
  await page.keyboard.press("Escape");
  await until(async () => !(await learnElements(page)), "the card stayed", 5000);
});

await r.step("closed: typed words survive a reload with no pause", async () => {
  const page = await r.fresh();
  const card = await save(page, "#three", "errors are instructions");
  await clickCard(page);
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("typed on a closed card", { delay: 20 });
  await page.reload();
  await until(() => [r.card(card.id).question, r.card(card.id).answer].includes("typed on a closed card"), JSON.stringify(r.card(card.id)), 4000);
});

await r.step("closed: highlights in a page's shadow root get working buttons", async () => {
  const page = await r.fresh("/shadow");
  const box = await page.locator("#s").boundingBox();
  await page.mouse.move(box.x + 1, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 520, box.y + 10, { steps: 6 });
  await page.mouse.up();
  await sleep(300);
  const last = await page.evaluate(() => [...getSelection().getComposedRanges({ shadowRoots: [x.shadowRoot] })].map((s) => {
    const range = document.createRange(); range.setStart(s.startContainer, s.startOffset); range.setEnd(s.endContainer, s.endOffset); return range.getBoundingClientRect().toJSON(); })[0]);
  const count = r.cards().length;
  // Save card is centred on the end of the highlight.
  await page.mouse.click(Math.max(60, last.right), last.bottom + 25);
  await until(() => r.cards().length === count + 1, "Save card was not there", 5000);
  expect(r.cards().at(-1).source.highlight.startsWith("Shadow text"), r.cards().at(-1).source.highlight);
});

await r.finish();
