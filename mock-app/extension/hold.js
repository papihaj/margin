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
    if (Math.hypot(event.clientX - start[0], event.clientY - start[1]) < 5 && event.detail < 2) return;
    waiting = setTimeout(() => {
      if (!changed || !alive()) return;
      let field = document.activeElement;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      if (field?.type === "password") return;
      const boxed = typeof field?.selectionStart === "number" ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
      const text = boxed || String(getSelection());
      if (text.trim().length < 2 || /^\u2022+$/.test(text.trim())) return;
      try {
        ext.runtime.sendMessage({ type: "held", text }).catch(() => {});
      } catch {}
    }, event.detail >= 2 ? 450 : 30);
  }, true);
})();
