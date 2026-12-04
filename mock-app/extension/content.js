if (!window.__learn?.alive()) {
  try {
    window.__learn?.stop();
  } catch {}
  const ext = globalThis.browser ?? chrome;
  const listeners = new AbortController();
  const FONT = '"Avenir Next",Avenir,-apple-system,system-ui,sans-serif';
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
  const LIMIT = 2000;
  const keepLines = (text) => {
    const lines = (text ?? "").split(/\r\n?|\n/).map((line) => line.trimEnd());
    const indent = lines.reduce((least, line) => (line ? Math.min(least, line.length - line.trimStart().length) : least), Infinity);
    return lines.map((line) => line.slice(indent)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  };

  function shorten(text, most = LIMIT) {
    if (text.length <= most) return { highlight: text };
    let end = text.slice(0, most + 1).search(/\s\S*$/);
    if (end < most - 80) end = /[\uD800-\uDBFF]/.test(text[most - 1]) ? most - 1 : most;
    return { highlight: text.slice(0, end), shortened: true };
  }

  let brush;
  function rgba(css) {
    brush ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    brush.clearRect(0, 0, 1, 1);
    brush.fillStyle = "rgba(0,0,0,0)";
    brush.fillStyle = css;
    brush.fillRect(0, 0, 1, 1);
    return [...brush.getImageData(0, 0, 1, 1).data];
  }
  const hex = (colour) => `#${colour.slice(0, 3).map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
  const solid = (colour) => colour[3] > 200;
  function backing(element) {
    for (let at = element; at; at = at.parentElement) {
      const colour = rgba(getComputedStyle(at).backgroundColor);
      if (solid(colour)) return colour;
    }
    return null;
  }
  function pageLook() {
    try {
      const text = rgba(getComputedStyle(document.body).color);
      const fallback = text[0] + text[1] + text[2] > 500 ? [27, 27, 31, 255] : [255, 255, 255, 255];
      const papers = new Map();
      for (let across = 1; across <= 5; across++) {
        for (let down = 1; down <= 5; down++) {
          const top = document.elementsFromPoint((innerWidth * across) / 6, (innerHeight * down) / 6).find((e) => !e.localName.startsWith("learn-"));
          const colour = hex((top && backing(top)) || backing(document.body) || fallback);
          papers.set(colour, (papers.get(colour) ?? 0) + 1);
        }
      }
      const base = [...papers].sort((a, b) => b[1] - a[1])[0][0];
      const shades = new Map();
      const count = (css, weight) => {
        const colour = rgba(css);
        if (solid(colour)) shades.set(hex(colour), (shades.get(hex(colour)) ?? 0) + weight);
      };
      const theme = document.querySelector('meta[name="theme-color"]')?.content;
      if (theme) count(theme, 40);
      const marks = document.querySelectorAll("a, button, h1, h2, h3, header, nav, mark, strong, summary, svg, svg path, [role=button], [class*=btn], [class*=button], [class*=badge], [class*=tag], [class*=hero], [class*=banner]");
      for (const element of [...marks].slice(0, 900)) {
        if (!element.getClientRects().length) continue;
        const style = getComputedStyle(element);
        count(style.color, 1);
        count(style.backgroundColor, 4);
        if (element instanceof SVGElement) count(style.fill, 2);
        if (parseFloat(style.borderBottomWidth) >= 2) count(style.borderBottomColor, 1);
      }
      const address = (value) => {
        try {
          return new URL(value, location.href).href;
        } catch {
          return null;
        }
      };
      const icons = [...document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i]')].map((link) => address(link.href));
      const cover = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.content;
      return {
        base,
        shades: [...shades],
        icons: [...new Set([...icons.slice(-2), address("/favicon.ico")])].filter(Boolean),
        cover: cover ? address(cover) : null,
      };
    } catch {
      return null;
    }
  }

  function selection() {
    const base = { url: location.href, title: clean(document.title).slice(0, 200), highlight: "", look: pageLook() };
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    const chosen = window.getSelection();
    const [own] = (shadow && chosen?.getComposedRanges?.({ shadowRoots: [shadow] })) || [];
    if (own && !own.collapsed && own.startContainer.getRootNode() === shadow) {
      return { ...base, reason: "Those are the note's own words. Highlight words on the page." };
    }
    const hidden = /^\u2022+$/.test(chosen?.toString() ?? "");
    if (hidden || learnRead.secret(field)) {
      return { ...base, reason: "Margin doesn't read private fields such as passwords." };
    }
    const ordinary = field?.tagName === "TEXTAREA" || (field?.tagName === "INPUT" && ["text", "search"].includes(field.type));
    if (ordinary && field.selectionEnd > field.selectionStart) {
      return { ...base, ...shorten(keepLines(field.value.slice(field.selectionStart, field.selectionEnd))) };
    }
    const visible = learnRead.text();
    const cut = shorten(keepLines(visible));
    if (cut.highlight) return { ...base, ...cut };
    if (!visible.trim() && chosen?.toString().trim()) return { ...base, reason: "Margin doesn't read private or hidden text." };
    if (document.contentType === "application/pdf") return { ...base, pickable: true, reason: "To save from a PDF, right-click your highlight and choose Save as sticky note." };
    return base;
  }

  const SHELL = "all:initial!important;display:block!important;visibility:visible!important;position:fixed!important;direction:ltr!important;" +
    "overflow:visible!important;margin:0!important;border:0!important;padding:0!important;background:none!important;z-index:2147483647!important;";
  const WHOLE = "inset:0!important;width:auto!important;height:auto!important;pointer-events:none!important";

  function raise(host, box, near) {
    host.style.cssText = SHELL + box;
    const at = near?.nodeType === Node.ELEMENT_NODE ? near : near?.parentElement;
    const modal = at?.closest("dialog:modal") ?? [...document.querySelectorAll("dialog:modal")].at(-1);
    const home = modal ?? at?.closest("[popover]:popover-open") ?? document.documentElement;
    if (host.parentNode !== home) {
      home.append(host);
      modal?.addEventListener("close", () => { if (host.isConnected) raise(host, box); }, { once: true, signal: listeners.signal });
    }
    host.popover = "manual";
    try {
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
    } catch {
    }
  }

  let shadow;
  function layer() {
    const { aborted } = listeners.signal;
    if (shadow && (aborted || shadow.host.isConnected)) return shadow;
    const host = document.createElement("learn-notes");
    shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host::backdrop{display:none!important}
      .toast{position:fixed;bottom:18px;right:18px;max-width:300px;padding:11px 16px;border-radius:14px;
        background:#fff;color:#1d1d1f;text-align:left;font:13px/1.45 -apple-system,system-ui,sans-serif;box-shadow:0 0 0 1px rgba(0,0,0,.07),0 12px 30px rgba(0,0,0,.18);animation:in .3s cubic-bezier(.2,.9,.3,1.4)}
      .toast.warn{color:#b3261e}
      .note{all:initial;position:fixed;filter:drop-shadow(0 3px 3px rgba(0,0,0,.22)) drop-shadow(0 12px 14px rgba(0,0,0,.28));pointer-events:auto;animation:rise .3s cubic-bezier(.2,.9,.3,1.3);rotate:-1.5deg}
      .note:focus{outline:0}
      .note .shut{position:absolute;top:3px;right:3px;width:20px;height:20px;padding:0;border:0;border-radius:10px;background:transparent;color:#4b4536;font:11px/20px ${FONT};cursor:pointer}
      .note .style-paperclip~.shut{top:6px;right:28px}
      .note div.words[contenteditable]{cursor:text}
      .note.compact .paper .words{font-size:11px;line-height:1.28}
      .note.compact .paper.style-lined .words{line-height:17px;background:repeating-linear-gradient(transparent 0 16px,color-mix(in srgb,var(--second) 50%,transparent) 16px 17px) local}
      .note.compact .paper.style-legal .words{line-height:17px;background:repeating-linear-gradient(transparent 0 16px,color-mix(in srgb,var(--second) 40%,transparent) 16px 17px) local}
      .note.compact .paper.style-index .words{line-height:17px;background:repeating-linear-gradient(transparent 0 16px,color-mix(in srgb,var(--second) 45%,transparent) 16px 17px) local}
      .note.compact .paper.style-looseleaf .words{line-height:17px;background:repeating-linear-gradient(transparent 0 16px,color-mix(in srgb,var(--accent) 40%,transparent) 16px 17px) local}
      @keyframes rise{from{transform:translateY(24px) rotate(3deg);opacity:0}}
      @keyframes in{from{transform:translateX(30px);opacity:0}}
      @media (prefers-reduced-motion:reduce){.toast,.note{animation:none}}`;
    style.textContent += learnPaper.css;
    shadow.append(style);
    if (!aborted) {
      document.querySelectorAll("learn-notes").forEach((old) => old.remove());
      raise(host, WHOLE);
      new MutationObserver(() => void leaveIfDone()).observe(shadow, { childList: true });
    }
    return shadow;
  }

  let sending = 0;
  const hold = async (message) => {
    sending++;
    try {
      return await ask(message);
    } finally {
      sending--;
      setTimeout(leaveIfDone);
    }
  };
  async function leaveIfDone() {
    const done = () => !listeners.signal.aborted && !sending && shadow?.childElementCount === 1;
    if (!done() || (await ask({ type: "idle" }))?.on !== false || !done()) return;
    stop();
    if (window.__learn === api) delete window.__learn;
  }

  function toast(text, tone) {
    const root = layer();
    if (root.host.isConnected && !root.activeElement) raise(root.host, WHOLE);
    root.querySelector(".toast")?.remove();
    const note = element("div", { className: `toast ${tone ?? ""}`, textContent: text });
    note.setAttribute("role", "status");
    root.append(note);
    setTimeout(() => note.remove(), 4500);
  }

  const ask = async (message) => {
    try {
      return await ext.runtime.sendMessage(message);
    } catch {
      return null;
    }
  };

  const element = (tag, properties, ...children) => {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children);
    return made;
  };

  const TYPING = ["keydown", "keypress", "keyup", "beforeinput", "input", "paste", "copy", "cut", "compositionstart", "compositionupdate", "compositionend"];
  const PRESSES = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "touchend"];

  function keepInView(card) {
    if (!card.isConnected) return;
    for (const [side, size, room] of [["left", card.offsetWidth, innerWidth], ["top", card.offsetHeight, innerHeight]]) {
      card.style[side] = `${Math.max(12, Math.min(parseFloat(card.style[side]), room - size - 12))}px`;
    }
  }

  const SCROLLS = [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"];
  function still(event) {
    const at = event.target;
    if (SCROLLS.includes(event.key) && !at.matches("textarea, button, [contenteditable=plaintext-only]") && at.scrollHeight <= at.clientHeight) {
      event.preventDefault();
    }
  }

  let open;
  let pointer;

  function placeNote(sheet, spot) {
    window.__learnOffer?.dismiss?.();
    const root = layer();
    if (root.host.isConnected) raise(root.host, WHOLE);
    root.querySelectorAll(".note, .toast").forEach((old) => old.remove());
    const shut = element("button", { type: "button", className: "shut", ariaLabel: "Close", title: "Close (Escape)", textContent: "\u2715" });
    const card = element("section", { className: "note", ariaLabel: "Sticky note", tabIndex: -1 }, sheet, shut);
    open = { card, close: () => card.remove() };
    shut.addEventListener("click", (event) => { if (event.isTrusted) card.remove(); });
    for (const type of [...TYPING, ...PRESSES]) card.addEventListener(type, (event) => event.stopPropagation());
    root.append(card);
    card.style.left = `${spot.left}px`;
    card.style.top = `${spot.top}px`;
    keepInView(card);
    new ResizeObserver(() => keepInView(card)).observe(card);
    return card;
  }

  function own(message) {
    const write = () => writer(message);
    const covering = document.fullscreenElement;
    if (covering && covering !== document.documentElement && covering !== document.body) document.exitFullscreen().then(write, write);
    else write();
  }

  function writer({ url, title, kept, style = "fold", look, at, size = 1, compact, dark }) {
    if (open?.own && open.card.isConnected) {
      open.own.focus({ preventScroll: true });
      return caretToEnd(open.own);
    }
    const { sheet, words, link } = learnPaper.build({ url, title, text: kept ?? "" }, style, look);
    words.setAttribute("contenteditable", "plaintext-only");
    words.setAttribute("role", "textbox");
    words.setAttribute("aria-label", "Note");
    words.dataset.hint = "Write your note, then press Enter";
    link.removeAttribute("href");
    sheet.style.zoom = size;
    const spot = at ?? pointer;
    const card = placeNote(sheet, spot ? { left: spot.x + 12, top: spot.y + 12 } : { left: innerWidth / 2 - 99, top: innerHeight / 2 - 99 });
    open.own = words;
    card.classList.toggle("compact", Boolean(compact));
    card.classList.toggle("dark", Boolean(dark));
    card.querySelector(".shut").style.zoom = size;
    let adding = false;
    const tell = (textContent) => Object.assign(link, { textContent, className: "link warn" });
    const add = async (left) => {
      const text = words.innerText.trim();
      if (adding || !text) return;
      if (text.length > LIMIT) return tell(`Too long by ${text.length - LIMIT}. Shorten it to save.`);
      adding = true;
      words.setAttribute("contenteditable", "false");
      const result = await hold({ type: "own-add", url, title, text, look });
      if (result && !result.error) return card.remove();
      adding = false;
      words.setAttribute("contenteditable", "plaintext-only");
      if (!left) {
        words.focus({ preventScroll: true });
        caretToEnd(words);
      }
      tell(result?.error ?? "Lost touch with Margin.");
    };
    open.finish = () => (words.innerText.trim() ? add(true) : card.remove());
    card.addEventListener("input", () => {
      hold({ type: "own-keep", url, text: words.innerText.trim() });
    });
    card.addEventListener("keydown", (event) => {
      if (!event.isTrusted || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        card.remove();
      } else if (event.key === "Enter" && !event.shiftKey && !event.target.matches("button")) {
        event.preventDefault();
        add();
      } else still(event);
    });
    words.focus({ preventScroll: true });
    caretToEnd(words);
  }

  function caretToEnd(words) {
    const chosen = words.getRootNode().getSelection?.() ?? window.getSelection();
    chosen.selectAllChildren(words);
    chosen.collapseToEnd();
  }

  const stop = () => {
    listeners.abort();
    document.querySelectorAll("learn-notes").forEach((old) => old.remove());
    try {
      ext.runtime.onMessage.removeListener(answer);
    } catch {}
  };

  const HANDLERS = {
    selection,
    toast: ({ text, tone }) => toast(text, tone),
    own: (message) => own(message),
  };

  const answer = (message, _sender, reply) => {
    if (!Object.hasOwn(HANDLERS, message.type)) return false;
    reply(HANDLERS[message.type](message) ?? true);
    return false;
  };
  ext.runtime.onMessage.addListener(answer);

  const alive = () => {
    try {
      return Boolean(ext.runtime?.id);
    } catch {
      return false;
    }
  };
  const api = { alive, stop, raise };
  window.__learn = api;
  dispatchEvent(new Event("learn-retire"));
  addEventListener("learn-retire", () => { if (!alive()) stop(); }, { signal: listeners.signal });

  const watch = (target, type, handler) => target.addEventListener(type, handler, { capture: true, signal: listeners.signal });

  watch(window, "focusin", (event) => { if (shadow && event.target === shadow.host) event.stopImmediatePropagation(); });
  watch(window, "focusout", (event) => { if (shadow && event.relatedTarget === shadow.host) event.stopImmediatePropagation(); });

  watch(window, "pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; });

  const finish = () => { if (open?.finish && open.card.isConnected) open.finish(); };
  watch(window, "pointerdown", (event) => { if (event.isTrusted && event.button === 0 && event.target !== shadow?.host) finish(); });
  watch(window, "blur", (event) => {
    if (event.target === window) setTimeout(() => { if (document.activeElement?.matches("iframe:hover")) finish(); });
  });

  watch(window, "keydown", (event) => {
    if (event.isTrusted && event.key === "Escape" && open?.card.isConnected && !event.target?.localName?.startsWith("learn-")) open.close();
  });
  addEventListener("resize", () => { if (open) keepInView(open.card); }, { signal: listeners.signal });

  addEventListener("pageshow", async (event) => {
    if (!event.persisted) return;
    const offer = window.__learnOffer;
    if (alive() && (await ask({ type: "restored" }))?.on) return;
    offer?.stop();
    stop();
    if (window.__learnOffer === offer) delete window.__learnOffer;
    if (window.__learn === api) delete window.__learn;
  }, { signal: listeners.signal });
}
