// Lays screenshots out in one picture: node test/contact-sheet.mjs out.png columns width a.png b.png ...
import { readFileSync } from "node:fs";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href : "playwright");
const [out, columns, width, ...files] = process.argv.slice(2);
const cells = files.map((f) => `<figure><figcaption>${basename(f)}</figcaption><img src="data:image/png;base64,${readFileSync(f).toString("base64")}"></figure>`);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: columns * width + (columns - 1) * 8, height: 200 } });
await page.setContent(`<style>body{margin:0;background:#000;display:grid;grid-template-columns:repeat(${columns},${width}px);gap:8px;align-items:start}figure{margin:0}img{width:100%;display:block}figcaption{color:#ff0;font:13px monospace}</style>${cells.join("")}`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
