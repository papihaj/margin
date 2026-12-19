const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const FEED = "https://github.com/papihaj/margin/releases/latest/download/";
const MANIFEST = "windows-update.json";
const SIGNATURE = `${MANIFEST}.sig`;
const INSTALLER = "Margin-Setup.exe";
const LARGEST = 500_000_000;
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function signed(manifest, signature, key) {
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(key, "base64")]), format: "der", type: "spki" });
  return crypto.verify(null, manifest, publicKey, Buffer.from(signature.toString("utf8").trim(), "base64"));
}

function readRelease(manifest, signature, key) {
  if (!signed(manifest, signature, key)) throw new Error("The update is not signed with Margin's key.");
  const { version, sha256: mark, size } = JSON.parse(manifest.toString("utf8"));
  const whole = /^\d+\.\d+\.\d+$/.test(version) && /^[0-9a-f]{64}$/.test(mark) && Number.isInteger(size) && size > 0 && size <= LARGEST;
  if (!whole) throw new Error("The update description is incomplete.");
  return { version, sha256: mark, size };
}

function newer(version, than) {
  const [next, now] = [version, than].map((text) => text.split(".").map(Number));
  const at = next.findIndex((part, index) => part !== now[index]);
  return at >= 0 && next[at] > now[at];
}

async function download(fetch, address, patience) {
  const response = await fetch(address, { cache: "no-store", signal: AbortSignal.timeout(patience) });
  if (!response.ok) throw new Error(`The download answered ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

async function findUpdate({ fetch, feed, key, current }) {
  const [manifest, signature] = await Promise.all([MANIFEST, SIGNATURE].map((name) => download(fetch, feed + name, 30_000)));
  const release = readRelease(manifest, signature, key);
  return newer(release.version, current) ? release : null;
}

async function fetchInstaller({ fetch, feed, release }) {
  const bytes = await download(fetch, feed + INSTALLER, 15 * 60_000);
  if (bytes.length !== release.size || sha256(bytes) !== release.sha256) throw new Error("The downloaded update does not match its signature.");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "margin-update-")), INSTALLER);
  fs.writeFileSync(file, bytes);
  return file;
}

module.exports = { FEED, MANIFEST, SIGNATURE, sha256, readRelease, findUpdate, fetchInstaller };
