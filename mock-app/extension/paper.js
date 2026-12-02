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
  `;
  const page = (url) => String(url ?? "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const lightness = (hex) => ([1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).reduce((sum, part, at) => sum + part * [0.299, 0.587, 0.114][at], 0)) / 255;
  function pale(hex) {
    let rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    const brightness = () => (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    while (brightness() < 0.6) rgb = rgb.map((part) => part + (255 - part) * 0.1);
    return `rgb(${rgb.map(Math.round).join(",")})`;
  }
  function blank(style, look) {
    const sheet = make("div", `paper style-${style}`);
    if (look) {
      sheet.style.setProperty("--accent", pale(look.accent));
      if (/^#[0-9a-f]{6}$/i.test(look.paper ?? "") && lightness(look.paper) < 0.35) {
        sheet.style.setProperty("--paper", look.paper);
        sheet.style.setProperty("--ink", "#f1efe9");
      }
    }
    return sheet;
  }
  function build(note, style = note.style || "fold", look = note.look) {
    const sheet = blank(style, look);
    const words = make("div", "words", note.text ?? "");
    const link = make(/^https?:\/\//i.test(note.url) ? "a" : "div", "link", note.url ? `↗ ${page(note.url)}` : "");
    if (!note.url) link.style.display = "none";
    if (link.tagName === "A") Object.assign(link, { href: note.url, title: `${note.title ?? ""}\n${note.url}`, rel: "noreferrer", target: "_self" });
    sheet.append(words, link);
    return { sheet, words, link };
  }
  return { css, blank, build };
})();
