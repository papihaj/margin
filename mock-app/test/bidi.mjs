// A very small WebDriver BiDi client that runs Zen with a throwaway profile.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
export async function launch({ port, id, uuid, prefs = {} }) {
  const profile = mkdtempSync(join(tmpdir(), "zen-test-"));
  const all = { "extensions.webextensions.uuids": JSON.stringify({ [id]: uuid }), "browser.shell.checkDefaultBrowser": false, "zen.welcome-screen.seen": true, ...prefs };
  writeFileSync(join(profile, "user.js"), Object.entries(all).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
  // System access lets the test press keys on the browser itself. Only ever used on a throwaway profile.
  const child = spawn("/Applications/Zen.app/Contents/MacOS/zen", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${port}`], { env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const end = Date.now() + 40000;
  while (!/WebDriver BiDi listening/.test(out)) {
    if (Date.now() > end) { child.kill("SIGKILL"); throw new Error("Zen did not start: " + out.slice(-1500)); }
    await new Promise((r) => setTimeout(r, 200));
  }
  const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("no connection")); });
  let next = 0;
  const waiting = new Map(), events = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id === undefined) return events.push(m);
    const [ok, no] = waiting.get(m.id); waiting.delete(m.id);
    m.type === "success" ? ok(m.result) : no(new Error(`${m.error}: ${m.message}`));
  };
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++next, [ok, no]); ws.send(JSON.stringify({ id: next, method, params })); setTimeout(() => no(new Error(`timeout ${method}`)), 20000); });
  await send("session.new", { capabilities: {} });
  const close = async () => { try { await send("browser.close"); } catch {} child.kill("SIGKILL"); };
  return { send, close, events, child };
}
