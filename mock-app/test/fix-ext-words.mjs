// Words typed on a new card are not lost: saved while typing, kept on this computer when the
// service has not confirmed them, and brought back. Needs Playwright, like e2e.mjs.
import { article, click, command, expect, learnElements, listeners, offered, ready, retype, rig, select, sleep, ui, until } from "./fix-ext-rig.mjs";

const r = await rig(4810);
r.front.page("/a", article());
r.front.page("/b", "<title>b</title><body>b");

const typed = "My own long answer typed steadily without pausing at all";
for (const [how, leave] of [
  ["reload", (page) => page.reload()],
  ["another page", (page) => page.goto(`${r.base}/b`)],
  ["closing the tab", (page) => page.close({ runBeforeUnload: true })],
]) {
  await r.step(`B: typed words survive ${how} with no pause`, async () => {
    const page = await r.fresh();
    const { id } = await r.saveCard(page);
    await retype(page, "answer", typed, 30);
    await leave(page);
    await until(() => r.card(id).answer === typed, `stored "${r.card(id).answer}"`, 3000);
  });
}

await r.step("B: words are saved while typing goes on", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await retype(page, "answer", "Steady typing with never a half second of rest in it", 40);
  const during = r.card(id).answer;
  expect(during.startsWith("Steady typing"), `stored "${during}" right after two seconds of typing`);
});

await r.step("B: a slow save never puts older words back", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  r.front.slow.set("/api/hold", 1500);
  await retype(page, "answer", "older words");
  await sleep(700);
  r.front.slow.delete("/api/hold");
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("newer words");
  await page.locator("learn-notes .card .question").click();
  await sleep(2800);
  expect(r.card(id).answer === "newer words", `stored "${r.card(id).answer}"`);
});

await r.step("C: with the service stopped the card says the words are not saved, then saves them by itself", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", "typed while Learn was stopped");
  await until(async () => /Not saved yet/.test((await ui(page)).hint), "no warning", 3000);
  const shown = (await ui(page)).hint;
  await page.keyboard.type(" and more");
  await sleep(100);
  expect(/Not saved yet/.test((await ui(page)).hint), `typing hid the warning: ${(await ui(page)).hint}`);
  await r.serve();
  await until(() => r.card(id).answer === "typed while Learn was stopped and more", "never retried", 6000);
  await until(async () => (await ui(page)).hint === "Press the check to add it", "the warning stayed", 3000);
  expect((await r.kept()).length === 0, "a copy stayed after the service confirmed");
  return shown;
});

// Types with the service away, then closes the tab.
const lose = async (text) => {
  const page = await r.fresh();
  const saved = await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", text);
  await sleep(800);
  await page.close({ runBeforeUnload: true });
  await sleep(300);
  await r.serve();
  return saved;
};

await r.step("B/C: words typed with the service stopped come back after the tab is closed", async () => {
  const { id } = await lose("kept through a closed tab");
  const [copy] = await r.kept();
  expect(copy?.answer === "kept through a closed tab", `kept ${JSON.stringify(copy)}`);
  const page = await r.open("/b");
  await sleep(500);
  expect(!(await learnElements(page)) && !(await listeners(r.context, page)).length, "an off tab ran Learn");
  await r.on(page);
  await ready(page, 5000);
  expect((await ui(page)).answer === "kept through a closed tab", JSON.stringify(await ui(page)));
  await until(() => r.card(id).answer === "kept through a closed tab", "not sent", 4000);
  await until(async () => (await r.kept()).length === 0, "copy not deleted");
  expect(r.card(id).pending, "the card was added without a check");
});

await r.step("B/C: a reload with the service still stopped brings the card back, unsaved", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", "still here after reload");
  await page.reload();
  await ready(page, 8000);
  await until(async () => /Not saved yet/.test((await ui(page)).hint), "no warning", 8000);
  expect((await ui(page)).answer === "still here after reload", (await ui(page)).answer);
  await r.serve();
  await until(() => r.card(id).answer === "still here after reload", "not sent", 6000);
});

for (const [choice, expected] of [["Use my words", "typed before the change"], ["Keep the card", "changed in the Learn window"]]) {
  await r.step(`B/C: a card changed elsewhere is not overwritten, and the reader picks: ${choice}`, async () => {
    const { id } = await lose("typed before the change");
    await r.api("/api/cards/update", { id, question: r.card(id).question, answer: "changed in the Learn window" });
    const page = await r.fresh("/b");
    await ready(page, 5000);
    await sleep(1500);
    const shown = await ui(page);
    expect(shown.answer === "changed in the Learn window" && shown.earlier.includes("typed before the change"), JSON.stringify(shown));
    expect(r.card(id).answer === "changed in the Learn window", "overwritten without asking");
    await page.keyboard.press("Enter");
    expect(r.card(id).pending, "added before a choice");
    await page.screenshot({ path: `test-output/fix-ext-conflict.png` });
    await page.locator("learn-notes .card .earlier button", { hasText: choice }).click();
    await sleep(900);
    expect(r.card(id).answer === expected && (await ui(page)).answer === expected && !(await ui(page)).earlier, `${r.card(id).answer} / ${JSON.stringify(await ui(page))}`);
    expect((await r.kept()).length === 0, "copy stayed");
    await page.locator("learn-notes .card footer button").click();
    await until(() => !r.card(id).pending, "not added");
    expect(r.card(id).answer === expected, r.card(id).answer);
  });
}

for (const [choice, expected] of [["Use my words", "typed over a changed card"], ["Keep the card", "changed in the Learn window"]]) {
  await r.step(`B/C: typing on a shown card that has since changed asks first: ${choice}`, async () => {
    const page = await r.fresh();
    const { id } = await r.saveCard(page);
    await r.api("/api/cards/update", { id, question: r.card(id).question, answer: "changed in the Learn window" });
    await retype(page, "answer", "typed over a changed card");
    await until(async () => (await ui(page)).earlier.includes("typed over a changed card"), "not asked", 4000);
    expect(r.card(id).answer === "changed in the Learn window" && (await ui(page)).answer === "changed in the Learn window", `overwrote: ${r.card(id).answer}`);
    expect((await r.kept()).length === 1, "typed words not kept while choosing");
    await page.locator("learn-notes .card .earlier button", { hasText: choice }).click();
    await until(async () => r.card(id).answer === expected && (await r.kept()).length === 0, `stored "${r.card(id).answer}"`, 4000);
    expect((await ui(page)).answer === expected && r.card(id).pending, JSON.stringify(await ui(page)));
  });
}

await r.step("B/C: a check refused because the card changed leaves it waiting and keeps the words", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  r.front.slow.set("/api/hold", Infinity);
  await retype(page, "answer", "checked over a changed card");
  await r.api("/api/cards/update", { id, question: r.card(id).question, answer: "changed in the Learn window" });
  await page.locator("learn-notes .card footer button").click();
  await until(async () => (await ui(page)).earlier.includes("checked over a changed card"), "not asked", 12_000);
  expect(r.card(id).pending && r.card(id).answer === "changed in the Learn window", JSON.stringify(r.card(id)));
  r.front.slow.delete("/api/hold");
  await page.locator("learn-notes .card .earlier button", { hasText: "Use my words" }).click();
  await until(() => r.card(id).answer === "checked over a changed card", "choice not saved", 4000);
  await page.locator("learn-notes .card footer button").click();
  await until(() => !r.card(id).pending, "not added", 4000);
});

await r.step("B/C: picked words reach a card that was checked somewhere else", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await r.api("/api/accept", { id, question: r.card(id).question, answer: "checked in the Learn window" });
  await retype(page, "answer", "picked after the check");
  await until(async () => (await ui(page)).earlier.includes("picked after the check"), "not asked", 4000);
  await page.locator("learn-notes .card .earlier button", { hasText: "Use my words" }).click();
  await until(() => r.card(id).answer === "picked after the check", `stored "${r.card(id).answer}"`, 4000);
});

await r.step("B: saving on, slowly or after a reload, never asks about the reader's own words", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  r.front.slow.set("/api/hold", 1200);
  await retype(page, "answer", "typed steadily while every save is slow", 60);
  await until(() => r.card(id).answer === "typed steadily while every save is slow", `stored "${r.card(id).answer}"`, 8000);
  r.front.slow.delete("/api/hold");
  await page.keyboard.type(" and then fast", { delay: 20 });
  await page.reload();
  await until(() => r.card(id).answer.endsWith("and then fast"), `stored "${r.card(id).answer}"`, 4000);
  await sleep(1500);
  expect(!(await ui(page)).earlier && (await r.kept()).length === 0, JSON.stringify(await ui(page)));
});

await r.step("B/C: put away unsaved, it stays away until the same highlight is saved, even on an off tab", async () => {
  const page = await r.fresh();
  const { id, phrase } = await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", "put away unsaved");
  await sleep(800);
  await page.locator("learn-notes .card .shut").click();
  await until(async () => /kept your words/.test((await ui(page)).toast), "no note", 6000);
  await r.serve();
  await page.reload();
  await sleep(1500);
  expect(!(await ui(page)).card, "came back by itself after being put away");
  await click(r.worker, page);
  await page.evaluate((phrase) => { document.querySelector("#one").append(` ${phrase}`); }, phrase);
  await select(page, "#one", phrase);
  await command(r.worker, page, "save");
  await ready(page);
  expect((await ui(page)).answer === "put away unsaved", (await ui(page)).answer);
  await until(() => r.card(id).answer === "put away unsaved", "not sent");
});

await r.step("B/C: the kept copy goes when the card is deleted, accepted or a week old", async () => {
  const gone = await lose("for a deleted card");
  await r.api("/api/cards/delete", { id: gone.id });
  let page = await r.fresh("/b");
  await until(async () => (await r.kept()).length === 0, "kept for a deleted card", 4000);
  expect(!(await ui(page)).card, "showed a deleted card");
  await click(r.worker, page);
  await page.close();

  const old = await lose("a week old");
  await r.worker.evaluate(async (id) => {
    const key = `draft:${id}`;
    const { [key]: draft } = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: { ...draft, at: Date.now() - 8 * 24 * 3600 * 1000 } });
  }, old.id);
  page = await r.fresh("/b");
  await until(async () => (await r.kept()).length === 0, "kept after a week", 4000);
  expect(!(await ui(page)).card && r.card(old.id).answer !== "a week old", "an expired copy was used");
  await click(r.worker, page);
  await page.close();

  const checked = await lose("accepted from the card");
  page = await r.fresh("/b");
  await ready(page, 5000);
  await page.locator("learn-notes .card footer button").click();
  await until(() => !r.card(checked.id).pending, "not added");
  await sleep(300);
  expect((await r.kept()).length === 0, "kept after the check");
});

await r.step("B/C: the check with the service stopped keeps the words and the card", async () => {
  const page = await r.fresh();
  const { id } = await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", "checked while stopped");
  await page.locator("learn-notes .card footer button").click();
  await sleep(500);
  expect(/isn't running/.test((await ui(page)).hint) && (await ui(page)).card === "ready", JSON.stringify(await ui(page)));
  await r.serve();
  await until(() => r.card(id).answer === "checked while stopped", "words never saved", 6000);
  expect(r.card(id).pending, "added without a second press");
});

await r.step("B: another tab does not take a card that is open where it was typed", async () => {
  const page = await r.fresh();
  await r.saveCard(page);
  await r.stop();
  await retype(page, "answer", "open in the first tab");
  await sleep(800);
  const other = await r.fresh("/b");
  await sleep(1500);
  expect(!(await ui(other)).card, "the second tab showed the same card");
});

await r.step("B: nothing typed means nothing is kept or shown", async () => {
  const page = await r.fresh();
  await r.saveCard(page);
  await page.reload();
  await sleep(1200);
  expect(!(await ui(page)).card && (await r.kept()).length === 0 && !(await offered(page)), JSON.stringify(await ui(page)));
});

await r.finish();
