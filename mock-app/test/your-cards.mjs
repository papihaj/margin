// Goes through a COPY of your own cards in a headless browser, using only the space bar.
// Your real cards are read once and never written to.
import { mkdtempSync, copyFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href : "playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
mkdirSync(join(root, "test-output"), { recursive: true });
const real = join(root, "data/cards.json");
const original = readFileSync(real, "utf8");
const dataDir = mkdtempSync(join(tmpdir(), "learn-yours-"));
copyFileSync(real, join(dataDir, "cards.json"));
const server = await startServer({ port: 0, dataDir, ai: fakeAi(10) });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 330 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${server.port}/stack`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = () => page.evaluate(() => fetch("/api/state", { headers: { "x-learn": "1" } }).then((r) => r.json()));
let failed = false;
try {
  await sleep(800);
  console.log(`your cards: ${(await state()).count}. The stack says: "${await page.locator("#pile-text").innerText()}"`);
  await page.locator("#pile").click();
  for (let round = 1; round <= 3; round++) {
    await page.waitForFunction(() => document.querySelector(".card[data-card]"), null, { timeout: 5000 });
    let n = 0;
    while ((await state()).view.kind === "card") {
      const { view, card } = await state();
      await sleep(600);
      const question = await page.locator(".card .front .words").innerText();
      await page.keyboard.press(" ");
      await page.waitForSelector(".card.flipped", { timeout: 5000 });
      await sleep(700);
      const answer = await page.locator(".card .back .words").innerText();
      if (!question.includes(card.question) || !answer.includes(card.answer)) throw new Error("the card shown is not the card held");
      if (round === 1) console.log(`  ${++n}. ${question}\n     -> ${answer}`);
      else n++;
      await page.screenshot({ path: join(root, "test-output", `yours-${round}-${n}.png`) });
      await page.keyboard.press(" ");
      const end = Date.now() + 5000;
      while ((await state()).view.cardId === view.cardId && (await state()).view.face === "back") {
        if (Date.now() > end) throw new Error("space did not move to the next card");
        await sleep(100);
      }
    }
    await page.getByText("Go through again").waitFor({ timeout: 5000 });
    console.log(`round ${round}: ${n} cards, ended with "${(await state()).view.text}"`);
    await page.keyboard.press(" ");
    await sleep(700);
  }
} catch (error) {
  failed = true;
  console.log("FAILED:", error.message);
}
await browser.close();
await server.close();
console.log(readFileSync(real, "utf8") === original ? "your real cards were not changed" : "note: your real cards changed while this ran");
console.log(failed || errors.length ? `problems ${errors}` : "no problems");
process.exit(failed || errors.length ? 1 : 0);
