(() => {
  const ext = globalThis.browser ?? chrome;
  let from = null;
  addEventListener("mousedown", (event) => {
    from = event.isTrusted && event.button === 0 && !event.target?.localName?.startsWith("learn-") ? [event.clientX, event.clientY] : null;
  }, true);
  addEventListener("mouseup", (event) => {
    const start = from;
    from = null;
    if (!start || !event.isTrusted || !event.metaKey) return;
    if (Math.hypot(event.clientX - start[0], event.clientY - start[1]) < 5 && event.detail < 2) return;
    setTimeout(() => {
      let field = document.activeElement;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      if (field?.type === "password") return;
      const boxed = typeof field?.selectionStart === "number" ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
      const text = (boxed || String(getSelection())).trim();
      if (text.length < 2 || /^\u2022+$/.test(text)) return;
      try {
        ext.runtime.sendMessage({ type: "held", text }).catch(() => {});
      } catch {}
    });
  }, true);
})();
