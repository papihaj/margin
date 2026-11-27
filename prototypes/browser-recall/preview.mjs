// Builds preview/index.html from canvas/project/Main.dc.html using only the code in this file.
// It supports just what the mock uses: {{holes}}, sc-if, sc-for and onClick.
// It approximates the real canvas, which may differ.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const html = readFileSync(new URL("canvas/project/Main.dc.html", import.meta.url), "utf8");
const body = html.slice(html.indexOf("<x-dc>") + 6, html.indexOf("</x-dc>"));
const head = body.match(/<helmet>([\s\S]*?)<\/helmet>/)[1];
const template = body.replace(/<helmet>[\s\S]*?<\/helmet>/, "");
const logic = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];

function runtime() {
  const lookup = (scope, path) => path.split(".").reduce((value, key) => value?.[key], scope);
  const WHOLE = /^\{\{\s*([\w$.]+)\s*\}\}$/;
  const fill = (text, scope) => text.replace(/\{\{\s*([\w$.]+)\s*\}\}/g, (_, path) => lookup(scope, path));

  function build(node, scope, into) {
    if (node.nodeType === Node.TEXT_NODE) return into.append(fill(node.textContent, scope));
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const children = (target, inner) => node.childNodes.forEach((child) => build(child, inner, target));
    if (node.localName === "sc-if") {
      if (lookup(scope, node.getAttribute("value").match(WHOLE)[1])) children(into, scope);
      return;
    }
    if (node.localName === "sc-for") {
      for (const item of lookup(scope, node.getAttribute("list").match(WHOLE)[1])) children(into, { ...scope, [node.getAttribute("as")]: item });
      return;
    }
    // Drawings need their own namespace or they stay invisible.
    const element = ["svg", "path"].includes(node.localName) ? document.createElementNS("http://www.w3.org/2000/svg", node.localName) : document.createElement(node.localName);
    for (const { name, value } of node.attributes) {
      if (name === "onclick") {
        const handler = lookup(scope, value.match(WHOLE)[1]);
        element.addEventListener("click", () => { handler(); scope.redraw(); });
      } else element.setAttribute(name, fill(value, scope));
    }
    into.append(element);
    children(element, scope);
  }

  window.mount = (target) => {
    const mock = new Component();
    const redraw = () => {
      target.replaceChildren();
      const scope = { ...mock.renderVals(), true: true, false: false, redraw };
      document.getElementById("template").content.childNodes.forEach((node) => build(node, scope, target));
    };
    redraw();
    return { mock, redraw, show: (mode, step) => { mock.state = { mode, step }; redraw(); } };
  };
}

const page = `<!doctype html>
<meta charset="utf-8">
<title>Mock preview</title>
${head}
<template id="template">${template}</template>
<div id="root"></div>
<script>
class DCLogic { constructor() { this.props = {}; } setState(next) { Object.assign(this.state, next); } }
${logic}
(${runtime})();
const root = document.getElementById("root");
const sheet = new URLSearchParams(location.search).get("sheet");
if (sheet) {
  root.style.cssText = "display:grid;grid-template-columns:640px 640px;gap:8px;background:#000";
  for (const id of sheet.split(",")) {
    const [mode, step] = id.split(":");
    const tile = root.appendChild(document.createElement("div"));
    tile.style.cssText = "width:640px;height:430px;overflow:hidden";
    const inner = tile.appendChild(document.createElement("div"));
    inner.style.cssText = "width:1280px;transform:scale(0.5);transform-origin:0 0";
    window.mount(inner).show(mode, Number(step));
  }
} else {
  window.app = window.mount(root);
}
</script>
`;

mkdirSync(new URL("preview/", import.meta.url), { recursive: true });
writeFileSync(new URL("preview/index.html", import.meta.url), page);
console.log("wrote preview/index.html");
