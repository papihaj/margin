// Walks every key in the mock and checks the template only uses values the logic provides.
// This does not render anything, so it says nothing about layout.
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("canvas/project/Main.dc.html", import.meta.url), "utf8");
const template = html.slice(html.indexOf("<x-dc>"), html.indexOf("</x-dc>"));
const source = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];

class DCLogic {
  constructor() { this.props = {}; }
  setState(next) { Object.assign(this.state, next); }
}
const Component = new Function("DCLogic", `${source}; return Component;`)(DCLogic);

const loopVars = new Set([...template.matchAll(/ as="(\w+)"/g)].map((m) => m[1]));
const holes = new Set([...template.matchAll(/\{\{\s*([\w$]+)/g)].map((m) => m[1]).filter((h) => !loopVars.has(h) && !["true", "false"].includes(h)));

const mock = new Component();
const seen = new Map();
const problems = [];
const queue = mock.renderVals().flows.map((_, i) => () => mock.renderVals().flows[i].pick());
while (queue.length) {
  queue.shift()();
  const { mode, step } = mock.state;
  const id = `${mode}:${step}`;
  if (seen.has(id)) continue;
  const values = mock.renderVals();
  for (const hole of holes) if (values[hole] === undefined) problems.push(`${id} missing ${hole}`);
  if (!values.keys.length) problems.push(`${id} has no keys`);
  const panels = [values.explorePanel, values.listPanel].filter(Boolean).length;
  if (panels > 1) problems.push(`${id} shows two side panels`);
  seen.set(id, { caption: values.caption, keys: values.keys.map((k) => k.label), visible: Object.keys(values).filter((k) => values[k] === true) });
  values.keys.forEach((_, i) => queue.push(() => { mock.state = { mode, step }; mock.renderVals().keys[i].press(); }));
  for (const click of ["openA", "takeB", "openC", "flip"]) {
    const shown = { openA: values.aTab, takeB: values.peek, openC: values.listPanel, flip: values.bigCard }[click];
    if (shown) queue.push(() => { mock.state = { mode, step }; mock.renderVals()[click](); });
  }
}
for (const [id, s] of [...seen].sort()) console.log(id.padEnd(10), `[${s.keys.join(" | ")}]`, s.visible.join(","));
console.log(`${seen.size} screens reached, ${holes.size} template values checked, ${problems.length} problems`);
if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
