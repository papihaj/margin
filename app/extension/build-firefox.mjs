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
manifest.background = { scripts: ["background.js"] };
// Without this, Firefox upgrades requests to this computer to https and they fail.
manifest.content_security_policy = { extension_pages: "script-src 'self'" };
// Mozilla keeps this ID forever once the add-on is uploaded, so never change it.
// The data list matches what the Chrome Web Store form says: highlighted text and the page's address.
manifest.browser_specific_settings = {
  gecko: {
    id: "margin@joharapurkar.com",
    strict_min_version: "140.0",
    data_collection_permissions: { required: ["websiteContent", "browsingActivity"] },
  },
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`built ${out}`);
