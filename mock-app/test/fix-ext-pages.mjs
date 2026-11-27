// Learn on awkward pages: dialogs, popups, page styles, focus traps, shadow roots, right-to-left
// text, long highlights and the installed font. Needs Playwright, like e2e.mjs.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { article, command, drag, expect, offered, reachable, ready, rig, root, scripts, select, sleep, ui, until } from "./fix-ext-rig.mjs";

const shots = join(root, "test-output");
mkdirSync(shots, { recursive: true });
const r = await rig(4813);
const line = "Inside words: names carry the choice between tools that sound alike, and errors say what to try next.";
const sheet = `<body style="font:18px sans-serif;margin:40px">`;
r.front.page("/a", article());
r.front.page("/dialog", `<title>d</title>${sheet}<p>behind</p><dialog id="d" style="width:700px;height:360px"><p id="in">${line}</p><input id="field"></dialog><script>d.showModal()</script>`);
for (const kind of ["auto", "manual"]) {
  r.front.page(`/popover-${kind}`, `<title>pop</title>${sheet}<div popover="${kind}" id="pop" style="width:800px;height:360px"><p id="in">${line}</p></div><script>pop.showPopover()</script>`);
}
for (const rule of ["visibility:hidden", "display:none"]) r.front.page(`/undefined-${rule.split(":")[0]}`, `<style>:not(:defined){${rule}!important}::backdrop{background:#000}</style>${article()}`);
const traps = {
  focusin: `document.addEventListener("focusin", (e) => { if (!m.contains(e.target)) field.focus() })`,
  "focusin-capture": `document.addEventListener("focusin", (e) => { if (!m.contains(e.target)) field.focus() }, true)`,
  focusout: `document.addEventListener("focusout", (e) => { if (e.relatedTarget && !m.contains(e.relatedTarget)) setTimeout(() => field.focus()) })`,
};
for (const [name, code] of Object.entries(traps)) {
  r.front.page(`/trap-${name}`, `<title>trap</title>${sheet}<div id="m" tabindex="-1" style="border:2px solid;padding:20px;width:640px"><p id="in">${line}</p><input id="field"></div><script>field.focus();${code}</script>`);
}
r.front.page("/shadow", `<title>s</title>${sheet}<x-doc id="x"></x-doc><script>customElements.define("x-doc", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<p id="s">Shadow text: names carry the choice between tools that sound alike.</p>' } })</script>`);
for (const type of ["click", "mousedown", "pointerdown", "pointerup"]) {
  r.front.page(`/menu-${type}`, article(`<div id="menu" style="border:2px solid;padding:10px"><p id="in">${line}</p></div><script>addEventListener("${type}", (e) => { if (!menu.contains(e.target)) { menu.style.display = "none"; getSelection().removeAllRanges(); } })</script>`));
}
r.front.page("/rtl", `<html dir="rtl" lang="ar"><title>rtl</title>${sheet}<p id="one">يملأ ناتج الأداة الطويل نافذة السياق، ويبقى للنموذج مساحة أقل للخطوة التالية.</p>`);
r.front.page("/long", `<title>long</title>${sheet}<p id="words">${"several words again ".repeat(40)}</p><p id="emoji">${"a".repeat(499)}\u{1F600} tail</p>`);
r.front.page("/form", `<title>form</title>${sheet}<input type="checkbox" id="cb"><input type="button" id="bt" value="b"><input type="radio" id="rd"><input type="password" id="pw" value="supersecret"><input type="email" id="em" value="a@example.com"><p id="p">Page words: a retry is safe when the step is repeatable.</p>`);
r.front.page("/csp", article(), { "content-security-policy": "default-src 'none'; require-trusted-types-for 'script'" });

const check = async (page, host, selector) => expect((await reachable(page, host, selector)) === "yes", `${selector}: ${await reachable(page, host, selector)}`);
const pressSave = (page) => page.locator("learn-offer button", { hasText: "Save card" }).click({ timeout: 2000 });
const onField = (page) => page.evaluate(() => field.value);
// Escape leaves the words first, then puts the card away.
const escapeCard = async (page) => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await until(async () => !(await ui(page)).card, "Escape did not close the card", 2000);
};
const typeOnCard = async (page, words) => {
  await page.locator("learn-notes .card .answer").click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type(words);
  expect((await ui(page)).answer === words && (await onField(page)) === "", `card "${(await ui(page)).answer}" page "${await onField(page)}"`);
};

await r.step("G: the button and card work inside a modal dialog", async () => {
  const page = await r.fresh("/dialog");
  await drag(page, "#in", 300);
  await check(page, "learn-offer", "button");
  await pressSave(page);
  await ready(page);
  await sleep(450);
  await check(page, "learn-notes", ".card .answer");
  await typeOnCard(page, "hello");
  await page.screenshot({ path: join(shots, "fix-ext-dialog-typing.png") });
  await escapeCard(page);
  expect(await page.evaluate(() => d.open), "Escape on the card closed the page's dialog");
  await select(page, "#in", "errors say what to try next");
  await command(r.worker, page, "save");
  await ready(page);
  await sleep(450);
  await check(page, "learn-notes", ".card footer button");
  await page.screenshot({ path: join(shots, "fix-ext-dialog-card.png") });
  await page.evaluate(() => d.close());
  await sleep(200);
  await check(page, "learn-notes", ".card footer button");
  await page.locator("learn-notes .card footer button").click({ timeout: 2000 });
  await until(() => !r.cards().at(-1).pending, "not added");
});

for (const kind of ["auto", "manual"]) {
  await r.step(`G: the button and card work inside a popover (${kind})`, async () => {
    const page = await r.fresh(`/popover-${kind}`);
    await drag(page, "#in", 300);
    await check(page, "learn-offer", "button");
    await pressSave(page);
    await ready(page, 8000);
    await sleep(450);
    await check(page, "learn-notes", ".card .answer");
    await check(page, "learn-notes", ".card footer button");
  });
}

for (const rule of ["visibility", "display"]) {
  await r.step(`H: a page hiding undefined elements (${rule}) does not hide Learn`, async () => {
    const page = await r.fresh(`/undefined-${rule}`);
    await drag(page, "#two", 220);
    await check(page, "learn-offer", "button");
    await command(r.worker, page, "save");
    await ready(page);
    await sleep(450);
    await check(page, "learn-notes", ".card footer button");
    await page.screenshot({ path: join(shots, `fix-ext-undefined-${rule}.png`) });
  });
}

for (const name of Object.keys(traps)) {
  await r.step(`J: a ${name} focus trap does not take the typing`, async () => {
    const page = await r.fresh(`/trap-${name}`);
    await drag(page, "#in", 300);
    await pressSave(page);
    await ready(page);
    await sleep(450);
    await typeOnCard(page, "hello");
    await escapeCard(page);
    await select(page, "#in", "errors say what to try next");
    await command(r.worker, page, "save");
    if ((await ui(page)).card !== "ready") await ready(page);
    await sleep(450);
    await page.locator("learn-notes .card .answer").click();
    await page.keyboard.press("Meta+a");
    await page.keyboard.type("typed on the card");
    expect((await ui(page)).answer === "typed on the card" && (await page.evaluate(() => field.value)) === "", `card "${(await ui(page)).answer}" page "${await page.evaluate(() => field.value)}"`);
  });
}

await r.step("M: highlights inside an open shadow root get the buttons, dragged or double-clicked", async () => {
  const page = await r.fresh("/shadow");
  const box = await page.locator("#s").boundingBox();
  await page.mouse.move(box.x + 1, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 520, box.y + 10, { steps: 6 });
  await page.mouse.up();
  await sleep(300);
  expect((await offered(page)) === "Save card", `dragged: "${await offered(page)}"`);
  const bar = await page.evaluate(() => document.querySelector("learn-offer").shadowRoot.querySelector("div").getBoundingClientRect().toJSON());
  expect(bar.top > box.y && bar.top < box.y + 80, `buttons away from the highlight ${JSON.stringify(bar)}`);
  await page.locator("learn-offer button", { hasText: "Save card" }).click();
  await ready(page);
  expect(r.cards().at(-1).source.highlight.startsWith("Shadow text: names"), r.cards().at(-1).source.highlight);
  await page.locator("learn-notes .card .shut").click();
  await page.evaluate(() => getSelection().removeAllRanges());
  await sleep(300);
  await page.mouse.dblclick(box.x + 20, box.y + 10);
  await sleep(300);
  expect((await offered(page)) === "Save card", `double-clicked: "${await offered(page)}"`);
});

for (const type of ["click", "mousedown", "pointerdown", "pointerup"]) {
  await r.step(`N: pressing Save card does not set off a menu that closes on an outside ${type}`, async () => {
    const page = await r.fresh(`/menu-${type}`);
    await drag(page, "#in", 300);
    // The drag itself ends inside the menu.
    await pressSave(page);
    await page.locator("learn-notes .card").waitFor({ timeout: 2000 });
    expect((await page.evaluate(() => menu.style.display)) === "", "the menu closed");
  });
}

await r.step("O: a right-to-left page does not mirror the card", async () => {
  const page = await r.fresh("/rtl");
  await page.evaluate(() => { const g = document.createRange(); g.setStart(one.firstChild, 0); g.setEnd(one.firstChild, 40); getSelection().removeAllRanges(); getSelection().addRange(g); });
  await command(r.worker, page, "save");
  await ready(page);
  await sleep(450);
  const layout = await page.evaluate(() => {
    const card = document.querySelector("learn-notes").shadowRoot.querySelector(".card");
    const box = card.getBoundingClientRect(), tick = card.querySelector("footer button").getBoundingClientRect();
    return { direction: getComputedStyle(card).direction, right: tick.x > box.x + box.width / 2 };
  });
  await page.screenshot({ path: join(shots, "fix-ext-rtl.png") });
  expect(layout.direction === "ltr" && layout.right, JSON.stringify(layout));
});

await r.step("P: a long highlight is cut between words, and the card says so", async () => {
  const page = await r.fresh("/long");
  await page.evaluate(() => getSelection().selectAllChildren(words));
  await command(r.worker, page, "save");
  await ready(page);
  const { highlight } = r.cards().at(-1).source;
  expect(highlight.length <= 500 && /(several|words|again)$/.test(highlight), `…${highlight.slice(-20)}`);
  expect(/only its first part was used/.test((await ui(page)).hint), (await ui(page)).hint);
});

await r.step("P: the cut never splits an emoji", async () => {
  const page = await r.fresh("/long");
  await page.evaluate(() => getSelection().selectAllChildren(emoji));
  await command(r.worker, page, "save");
  await ready(page);
  const { highlight } = r.cards().at(-1).source;
  expect(highlight.isWellFormed() && highlight === "a".repeat(499), JSON.stringify(highlight.slice(-3)));
});

await r.step("Q: the shortcut does not save Learn's own words", async () => {
  const page = await r.fresh();
  await drag(page, "#two", 220);
  await pressSave(page);
  await ready(page);
  const question = page.locator("learn-notes .card .question");
  await sleep(450);
  const count = r.cards().length;
  for (const select of [
    async () => {
      const box = await question.boundingBox();
      await page.mouse.move(box.x + 2, box.y + 8);
      await page.mouse.down();
      await page.mouse.move(box.x + 250, box.y + 8, { steps: 5 });
      await page.mouse.up();
    },
    async () => {
      await page.locator("learn-notes .card .answer").fill("my own typed explanation");
      await page.keyboard.press("Meta+a");
    },
  ]) {
    await select();
    await sleep(200);
    await command(r.worker, page, "save");
    await sleep(1200);
    expect(r.cards().length === count && /Learn's own words/.test((await ui(page)).toast), `saved ${r.cards().length - count}: ${r.cards().at(-1)?.source.highlight} ${(await ui(page)).toast}`);
  }
});

await r.step("R: a focused checkbox or button does not block saving, private text inputs still do", async () => {
  const page = await r.fresh("/form");
  for (const [id, phrase] of [["cb", "a retry is safe"], ["bt", "the step is repeatable"], ["rd", "Page words"]]) {
    await select(page, "#p", phrase);
    await page.evaluate((id) => document.getElementById(id).focus(), id);
    const count = r.cards().length;
    await command(r.worker, page, "save");
    await until(() => r.cards().length === count + 1, `${id}: ${(await ui(page)).toast}`, 3000);
  }
  for (const id of ["pw", "em"]) {
    await page.evaluate((id) => { const field = document.getElementById(id); field.focus(); field.select(); }, id);
    const count = r.cards().length;
    await command(r.worker, page, "save");
    await sleep(900);
    expect(r.cards().length === count && /private fields/.test((await ui(page)).toast), `${id}: ${(await ui(page)).toast}`);
  }
});

// The fonts the browser really drew Learn's text with.
async function drawn(page) {
  const cdp = await r.context.newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root: document } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const found = [];
  const walk = async (node, inside) => {
    const mine = inside || /^LEARN-/.test(node.nodeName);
    if (mine && node.nodeType === 1 && node.nodeName !== "STYLE" && node.children?.some((c) => c.nodeType === 3 && c.nodeValue.trim())) {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId: node.nodeId });
      found.push(...fonts.map((f) => `${f.familyName}${f.isCustomFont ? " (loaded)" : ""}`));
    }
    for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])]) await walk(child, mine);
  };
  await walk(document, false);
  await cdp.detach();
  return [...new Set(found)];
}

await r.step("font: Learn draws in the installed Avenir Next and loads nothing, on a strict page", async () => {
  const page = await r.fresh("/csp");
  const seen = new Set(await drawn(page));
  await drag(page, "#two", 220);
  for (const name of await drawn(page)) seen.add(name);
  await page.screenshot({ path: join(shots, "fix-ext-font-buttons.png") });
  r.delay = 1500;
  await pressSave(page);
  await page.locator("learn-notes .card .writer").waitFor();
  for (const name of await drawn(page)) seen.add(name);
  await page.screenshot({ path: join(shots, "fix-ext-font-writing.png") });
  await ready(page);
  await sleep(500);
  for (const name of await drawn(page)) seen.add(name);
  await page.screenshot({ path: join(shots, "fix-ext-font-card.png") });
  await page.locator("learn-notes .card footer button").click();
  await sleep(1600);
  for (const name of await drawn(page)) seen.add(name);
  expect(!(await ui(page)).card && !(await ui(page)).deck, `after the check: ${JSON.stringify(await ui(page))}`);
  await page.screenshot({ path: join(shots, "fix-ext-font-flown.png") });
  // The close mark is a symbol Avenir has no shape for.
  expect(seen.has("Avenir Next") && [...seen].every((name) => /^(Avenir Next( Demi Bold| Bold| Medium)?|Zapf Dingbats)$/.test(name)), [...seen].join(", "));
  expect((await page.evaluate(() => document.fonts.size)) === 0, "a font was added to the page");
  await page.reload();
  await sleep(800);
  expect((await page.evaluate(() => document.fonts.size)) === 0 && (await scripts(r.worker, page)) === "__learn,__learnOffer", "a font was added on reload");
  return [...seen].join(", ");
});

await r.finish();
