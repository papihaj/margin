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
  const listeners = new AbortController();
  const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal: listeners.signal });
  const stop = () => {
    listeners.abort();
    dismiss();
  };
  const putAway = () => {
    dismiss();
    changed = false;
  };
  window.__learnOffer = { alive, stop, dismiss: putAway };
  listen(window, "learn-retire", () => { if (!alive()) stop(); });
  let host = null;
  let anchor = null;
  let settling;
  let changed = true;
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
  const lastBox = (boxes) => Array.prototype.findLast.call(boxes, (box) => box.width) ?? boxes[boxes.length - 1];

  const inSight = (boxes, scrolled) => {
    const frame = scrolled === document ? null : scrolled.getBoundingClientRect();
    const top = Math.max(0, frame?.top ?? 0);
    const left = Math.max(0, frame?.left ?? 0);
    const bottom = Math.min(innerHeight, frame?.bottom ?? innerHeight);
    const right = Math.min(innerWidth, frame?.right ?? innerWidth);
    return Array.prototype.some.call(boxes, (box) => box.bottom > top && box.top < bottom && box.right > left && box.left < right);
  };

  const typing = (node) => {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const field = element?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");
    return Boolean(field && field.getAttribute("aria-readonly") !== "true");
  };

  function highlight(chosen) {
    if (!chosen?.rangeCount) return null;
    const [found] = (roots.length && chosen.getComposedRanges?.({ shadowRoots: roots })) || [];
    if (!found) return chosen.isCollapsed ? null : chosen.getRangeAt(0);
    const range = document.createRange();
    range.setStart(found.startContainer, found.startOffset);
    range.setEnd(found.endContainer, found.endOffset);
    return range.collapsed ? null : range;
  }

  function show(scrolled) {
    dismiss();
    changed = false;
    if (!alive() || listeners.signal.aborted) return;
    const covering = document.fullscreenElement;
    if (covering && covering !== document.documentElement && covering !== document.body) return;
    const chosen = window.getSelection();
    const field = document.activeElement;
    const reading = field?.matches?.('textarea[aria-readonly="true"]') && field.selectionEnd - field.selectionStart > 1 && pointer;
    const range = reading ? null : highlight(chosen);
    if (!reading && (!range || typing(range.startContainer) || typing(field))) return;
    if (!reading && !scrolled && (chosen.toString() || range.toString()).trim().length < 2) return;
    const boxes = reading ? [{ top: pointer.y - 12, bottom: pointer.y + 4, left: pointer.x, right: pointer.x, width: 1 }] : range.getClientRects();
    const last = lastBox(boxes);
    if (!last || !last.width) return;
    if (range) anchor = { range, top: last.top, left: last.left };
    if (scrolled && !inSight(boxes, scrolled)) return;

    document.querySelectorAll("learn-offer").forEach((old) => old.remove());
    host = document.createElement("learn-offer");
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host::backdrop{display:none!important}
      div{position:fixed;display:flex;gap:6px;animation:in .18s ease-out}
      button{display:flex;align-items:center;gap:8px;height:32px;padding:0 14px 0 11px;border:0;border-radius:999px;white-space:nowrap;
        background:#fff;color:#1d1d1f;font:600 12.5px -apple-system,system-ui,sans-serif;letter-spacing:normal;text-transform:none;cursor:pointer;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 8px 22px rgba(0,0,0,.2)}
      button:hover{background:#f2f2f4}
      i{width:13px;height:13px;border-radius:2px 2px 6px 2px;background:#ffd84d}
      @keyframes in{from{transform:translateY(6px);opacity:0}}`;
    const bar = document.createElement("div");
    bar.addEventListener("mousedown", (event) => event.preventDefault());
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
        }
      });
      return button;
    };
    bar.append(action("save", document.createElement("i"), "Save note"));
    shadow.append(style, bar);
    window.__learn.raise(host, "left:0!important;top:0!important;width:0!important;height:0!important", range?.startContainer ?? field);
    const width = bar.offsetWidth;
    const across = document.documentElement.clientWidth || innerWidth;
    const below = last.bottom + 8;
    const top = below + 40 > innerHeight ? boxes[0].top - 42 : below;
    bar.style.left = `${Math.max(8, Math.min(last.right - width / 2, across - width - 8))}px`;
    bar.style.top = `${Math.max(8, Math.min(top, innerHeight - 42))}px`;
  }

  const ours = (event) => event.target?.localName?.startsWith("learn-");
  let pointer;
  listen(window, "mouseup", (event) => { pointer = { x: event.clientX, y: event.clientY }; }, { capture: true });
  const lookSoon = (event) => {
    roots = event.composedPath().filter((node) => node instanceof ShadowRoot);
    setTimeout(() => { if (changed) show(); }, 10);
  };
  listen(window, "mouseup", (event) => { if (!ours(event) && !event[navigator.platform.startsWith("Win") ? "ctrlKey" : "metaKey"]) lookSoon(event); }, { capture: true });
  listen(window, "keyup", (event) => { if (!ours(event) && (event.shiftKey || event.key === "Shift")) lookSoon(event); }, { capture: true });
  listen(window, "keydown", (event) => { if (event.key === "Escape") putAway(); }, { capture: true });
  listen(window, "scroll", ({ target }) => {
    if (host && !anchor) return hide();
    if (!anchor) return;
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
  listen(document, "selectionchange", () => {
    changed = true;
    dismiss();
  });
}
