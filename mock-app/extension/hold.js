(() => {
  const ext = globalThis.browser ?? chrome;
  const alive = () => {
    try {
      return Boolean(ext.runtime?.id);
    } catch {
      return false;
    }
  };
  if (window.__learnHold?.()) return;
  window.__learnHold = alive;
  const BUSY = "a[href], button, input, textarea, select, label, summary, video, audio, canvas, embed, object, [contenteditable]:not([contenteditable=false]), [onclick], [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=option], [role=row], [role=gridcell], [role=treeitem], [role=textbox]";
  const written = (element, x, y) => [...element.childNodes].some((node) => {
    if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
  });
  const blank = (event) => {
    const path = event.composedPath();
    const [at] = path;
    if (!(at instanceof Element) || path.some((node) => node.matches?.(BUSY))) return false;
    return getComputedStyle(at).cursor !== "pointer" && !written(at, event.clientX, event.clientY);
  };
  const send = (message) => {
    try {
      ext.runtime.sendMessage(message).catch(() => {});
    } catch {}
  };
  let from = null;
  let changed = false;
  let waiting;
  addEventListener("selectionchange", () => { changed = true; }, true);
  addEventListener("mousedown", (event) => {
    clearTimeout(waiting);
    changed = false;
    from = event.isTrusted && event.button === 0 && !event.target?.localName?.startsWith("learn-") ? [event.clientX, event.clientY] : null;
  }, true);
  addEventListener("mouseup", (event) => {
    const start = from;
    from = null;
    if (!start || !event.isTrusted || !event.metaKey) return;
    const clicked = Math.hypot(event.clientX - start[0], event.clientY - start[1]) < 5;
    if (clicked && event.detail < 2) return;
    if (clicked && blank(event)) {
      if (event.detail !== 2 || !alive()) return;
      getSelection()?.removeAllRanges();
      send({ type: "blank", at: window === top ? { x: event.clientX, y: event.clientY } : null });
      return;
    }
    waiting = setTimeout(() => {
      if (!changed || !alive()) return;
      let field = document.activeElement;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      if (field?.type === "password") return;
      const boxed = typeof field?.selectionStart === "number" ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
      const text = boxed || String(getSelection());
      if (text.trim().length < 2 || /^\u2022+$/.test(text.trim())) return;
      send({ type: "held", text });
    }, event.detail >= 2 ? 450 : 30);
  }, true);
})();
