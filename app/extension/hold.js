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
  const HELD = navigator.platform.startsWith("Win") ? "ctrlKey" : "metaKey";
  const send = (message) => {
    try {
      ext.runtime.sendMessage(message).catch(() => {});
    } catch {}
  };
  const pick = (start, end) => {
    const first = document.caretRangeFromPoint?.(...start);
    const last = document.caretRangeFromPoint?.(...end);
    if (first && last) getSelection().setBaseAndExtent(first.startContainer, first.startOffset, last.startContainer, last.startOffset);
  };
  const stay = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  let linked = false;
  let from = null;
  let changed = false;
  let waiting;
  addEventListener("selectionchange", () => { changed = true; }, true);
  addEventListener("mousedown", (event) => {
    clearTimeout(waiting);
    changed = false;
    from = event.isTrusted && event.button === 0 && event[HELD] && !event.target?.localName?.startsWith("learn-") ? [event.clientX, event.clientY] : null;
    linked = Boolean(from) && event.composedPath().some((node) => node.matches?.("a[href]"));
  }, true);
  addEventListener("dragstart", (event) => { if (linked) event.preventDefault(); }, true);
  addEventListener("mouseup", (event) => {
    const start = from;
    const onLink = linked;
    from = null;
    linked = false;
    if (!start || !event.isTrusted || !event[HELD]) return;
    const clicked = Math.hypot(event.clientX - start[0], event.clientY - start[1]) < 5;
    if (onLink && !clicked) {
      pick(start, [event.clientX, event.clientY]);
      addEventListener("click", stay, true);
      setTimeout(() => removeEventListener("click", stay, true));
    }
    if (clicked && event.detail < 2) return;
    waiting = setTimeout(() => {
      if (!changed || !alive()) return;
      let field = document.activeElement;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      if (learnRead.secret(field)) return;
      const boxed = typeof field?.selectionStart === "number" ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
      const text = boxed || learnRead.text();
      if (text.trim().length < 2 || /^\u2022+$/.test(text.trim())) return;
      send({ type: "held", text });
    }, event.detail >= 2 ? 450 : 30);
  }, true);
})();
