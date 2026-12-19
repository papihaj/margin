import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const binary = process.env.MARGIN_BINARY ?? join(root, "build/Margin.app/Contents/MacOS/Margin");
export const folder = () => mkdtempSync(join(tmpdir(), "margin-"));
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const types = () => readFileSync(join(root, "extension/types.js"), "utf8");

export function apart(into) {
  const copy = join(into, "Margin.app");
  cpSync(join(binary, "../../.."), copy, { recursive: true });
  execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", "local.margin.tests", join(copy, "Contents/Info.plist")]);
  execFileSync("codesign", ["--force", "--sign", "-", copy], { stdio: "ignore" });
  return join(copy, "Contents/MacOS/Margin");
}

export function start({ data, port = 0, args = ["--serve"], env = {}, program = binary }) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: { ...process.env, MARGIN_PORT: String(port), MARGIN_DATA: data, MARGIN_SETTINGS: "local.margin.test.unset", MARGIN_TODAY: "2026-06-15", MARGIN_MOTION: "on", MARGIN_EXTENSION_DIR: env.MARGIN_EXTENSION_DIR ?? join(data, "extension"), ...env } });
    let out = "";
    let errors = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`did not start. ${errors}`)); }, 15_000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const found = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (!found) return;
      clearTimeout(timer);
      const address = found[0];
      const gone = new Promise((done) => child.once("exit", done));
      resolve({ child, address, port: Number(found[1]), stop: async () => { child.kill("SIGTERM"); const kill = setTimeout(() => child.kill("SIGKILL"), 3000); await gone; clearTimeout(kill); } });
    });
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`exited ${code}. ${errors}`)); });
  });
}

export function client(address) {
  const request = (path, body, headers = { "x-learn": "1" }) =>
    fetch(address + path, { headers: { ...headers, connection: "close" }, ...(body !== undefined && { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const call = async (path, body) => (await request(path, body)).json();
  return {
    request,
    call,
    all: () => call("/api/notes"),
    add: (text, url = "https://example.com/a", look) => call("/api/notes/add", { url, text, look, title: "A page" }),
    place: (ids, onto, x = 10, y = 500) => call("/api/notes/place", { ids, onto, x, y }),
  };
}

export const copyExtension = (to) => cpSync(join(root, "extension"), to, { recursive: true });
export const remove = (path) => rmSync(path, { recursive: true, force: true });
