// Shows a small "Save card" button beside text you highlight, in tabs
// that are on. Highlighting alone saves and sends nothing; the page's text is only read
// when a button is clicked.
if (!window.__learnOffer?.alive()) {
  try {
    window.__learnOffer?.stop();
  } catch {}
  const ext = globalThis.browser ?? chrome;
  const alive = () => {
    try {
      return Boolean(ext.runtime?.id);
    } catch {
      return false;
    }
  };
  // Removes this copy completely, so a newer one can take its place.
  const listeners = new AbortController();
  const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal: listeners.signal });
  const stop = () => {
    listeners.abort();
    dismiss();
  };
  // Dismissed until the highlight changes. Also called when a card takes over.
  const putAway = () => {
    dismiss();
    changed = false;
  };
  window.__learnOffer = { alive, stop, dismiss: putAway };
  listen(window, "learn-retire", () => { if (!alive()) stop(); });
  let host = null;
  // The highlight the buttons belong to, and where its last line was. Kept while they wait out a scroll.
  let anchor = null;
  let settling;
  // Whether the highlight has changed since it was last looked at.
  let changed = true;
  // The open shadow roots the reader last pointed or typed in, where a highlight may be.
  let roots = [];

  const hide = () => {
    host?.remove();
    host = null;
  };
  const dismiss = () => {
    clearTimeout(settling);
    anchor = null;
    hide();
  };
  const lastBox = (boxes) => boxes[boxes.length - 1];

  const inSight = (boxes, scrolled) => {
    const frame = scrolled === document ? null : scrolled.getBoundingClientRect();
    const top = Math.max(0, frame?.top ?? 0);
    const left = Math.max(0, frame?.left ?? 0);
    const bottom = Math.min(innerHeight, frame?.bottom ?? innerHeight);
    const right = Math.min(innerWidth, frame?.right ?? innerWidth);
    return Array.prototype.some.call(boxes, (box) => box.bottom > top && box.top < bottom && box.right > left && box.left < right);
  };

  // Text being typed by the reader is left alone.
  const typing = (node) => {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return Boolean(element?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])"));
  };

  // Inside a shadow root the selection reports itself as empty unless that root is named.
  function highlight(chosen) {
    if (!chosen?.rangeCount) return null;
    const [found] = (roots.length && chosen.getComposedRanges?.({ shadowRoots: roots })) || [];
    if (!found) return chosen.isCollapsed ? null : chosen.getRangeAt(0);
    const range = document.createRange();
    range.setStart(found.startContainer, found.startOffset);
    range.setEnd(found.endContainer, found.endOffset);
    return range.collapsed ? null : range;
  }

  // `scrolled` is given when the buttons come back after a scroll moved the same highlight.
  function show(scrolled) {
    dismiss();
    changed = false;
    if (!alive() || listeners.signal.aborted) return;
    const chosen = window.getSelection();
    const range = highlight(chosen);
    if (!range || typing(range.startContainer) || typing(document.activeElement)) return;
    if (!scrolled && (chosen.toString() || range.toString()).trim().length < 2) return;
    const boxes = range.getClientRects();
    const last = lastBox(boxes);
    if (!last || !last.width) return;
    anchor = { range, top: last.top, left: last.left };
    if (scrolled && !inSight(boxes, scrolled)) return;

    document.querySelectorAll("learn-offer").forEach((old) => old.remove());
    host = document.createElement("learn-offer");
    // Closed, so the page's own scripts cannot reach the buttons.
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host::backdrop{display:none!important}
      div{position:fixed;display:flex;gap:6px;animation:in .18s ease-out}
      button{display:flex;align-items:center;gap:8px;height:34px;padding:0 14px 0 10px;border:1px solid #1d57c9;border-radius:8px;white-space:nowrap;
        background:#1d57c9;color:#fff;font:600 13px "Avenir Next",Avenir,-apple-system,system-ui,sans-serif;letter-spacing:normal;text-transform:none;cursor:pointer;box-shadow:0 8px 22px rgba(11,19,43,.35)}
      button:hover{background:#1747a6}
      i{width:20px;height:14px;border-radius:2px;background:linear-gradient(transparent 3px,#d92d35 3px 5px,transparent 5px),repeating-linear-gradient(transparent 0 3px,#a7c5f2 3px 4px),#fff}
      @keyframes in{from{transform:translateY(6px);opacity:0}}`;
    const bar = document.createElement("div");
    // Pressing a button must not clear the highlight.
    bar.addEventListener("mousedown", (event) => event.preventDefault());
    // Nor reach the page, where a menu that closes on an outside press would take the highlight with it.
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "touchend"]) {
      bar.addEventListener(type, (event) => event.stopPropagation());
    }
    const action = (type, ...content) => {
      const button = document.createElement("button");
      button.type = "button";
      button.append(...content);
      button.addEventListener("click", async (event) => {
        if (!event.isTrusted) return;
        dismiss();
        try {
          await ext.runtime.sendMessage({ type });
        } catch {
          // The extension was reloaded. Reloading the page brings the buttons back to life.
        }
      });
      return button;
    };
    bar.append(action("save", document.createElement("i"), "Save card"));
    shadow.append(style, bar);
    window.__learn.raise(host, "left:0!important;top:0!important;width:0!important;height:0!important", range.startContainer);
    const width = bar.offsetWidth;
    // The width without the scrollbar, where the page has one.
    const across = document.documentElement.clientWidth || innerWidth;
    const below = last.bottom + 8;
    const top = below + 40 > innerHeight ? boxes[0].top - 42 : below;
    bar.style.left = `${Math.max(8, Math.min(last.right - width / 2, across - width - 8))}px`;
    bar.style.top = `${Math.max(8, Math.min(top, innerHeight - 42))}px`;
  }

  // Wait until the highlight is finished, whether made with the mouse or the keyboard.
  // Clicks and typing on Learn's own button, card or deck are not a new highlight.
  const ours = (event) => event.target?.localName?.startsWith("learn-");
  const lookSoon = (event) => {
    roots = event.composedPath().filter((node) => node instanceof ShadowRoot);
    setTimeout(() => { if (changed) show(); }, 10);
  };
  listen(window, "mouseup", (event) => { if (!ours(event)) lookSoon(event); }, { capture: true });
  listen(window, "keyup", (event) => { if (!ours(event) && (event.shiftKey || event.key === "Shift")) lookSoon(event); }, { capture: true });
  listen(window, "keydown", (event) => { if (event.key === "Escape") putAway(); }, { capture: true });
  listen(window, "scroll", ({ target }) => {
    if (!anchor) return;
    // Only a scroll of the page, or of a box that holds the highlight, can move it.
    const { range } = anchor;
    if (target !== document && !target.contains(range.startContainer) && !target.contains(range.endContainer)) return;
    if (host) {
      const now = lastBox(range.getClientRects());
      if (now && Math.abs(now.top - anchor.top) < 1 && Math.abs(now.left - anchor.left) < 1) return;
      hide();
    }
    clearTimeout(settling);
    settling = setTimeout(show, 200, target);
  }, { passive: true, capture: true });
  // Reading the highlight's words is slow for a long one, so it waits until the highlight is finished.
  listen(document, "selectionchange", () => {
    changed = true;
    dismiss();
  });
}
