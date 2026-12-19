const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { MANIFEST, SIGNATURE, sha256, readRelease } = require("./update");

const [signer, keyFile] = process.argv.slice(2);
const build = path.join(__dirname, "../build");
const { version, updateKey } = require("../build/windows-app/package.json");
const installer = fs.readFileSync(path.join(build, "Margin-Setup.exe"));
const manifest = path.join(build, MANIFEST);
const signature = path.join(build, SIGNATURE);

fs.writeFileSync(manifest, JSON.stringify({ version, sha256: sha256(installer), size: installer.length }));
fs.writeFileSync(signature, execFileSync(signer, ["-p", ...(keyFile ? ["--ed-key-file", keyFile] : []), manifest]));
readRelease(fs.readFileSync(manifest), fs.readFileSync(signature), updateKey);
console.log(`signed Windows ${version}. Attach build/Margin-Setup.exe, build/${MANIFEST} and build/${SIGNATURE} to the release.`);
