(() => {
  const seen = globalThis.learnRead?.secrets ?? new WeakSet();
  const HINTS = /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/i;
  const NAMES = /passw|passcode|pwd|cvv|cvc/i;
  const clear = (colour) => /^(transparent|rgba\([^)]*,\s*0\)|[a-z]+\([^)]*\/\s*0\))$/.test(colour);

  function unseen(element) {
    let boxed = element;
    while (boxed.parentElement && getComputedStyle(boxed).display === "contents") boxed = boxed.parentElement;
    if (!boxed.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
    const style = getComputedStyle(element);
    if (parseFloat(style.fontSize) === 0) return true;
    if (clear(style.webkitTextFillColor) && !style.backgroundClip.includes("text") && style.textShadow === "none" && !parseFloat(style.webkitTextStrokeWidth)) return true;
    for (let at = element; at; at = at.parentElement) {
      const { position, overflow, clip, clipPath } = getComputedStyle(at);
      if (position !== "absolute" && position !== "fixed") continue;
      const box = at.getBoundingClientRect();
      const [across, down] = position === "fixed" ? [0, 0] : [scrollX, scrollY];
      if (box.right + across <= 0 || box.bottom + down <= 0) return true;
      if ((box.width <= 1 || box.height <= 1) && (overflow !== "visible" || clip !== "auto" || clipPath !== "none")) return true;
    }
    return false;
  }

  function secret(field) {
    if (field?.tagName !== "INPUT" && field?.tagName !== "TEXTAREA") return false;
    if (HINTS.test(field.getAttribute("autocomplete") ?? "")) return true;
    if (field.tagName !== "INPUT") return false;
    return seen.has(field) || field.type === "password" || NAMES.test(`${field.name} ${field.id}`) || !field.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }

  function text() {
    const chosen = getSelection();
    if (!chosen || chosen.isCollapsed) return String(chosen ?? "");
    const hidden = new Set();
    for (let index = 0; index < chosen.rangeCount; index++) {
      const range = chosen.getRangeAt(index);
      const root = range.commonAncestorContainer;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent && node.data.trim() && range.intersectsNode(node) && !hidden.has(parent) && unseen(parent)) hidden.add(parent);
      }
    }
    if (!hidden.size) return String(chosen);
    const before = [...hidden].map((element) => [element, element.getAttribute("style")]);
    for (const [element] of before) element.style?.setProperty("user-select", "none", "important");
    const visible = String(chosen);
    for (const [element, style] of before) {
      if (style === null) element.removeAttribute("style");
      else element.setAttribute("style", style);
    }
    return visible;
  }

  const remember = (event) => {
    const [at] = event.composedPath();
    if (at?.type === "password") seen.add(at);
  };
  if (!globalThis.learnRead) addEventListener("focusin", remember, true);

  globalThis.learnRead = { secrets: seen, secret, text };
})();
