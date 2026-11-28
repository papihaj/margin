// Makes the Firefox and Zen version of the extension from the same files.
//   node extension/build-firefox.mjs [output folder]
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const source = fileURLToPath(new URL(".", import.meta.url));
const out = process.argv[2] ?? join(source, "..", "build", "firefox");
// Files are written over in place, because a browser may be using this folder right now.
cpSync(source, out, { recursive: true, filter: (path) => !/(build-firefox\.mjs|make-icons\.mjs|manifest\.json)$/.test(path) });

const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
delete manifest.minimum_chrome_version;
// Chromium accepts this folder and then runs none of it, so the name says which browsers it is for.
manifest.name = "Margin (Zen and Firefox only)";
manifest.background = { scripts: ["background.js"] };
// Without this, Firefox upgrades requests to this computer to https and they fail.
manifest.content_security_policy = { extension_pages: "script-src 'self'" };
manifest.browser_specific_settings = { gecko: { id: "learn@local.mock", strict_min_version: "140.0" } };
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`built ${out}`);
