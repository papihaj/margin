globalThis.learnPaper = (() => {
  const FONT = '"Avenir Next",Avenir,-apple-system,system-ui,sans-serif';
  const types = globalThis.learnTypes;
  const css = `
    .paper{--paper:#faf8f3;--ink:#23262d;--second:color-mix(in srgb,var(--accent) 45%,var(--paper));--wash:linear-gradient(var(--paper),var(--paper));position:relative;width:198px;height:198px;box-sizing:border-box;display:flex;flex-direction:column;padding:20px 16px 11px;background:var(--wash);color:var(--ink);text-align:left;font:13px/1.5 ${FONT}}
    .paper *,.paper::before,.paper::after{box-sizing:border-box}
    .paper::before,.paper::after{pointer-events:none}
    .paper .words{position:relative;display:block;flex:1 1 auto;min-height:0;overflow:auto;scrollbar-width:none;margin:0;padding:0;outline:0;white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:plaintext;color:var(--ink);font:13px/1.5 ${FONT}}
    .paper .words::-webkit-scrollbar{display:none}
    .paper .words:empty::before{content:attr(data-hint);opacity:.5}
    .paper .link{position:relative;display:block;flex:none;margin-top:5px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--ink);opacity:.68;font:10px/1.5 ${FONT};text-decoration:underline}
    .paper .link.warn{white-space:normal;opacity:1;color:#d6332b}
    ${types.css}
    .dark .paper{--paper:#23262d;--ink:#f1efe9}
  `;
  const page = (url) => String(url ?? "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  function pale(hex) {
    let rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    const brightness = () => (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    while (brightness() < 0.6) rgb = rgb.map((part) => part + (255 - part) * 0.1);
    return `rgb(${rgb.map(Math.round).join(",")})`;
  }
  function passage(url, text) {
    const lines = String(text ?? "").toWellFormed().split("\n").map((line) => line.trim().split(/\s+/).join(" ")).filter(Boolean);
    if (!lines.length) return url;
    const first = lines[0].split(" ");
    const last = lines.at(-1).split(" ");
    const parts = lines.length === 1 && first.length <= 10 ? [lines[0]] : [first.slice(0, 5).join(" "), last.slice(-5).join(" ")];
    const wanted = parts.map((part) => encodeURIComponent(part.slice(0, 200).toWellFormed()).replace(/-/g, "%2D")).join(",");
    const base = url.split(":~:")[0];
    return `${base}${base.includes("#") ? "" : "#"}:~:text=${wanted}`;
  }
  function blank(style, look) {
    const sheet = make("div", `paper style-${style}`);
    if (look) sheet.style.setProperty("--accent", pale(look.accent));
    return sheet;
  }
  function build(note, style = note.style || "fold", look = note.look) {
    const sheet = blank(style, look);
    const words = make("div", "words", note.text ?? "");
    const link = make(/^https?:\/\//i.test(note.url) ? "a" : "div", "link", note.url ? `↗ ${page(note.url)}` : "");
    if (!note.url) link.style.display = "none";
    if (link.tagName === "A") Object.assign(link, { href: passage(note.url, note.text), title: `${note.title ?? ""}\n${note.url}`, rel: "noreferrer", target: "_self" });
    sheet.append(words, link);
    return { sheet, words, link };
  }
  return { css, blank, build };
})();
