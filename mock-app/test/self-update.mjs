// On the Chrome engine (Chrome, Ardia, Arc): loads the extension the way "Load unpacked"
// does, changes a file, and checks that the new version is picked up when Learn is switched
// on, without disturbing a tab that is already on. Needs Playwright, like e2e.mjs.
// LEARN_OLD=<folder of an older build> also checks the upgrade from that build.
import { cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../server/server.mjs";
import { fakeAi } from "../server/ai.mjs";
import {
  browserWith, click, copyExtension, expect, icon, learnElements, listeners, relay, rewrite, scripts, sleep, temp, until,
} from "./browser.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const results = [];
const errors = [];
async function step(name, run) {
  try {
    results.push(["PASS", name, (await run()) ?? ""]);
  } catch (error) {
    results.push(["FAIL", name, error.message.split("\n")[0].slice(0, 300)]);
  }
}

async function setUp(port, extension) {
  const server = await startServer({ port: 0, dataDir: temp("update"), ai: fakeAi(100), extensionDirs: { chrome: extension, moz: extension } });
  const front = await relay(port, () => server.port);
  const text = `<p id="one">A long, noisy tool result fills the context window and leaves less room for the next step.</p>`;
  for (const path of ["/t/a", "/t/b", "/t/c", "/t/d", "/demo"]) front.page(path, `<title>${path}</title><body style="font:18px/1.6 sans-serif;margin:40px">${text}`);
  const browser = await browserWith(extension);
  const open = async (path) => {
    const page = await browser.context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}${path}`);
    return page;
  };
  return { front, open, ...browser, close: async () => { await browser.context.close(); await front.close(); await server.close(); } };
}

// What the Save card button says for a fresh highlight, or null when there is none.
async function label(page) {
  await page.bringToFront();
  await page.evaluate(() => getSelection().removeAllRanges());
  await sleep(60);
  const box = await page.locator("#one").boundingBox();
  await page.mouse.move(box.x + 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 12, { steps: 5 });
  await page.mouse.up();
  await sleep(300);
  return page.evaluate(() => document.querySelector("learn-offer")?.shadowRoot?.querySelector("button")?.textContent ?? null);
}

const extension = temp("update-ext");
copyExtension(root, extension, 4794);
const now = await setUp(4794, extension);
const versionAsks = () => now.front.asked.filter((path) => path === "/api/extension-version").length;
const change = async (from, to) => {
  rewrite(extension, "offer.js", `createElement("i"), "${from}")`, `createElement("i"), "${to}")`);
  // The service reads the files at most once a second.
  await sleep(1200);
};
const sameWorker = () => now.worker.evaluate(() => globalThis.untouched === true).catch(() => false);

await step("nothing asks whether the files changed while Learn sits idle, off or on", async () => {
  await sleep(1500);
  expect(versionAsks() <= 1, `${versionAsks()} requests at the start`);
  const page = await now.open("/t/a");
  now.front.asked.length = 0;
  await sleep(7000);
  expect(!now.front.asked.length, `off: ${now.front.asked}`);
  await click(now.worker, page);
  expect((await label(page)) === "Save card", "not on");
  now.front.asked.length = 0;
  await sleep(7000);
  expect(!now.front.asked.length, `on: ${now.front.asked}`);
});

await step("while any tab is on, a change waits and nothing is reloaded", async () => {
  const [, page] = now.context.pages();
  await now.worker.evaluate(() => (globalThis.untouched = true));
  await page.locator("learn-offer button", { hasText: "Save card" }).click();
  const answer = page.locator("learn-notes .card .answer");
  await answer.fill("Words typed on the open card.");
  await change("Save card", "Save this card");
  const other = await now.open("/t/b");
  await click(now.worker, other);
  await sleep(1500);
  expect(await sameWorker(), "the extension reloaded");
  expect((await answer.innerText({ timeout: 1000 })) === "Words typed on the open card.", "the open card was lost");
  expect((await icon(now.worker, page)).on && (await icon(now.worker, other)).on, "a tab went off");
  await click(now.worker, page);
  await click(now.worker, other);
});

await step("with no tab on, switching one on loads the changed files and brings that tab up on", async () => {
  const page = await now.open("/t/c");
  await page.evaluate(() => (window.stayed = true));
  const next = now.context.waitForEvent("serviceworker", { timeout: 10_000 });
  const started = Date.now();
  await click(now.worker, page).catch(() => {});
  now.worker = await next;
  await until(async () => (await icon(now.worker, page)).on, "the tab did not come up on");
  await until(() => page.evaluate(() => /Learn is on for this tab\./.test(document.querySelector("learn-notes")?.shadowRoot?.textContent ?? "")), "no note");
  const took = Date.now() - started;
  expect((await label(page)) === "Save this card", `button says ${await label(page)}`);
  expect((await icon(now.worker, page)).badge === "on", "no badge");
  expect(await page.evaluate(() => window.stayed === true), "the page was reloaded");
  return `on with the new version after ${took}ms`;
});

await step("it reloads once for one change, never in a loop", async () => {
  const [page] = now.context.pages().slice(-1);
  await now.worker.evaluate(() => (globalThis.untouched = true));
  now.front.asked.length = 0;
  await sleep(6000);
  for (let i = 0; i < 3; i++) {
    await click(now.worker, page);
    await click(now.worker, page);
  }
  await sleep(1500);
  expect(await sameWorker(), "reloaded again");
  expect(versionAsks() === 3, `${versionAsks()} requests for three switches on`);
  expect((await icon(now.worker, page)).on, "not on");
  await click(now.worker, page);
});

await step("a stuck service delays switching on by about a second and a half at most", async () => {
  const page = await now.open("/t/d");
  now.front.slow.set("/api/extension-version", Infinity);
  const started = Date.now();
  await click(now.worker, page);
  const took = Date.now() - started;
  const note = await page.evaluate(() => document.querySelector("learn-notes")?.shadowRoot?.querySelector(".toast")?.textContent ?? "");
  expect((await icon(now.worker, page)).on && /Learn isn't running/.test(note), `after ${took}ms: ${JSON.stringify(await icon(now.worker, page))} note "${note}"`);
  expect(took >= 1400 && took < 2300, `${took}ms`);
  await click(now.worker, page);
  // Just after a load, when the first look at the files is stuck as well.
  const next = now.context.waitForEvent("serviceworker");
  await now.worker.evaluate(() => setTimeout(() => chrome.runtime.reload(), 20)).catch(() => {});
  now.worker = await next;
  await sleep(100);
  const again = Date.now();
  await click(now.worker, page);
  const second = Date.now() - again;
  expect((await icon(now.worker, page)).on && second < 2300, `${second}ms after a load`);
  now.front.slow.delete("/api/extension-version");
  return `${took}ms, and ${second}ms just after a load`;
});
await now.close();

if (!process.env.LEARN_OLD) {
  console.log("SKIP  upgrade from an older build (set LEARN_OLD to its folder)");
} else {
  await step("upgrading from the older build leaves open tabs with nothing showing and nothing asked", async () => {
    const folder = temp("upgrade-ext");
    copyExtension(resolve(process.env.LEARN_OLD), folder, 4795);
    // Stands in for a site the reader had turned on.
    rewrite(folder, "manifest.json", '"host_permissions": ["http://127.0.0.1/*"]', '"host_permissions": ["http://127.0.0.1/*", "http://localhost/*"]');
    const up = await setUp(4795, folder);
    try {
      await sleep(1000);
      await up.worker.evaluate(async () => {
        await chrome.storage.local.set({ sites: ["http://localhost/*"] });
        await chrome.scripting.registerContentScripts([{ id: "site-old", matches: ["http://localhost/*"], js: ["content.js", "watch.js"] }]);
      });
      const pages = [await up.open("/demo"), await up.open("/t/a")];
      await sleep(1500);
      for (const page of pages) {
        expect((await label(page)) === "Save card", "the old build is not running");
        await page.evaluate(() => (window.stayed = true));
      }
      const count = async () => {
        const found = [];
        for (const page of pages) found.push((await listeners(up.context, page)).length);
        return found;
      };
      const before = await count();
      expect(before.every((n) => n > 0), `no old listeners: ${before}`);

      const next = up.context.waitForEvent("serviceworker", { timeout: 30_000 });
      rmSync(folder, { recursive: true });
      copyExtension(root, folder, 4795);
      // The old build notices changed files by itself and reloads, as it will on your machine.
      up.worker = await next;
      await until(() => up.worker.evaluate(() => typeof setOn === "function"), "the new version is not running");
      await sleep(1500);
      up.front.asked.length = 0;
      for (const page of pages) {
        expect((await label(page)) === null, "buttons from the old build");
        await page.mouse.wheel(0, 300);
      }
      await sleep(9000);
      for (const page of pages) {
        const left = { elements: await learnElements(page), scripts: await scripts(up.worker, page) };
        expect(!left.elements && !left.scripts, `${page.url()} ${JSON.stringify(left)}`);
        expect(await page.evaluate(() => window.stayed === true), "the page was reloaded");
        expect(!(await icon(up.worker, page)).on, "a tab was switched on");
      }
      expect(!up.front.asked.length, `still asking: ${[...new Set(up.front.asked)]}`);
      const kept = await up.worker.evaluate(async () => [(await chrome.scripting.getRegisteredContentScripts()).length, (await chrome.storage.local.get("sites")).sites ?? null]);
      expect(JSON.stringify(kept) === "[0,null]", `left registered scripts or sites: ${JSON.stringify(kept)}`);
      const orphans = await count();
      await click(up.worker, pages[1]);
      expect((await label(pages[1])) === "Save card", "the new version does not switch on");
      await click(up.worker, pages[1]);
      for (const page of pages) await page.reload();
      await sleep(1500);
      const reloaded = await count();
      expect(reloaded.every((n) => n === 0), `listeners after reloading the tabs: ${reloaded}`);
      return `old listeners in the two tabs: ${before.join(" and ")} before, ${orphans.join(" and ")} after the update (showing and asking nothing, but still attached), ${reloaded.join(" and ")} after reloading the tabs`;
    } finally {
      await up.close();
    }
  });
}

for (const [status, name, note] of results) console.log(`${status}  ${name}${note ? `  [${note}]` : ""}`);
const failed = results.filter(([status]) => status === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed, ${errors.length} unexpected page errors`);
if (errors.length) console.log([...new Set(errors)].join("\n"));
process.exit(failed || errors.length ? 1 : 0);
