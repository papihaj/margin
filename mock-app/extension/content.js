// Reads the highlight and the text around it when asked, and shows small notes on the page.
// It may be injected more than once, so everything lives behind one guard.
// A copy left behind by a reloaded extension no longer counts.
if (!window.__learn?.alive()) {
  try {
    window.__learn?.stop();
  } catch {}
  const ext = globalThis.browser ?? chrome;
  // Aborted when this copy is stopped. Replies that arrive later must leave the page alone.
  const listeners = new AbortController();
  const SKIP = "script, style, noscript, template, textarea, select, svg, learn-notes";
  // An installed font, so nothing has to be loaded.
  const FONT = '"Avenir Next",Avenir,-apple-system,system-ui,sans-serif';
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();

  // Every stretch of readable text, grouped by the box it sits in. This works on pages
  // built from paragraphs, from plain boxes or from tables.
  function blocks() {
    const { body } = document;
    if (!body) return [];
    const boxes = new Map();
    const isBox = new Map();
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim() || node.parentElement.closest(SKIP)) continue;
      let box = node.parentElement;
      while (box !== body) {
        if (!isBox.has(box)) isBox.set(box, !/^(inline|contents|ruby)/.test(getComputedStyle(box).display));
        if (isBox.get(box)) break;
        box = box.parentElement;
      }
      if (!boxes.has(box)) boxes.set(box, []);
      boxes.get(box).push(node);
    }
    return [...boxes]
      .map(([element, nodes]) => ({ element, nodes, text: clean(nodes.map((n) => n.data).join("")) }))
      .filter((block) => block.text);
  }
  const visible = ({ element }) => element.checkVisibility?.() !== false;

  // A slice of a long passage that still has the highlight in the middle of it.
  function around(text, highlight, size = 4000) {
    if (text.length <= size) return text;
    const at = Math.max(0, text.indexOf(highlight));
    const start = Math.max(0, Math.min(at - Math.floor((size - highlight.length) / 2), text.length - size));
    return text.slice(start, start + size);
  }

  // Cut between words where there is one near the end, and never inside a character.
  function shorten(text, most = 500) {
    if (text.length <= most) return { highlight: text };
    let end = text.lastIndexOf(" ", most);
    if (end < most - 80) end = /[\uD800-\uDBFF]/.test(text[most - 1]) ? most - 1 : most;
    return { highlight: text.slice(0, end), shortened: true };
  }

  // Inputs that hold no typed text.
  const UNTYPED = ["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"];

  // The selected text plus the box around it, its neighbours, and the heading above.
  function selection() {
    const base = { url: location.href, title: clean(document.title).slice(0, 200), highlight: "", context: "" };
    const field = document.activeElement;
    const chosen = window.getSelection();
    const [own] = (shadow && chosen?.getComposedRanges?.({ shadowRoots: [shadow] })) || [];
    if (own && !own.collapsed && own.startContainer.getRootNode() === shadow) {
      return { ...base, reason: "Those are Learn's own words. Highlight words on the page." };
    }
    // Only ordinary text fields are read. Passwords and other private fields never are.
    const ordinary = field?.matches?.("textarea, input:not([type]), input[type=text], input[type=search]");
    if (field?.tagName === "INPUT" && !ordinary && !UNTYPED.includes(field.type)) {
      return { ...base, reason: "Learn doesn't read private fields such as passwords." };
    }
    if (ordinary && field.selectionEnd > field.selectionStart) {
      const cut = shorten(clean(field.value.slice(field.selectionStart, field.selectionEnd)));
      return { ...base, ...cut, context: around(clean(field.value), cut.highlight) };
    }
    const cut = shorten(clean(chosen?.toString()));
    const { highlight } = cut;
    if (!highlight) {
      return field?.tagName === "IFRAME" ? { ...base, reason: "Learn can't read text inside an embedded frame yet." } : base;
    }
    const anchor = chosen.getRangeAt(0).startContainer;
    const all = blocks().filter(visible);
    // The innermost box holding the start of the highlight.
    const at = all.findIndex((block) => block.nodes.some((node) => node === anchor || anchor.contains?.(node)));
    const near = at < 0 ? [] : all.slice(Math.max(0, at - 1), at + 2);
    const heading = at < 0 ? null : all.slice(0, at).reverse().find((b) => /^H[1-4]$/.test(b.element.tagName));
    if (heading && !near.includes(heading)) near.unshift(heading);
    let context = near.map((block) => block.text).join("\n");
    if (!context.includes(highlight)) context = `${highlight}\n${context}`;
    return { ...base, ...cut, context: around(context, highlight) };
  }

  // Nothing the page styles can hide, move or mirror Learn's own elements.
  const SHELL = "all:initial!important;display:block!important;visibility:visible!important;position:fixed!important;direction:ltr!important;" +
    "overflow:visible!important;margin:0!important;border:0!important;padding:0!important;background:none!important;z-index:2147483647!important;";
  const WHOLE = "inset:0!important;width:auto!important;height:auto!important;pointer-events:none!important";

  // Puts an element of Learn above the page's dialogs and popups. Everything outside a modal
  // dialog cannot be clicked, and a click outside a popup closes it, so it goes inside those.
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
      // Without popovers it stays where the page's stacking order puts it.
    }
  }

  let shadow;
  function layer() {
    // A stopped copy keeps drawing on a layer that is no longer, or never was, on the page.
    const { aborted } = listeners.signal;
    if (shadow && (aborted || shadow.host.isConnected)) return shadow;
    const host = document.createElement("learn-notes");
    // Closed, so the page cannot read what Learn writes or which words matched.
    shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host::backdrop{display:none!important}
      .words,.earlier p{unicode-bidi:plaintext}
      .toast{position:fixed;bottom:18px;right:18px;max-width:300px;padding:30px 16px 12px;border:1px solid #b8c4da;border-radius:8px;
        background:linear-gradient(transparent 20px,#d92d35 20px 22px,transparent 22px),#fff;color:#14213d;text-align:left;
        font:14px/1.45 ${FONT};box-shadow:0 12px 30px rgba(11,19,43,.28);animation:in .3s cubic-bezier(.2,.9,.3,1.4)}
      .toast.warn{border-color:#d92d35}
      .toast small{position:absolute;top:3px;left:16px;font-size:10.5px;color:#556080}
      .card{all:initial;position:fixed;width:min(272px,100vw - 24px);min-height:min(179px,100vh - 24px);max-height:calc(100vh - 24px);box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;
        border:1px solid #b8c4da;border-radius:7px;background:#fff;color:#14213d;text-align:left;pointer-events:auto;box-shadow:0 22px 50px rgba(11,19,43,.35);animation:rise .35s cubic-bezier(.2,.9,.3,1.3)}
      .card header{position:relative;flex:none;height:34px;box-sizing:border-box;border-bottom:2px solid #d92d35}
      .card .shut{position:absolute;top:5px;right:5px;width:24px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:#7a84a0;font:13px/22px ${FONT};cursor:pointer}
      .card .shut:hover,.card .shut:focus-visible{background:rgba(29,87,201,.12);color:#14213d}
      .card .sides{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:repeating-linear-gradient(transparent 0 19px,#a7c5f2 19px 20px,transparent 20px 21px) local}
      .card .words{display:block;margin:0;padding:0 14px;min-height:21px;outline:0;cursor:text;white-space:pre-wrap;overflow-wrap:anywhere;font:15px/21px ${FONT}}
      .card .words:hover{background-color:rgba(29,87,201,.06)}
      .card .words:focus{background-color:rgba(29,87,201,.12);box-shadow:inset 3px 0 0 #1d57c9}
      .card .answer{color:#2a4a8a}
      .card .words[data-hint]:empty::before{content:attr(data-hint);color:#8a93ad}
      .card .earlier{margin:8px 10px 0;padding:6px 8px 8px;border:1px solid #a7c5f2;border-left:3px solid #d92d35;border-radius:6px;font:13px/18px ${FONT}}
      .card .earlier p{margin:0 0 3px;white-space:pre-wrap;overflow-wrap:anywhere}
      .card .earlier .label{font-size:11px;color:#556080}
      .card .earlier div{display:flex;gap:8px;margin-top:6px}
      .card .earlier button{flex:1;padding:4px 6px;border:1px solid #1d57c9;border-radius:6px;background:#fff;color:#1d57c9;font:600 12px/18px ${FONT};cursor:pointer}
      .card .earlier .mine{background:#1d57c9;color:#fff}
      .card footer{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;height:37px;padding:0 8px 0 14px}
      .card small{font:11px/1.35 ${FONT};color:#556080}
      .card small.warn{color:#d92d35}
      .card .message{flex:1;margin:0;padding:0 14px;font:15px/21px ${FONT};background:repeating-linear-gradient(transparent 0 19px,#a7c5f2 19px 20px,transparent 20px 21px)}
      .card:focus,.card .sides:focus{outline:0}
      .card .check{flex:none;width:30px;height:30px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;background:#1f9d55;cursor:pointer;box-shadow:0 6px 16px rgba(31,157,85,.45)}
      .card .check:hover,.card .check:focus-visible{background:#17803f;transform:scale(1.08)}
      .card .check[aria-disabled=true]{opacity:.35;cursor:default}
      .card .check::after{content:"";width:6px;height:12px;border:solid #fff;border-width:0 3px 3px 0;transform:translate(0,-2px) rotate(45deg)}
      @keyframes rise{from{transform:translateY(24px) rotate(2deg);opacity:0}}
      .writer{position:relative;flex:1;min-height:143px;margin:0;background:repeating-linear-gradient(transparent 0 19px,#a7c5f2 19px 20px,transparent 20px 21px)}
      .writer svg{position:absolute;left:0;top:0;width:100%;height:105px;overflow:visible}
      .writer .word{fill:none;stroke:#2a4a8a;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
      .writer .word.first{stroke:#14213d;stroke-width:1.7}
      .writer .pencil{filter:drop-shadow(0 3px 3px rgba(11,19,43,.3))}
      .writer p{position:absolute;right:12px;bottom:10px;margin:0;font:11px/1.35 ${FONT};color:#556080}
      @keyframes in{from{transform:translateX(30px);opacity:0}}
      @media (prefers-reduced-motion:reduce){.toast,.card{animation:none;transition:none}}`;
    shadow.append(style);
    if (!aborted) {
      document.querySelectorAll("learn-notes").forEach((old) => old.remove());
      raise(host, WHOLE);
      new MutationObserver(() => void leaveIfDone()).observe(shadow, { childList: true });
    }
    return shadow;
  }

  // Words on their way to the service, and cards with typed words not yet sent.
  let sending = 0;
  const due = new Set();
  const hold = async (message) => {
    sending++;
    try {
      return await ask(message);
    } finally {
      sending--;
      setTimeout(leaveIfDone);
    }
  };
  // An off tab is left as it was once nothing of Learn shows there.
  async function leaveIfDone() {
    const done = () => !listeners.signal.aborted && !sending && !due.size && shadow?.childElementCount === 1;
    if (!done() || (await ask({ type: "idle" }))?.on !== false || !done()) return;
    stop();
    if (window.__learn === api) delete window.__learn;
  }

  function toast(text, tone) {
    const root = layer();
    // Raising takes the focus out, so not while the reader is in a card.
    if (root.host.isConnected && !root.activeElement) raise(root.host, WHOLE);
    root.querySelector(".toast")?.remove();
    const note = document.createElement("div");
    note.className = `toast ${tone ?? ""}`;
    note.setAttribute("role", "status");
    const label = document.createElement("small");
    label.textContent = "Learn";
    note.append(label, text);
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

  const line = (className, text) => Object.assign(document.createElement("p"), { className, textContent: text });

  // Kept from the page when they happen on a card, so typing there does not set off its shortcuts.
  const TYPING = ["keydown", "keypress", "keyup", "beforeinput", "input", "paste", "copy", "cut", "compositionstart", "compositionupdate", "compositionend"];
  const PRESSES = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "touchend"];

  // The card on the page, what Enter and Escape do to it while the focus is on the page,
  // and whether the reader has stayed put since asking for it.
  let open;

  // A card beside the highlight: first being written, then yours to change and check.
  // It takes the spot it is given, when there is one.
  function placeCard(spot) {
    window.__learnOffer?.dismiss?.();
    const root = layer();
    if (root.host.isConnected) raise(root.host, WHOLE);
    root.querySelectorAll(".card, .toast").forEach((old) => old.remove());
    const shut = element("button", { type: "button", className: "shut", ariaLabel: "Put this card away", title: "Put away (Escape). It waits for your check.", textContent: "\u2715" });
    const card = element("section", { className: "card writing", ariaLabel: "Your new card", tabIndex: -1 }, element("header", {}, shut), writer());
    const held = { card, fresh: true, add: null, close: () => { card.remove(); } };
    open = held;
    shut.addEventListener("click", (event) => { if (event.isTrusted) held.close(); });
    card.addEventListener("keydown", (event) => {
      if (!event.isTrusted || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        // Also keeps a dialog the page has open from closing.
        event.preventDefault();
        if (event.target.isContentEditable) event.target.blur();
        else held.close();
      } else if (event.key === "Enter" && !event.shiftKey && !event.target.matches("button")) {
        event.preventDefault();
        held.add?.();
      } else still(event);
    });
    // Kept on the card, so typing or pressing there does not set off the page's own shortcuts or close its menus.
    for (const type of [...TYPING, ...PRESSES]) card.addEventListener(type, (event) => event.stopPropagation());
    const chosen = window.getSelection();
    const rect = chosen?.rangeCount ? chosen.getRangeAt(0).getBoundingClientRect() : null;
    const from = rect?.width ? rect : null;
    const left = spot?.left ?? (from ? from.left + from.width / 2 - 140 : innerWidth);
    card.style.left = `${Math.max(12, Math.min(left, innerWidth - 292))}px`;
    root.append(card);
    // Below the highlight if the whole card fits there, otherwise above it.
    const settle = () => {
      const under = from ? from.bottom + 14 : innerHeight;
      const wanted = spot?.top ?? (!from || under + card.offsetHeight + 12 <= innerHeight ? under : from.top - card.offsetHeight - 14);
      card.style.top = `${wanted}px`;
      keepInView(card);
    };
    settle();
    // Typing and a smaller window both change the card's size.
    new ResizeObserver(() => keepInView(card)).observe(card);
    return { card, settle, held };
  }

  function keepInView(card) {
    if (!card.isConnected) return;
    for (const [side, size, room] of [["left", card.offsetWidth, innerWidth], ["top", card.offsetHeight, innerHeight]]) {
      card.style[side] = `${Math.max(12, Math.min(parseFloat(card.style[side]), room - size - 12))}px`;
    }
  }

  const SCROLLS = [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"];
  // On a part of Learn that cannot scroll, a scrolling key would move the page behind it.
  function still(event) {
    const at = event.target;
    if (SCROLLS.includes(event.key) && !at.matches("textarea, button, [contenteditable=plaintext-only]") && at.scrollHeight <= at.clientHeight) {
      event.preventDefault();
    }
  }

  async function toStack(card) {
    card.inert = true;
    const from = card.getBoundingClientRect();
    const cx = from.left + from.width / 2;
    const cy = from.top + from.height / 2;
    const frame = Math.max(0, outerHeight - innerHeight);
    const x = Math.max(innerWidth - 40, (screen.availLeft ?? 0) + screen.availWidth - 190 - screenX) - cx;
    const y = Math.max(innerHeight - 20, (screen.availTop ?? 0) + screen.availHeight - 140 - screenY - frame) - cy;
    card.style.animation = "none";
    await card.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: "translateY(-18px) scale(.94) rotate(-4deg)", opacity: 1, offset: 0.2 },
        { transform: `translate(${x * 0.75}px,${y * 0.75}px) scale(.5) rotate(6deg)`, opacity: 1, offset: 0.75 },
        { transform: `translate(${x}px,${y}px) scale(.3) rotate(9deg)`, opacity: 0 },
      ],
      { duration: 650, easing: "cubic-bezier(.5,0,.75,.6)", fill: "forwards" },
    ).finished.catch(() => {});
    card.remove();
  }

  const NOT_YET = "Not saved yet. Learn kept your words here. Save the same highlight again to pick them up.";
  const KEPT_FOR_LATER = "Not saved yet. Learn kept your words and will show them again.";

  // The finished card. Either side can be rewritten before the green check adds it.
  // `made.typed` holds words typed earlier that the service never confirmed.
  function review(card, made, { shortened } = {}) {
    const { id } = made.card;
    // The words the service has, as far as this card knows.
    let base = { question: made.card.question, answer: made.card.answer };
    const earlier = made.typed && !made.conflict ? made.typed : null;
    const side = (name, label) => {
      const field = element("div", { className: `words ${name}`, textContent: (earlier ?? base)[name], role: "textbox", ariaLabel: label });
      field.setAttribute("contenteditable", "plaintext-only");
      return field;
    };
    const question = side("question", "Question");
    const answer = side("answer", "Answer");
    const sides = element("div", { className: "sides", tabIndex: -1 }, question, answer);
    const first = earlier
      ? "Your words from before. Press the check to add it"
      : shortened ? "Your highlight was long, so only its first part was used" : "Click the words to change them";
    const hint = element("small", { textContent: first });
    const check = element("button", { type: "button", className: "check", ariaLabel: "Add to your cards", title: "Add to your cards (Enter)" });
    const words = () => ({ question: question.innerText.trim(), answer: answer.innerText.trim() });
    const problem = () => {
      for (const [name, text] of Object.entries(words())) {
        if (!text) return `The ${name} is empty.`;
        const over = text.length - made.limits[name];
        if (over > 0) return `Shorten the ${name} by ${over}.`;
      }
      return "";
    };
    const tell = (text, warn) => Object.assign(hint, { textContent: text, className: warn ? "warn" : "" });
    let soon;
    let again;
    let adding = false;
    let choosing = false;
    let edited = false;
    // When the reader last changed the words, so another tab's older ones never replace them.
    let typedAt = made.typedAt ?? 0;
    const lock = (locked) => { for (const field of [question, answer]) field.setAttribute("contenteditable", locked ? "false" : "plaintext-only"); };
    // Why the words are not saved, until a save goes through.
    let failure = "";
    // Only words changed here are sent with the check, so it cannot undo changes made in the Learn window.
    let changed = Boolean(earlier);
    const status = () => {
      const wrong = choosing ? "Choose which words to keep." : problem();
      if (wrong || failure) tell(wrong || failure, true);
      else tell(edited ? "Press the check to add it" : first);
      check.ariaDisabled = String(Boolean(wrong));
    };
    const halt = () => {
      clearTimeout(soon);
      clearTimeout(again);
      soon = null;
      due.delete(keep);
    };
    // Saved as you type, so leaving the page keeps your words.
    async function keep({ closed, chosen } = {}) {
      halt();
      if (adding || choosing) return;
      const result = await hold({ type: "hold", id, ...words(), base, limits: made.limits, fits: !problem(), closed, chosen, typedAt });
      if (result?.saved) base = result.saved;
      if (!card.isConnected) {
        if (closed && !result?.saved) toast(!result ? "Lost touch with Learn." : result.retry === false ? result.error : result.checked ? KEPT_FOR_LATER : NOT_YET, "warn");
        return;
      }
      if (adding) return;
      if (result?.conflict) return choose(result.conflict, words(), result.checked);
      if (!result) failure = "Not saved. Lost touch with Learn.";
      else if (!result.error) failure = "";
      else if (result.retry === false) failure = result.error;
      else {
        failure = `Not saved yet, but kept here. ${result.error}`;
        clearTimeout(again);
        again = setTimeout(keep, 2000);
      }
      status();
    }
    // The card was changed somewhere else after these words were typed, so the reader picks.
    // A card that has been checked since takes the picked words straight away.
    function choose(current, mine, checked) {
      choosing = true;
      halt();
      base = current;
      const fill = (from) => {
        question.textContent = from.question;
        answer.textContent = from.answer;
      };
      const pick = (className, label, then) => {
        const button = element("button", { type: "button", className, textContent: label });
        button.addEventListener("click", (event) => {
          if (!event.isTrusted) return;
          choosing = false;
          typedAt = Date.now();
          failure = "";
          box.remove();
          lock(false);
          then();
          card.focus({ preventScroll: true });
        });
        return button;
      };
      const box = element("div", { className: "earlier" },
        line("label", "The card changed after you typed these words:"), line("old", mine.question), line("old", mine.answer),
        element("div", {},
          pick("mine", "Use my words", () => {
            fill(mine);
            edited = changed = true;
            status();
            if (checked) add({ chosen: true });
            else keep({ chosen: true });
          }),
          pick("theirs", "Keep the card", () => {
            edited = changed = false;
            ask({ type: "forget", id });
            status();
          })));
      fill(current);
      lock(true);
      sides.querySelector(".earlier")?.remove();
      sides.append(box);
      status();
      box.scrollIntoView({ block: "nearest" });
    }
    async function add({ chosen } = {}) {
      if (adding || choosing || problem()) return;
      adding = true;
      halt();
      const final = words();
      // Nothing typed now could be sent, so the words hold still until the answer.
      lock(true);
      const result = await hold({ type: "accept", id, ...(changed && { ...final, base, limits: made.limits, fits: true, chosen, typedAt }) });
      if (result && !result.error && !result.conflict) return toStack(card);
      adding = false;
      lock(false);
      if (result?.conflict) return choose(result.conflict, final, result.checked);
      tell(result?.error ?? "Lost touch with Learn.", true);
      if (changed && result?.retry !== false) again = setTimeout(keep, 2000);
    }
    card.addEventListener("input", () => {
      edited = changed = true;
      typedAt = Date.now();
      status();
      keepInView(card);
      due.add(keep);
      soon ??= setTimeout(keep, 500);
    });
    card.addEventListener("focusout", () => { if (soon) keep(); });
    check.addEventListener("click", (event) => { if (event.isTrusted) add(); });
    card.classList.remove("writing");
    card.dataset.id = id;
    card.replaceChildren(card.querySelector("header"), sides, element("footer", {}, hint, check));
    Object.assign(open, {
      add,
      close() {
        if (choosing) ask({ type: "dismiss", id });
        else if (changed && !adding) keep({ closed: true });
        card.remove();
      },
    });
    if (made.conflict) choose(base, made.typed, made.checked);
    else if (earlier) {
      if (problem()) status();
      keep();
    }
  }

  function say(card, text) {
    card.classList.remove("writing");
    card.replaceChildren(card.querySelector("header"), line("message", text));
    setTimeout(() => card.remove(), 5000);
  }

  async function preview(jobId, { spot, shortened, failed = say } = {}) {
    const { card, settle, held } = placeCard(spot);
    held.close = () => {
      card.remove();
      ask({ type: "put-away", jobId });
    };
    for (let tries = 0; tries < 100; tries++) {
      await new Promise((done) => setTimeout(done, 700));
      // Another save has taken this card's place. This one stays saved.
      if (!card.isConnected) return;
      const job = await ask({ type: "job", jobId });
      // Another card may have taken its place while the answer was on its way.
      if (!card.isConnected) return;
      if (!job || job.error) return failed(card, job?.error ?? "Lost touch with Learn.");
      if (job.status === "writing") continue;
      if (job.status !== "added") return failed(card, job.message);
      review(card, job, { shortened });
      return settle();
    }
    failed(card, "The card is taking too long.");
  }

  function own({ url, title, kept }) {
    const { card, settle, held } = placeCard({ left: innerWidth / 2 - 140, top: innerHeight / 2 - 100 });
    const limits = { question: 200, answer: 300 };
    const side = (name, label) => {
      const field = element("div", { className: `words ${name}`, textContent: kept?.[name] ?? "", role: "textbox", ariaLabel: label });
      field.setAttribute("contenteditable", "plaintext-only");
      field.dataset.hint = label;
      return field;
    };
    const question = side("question", "Question");
    const answer = side("answer", "Answer");
    const sides = element("div", { className: "sides", tabIndex: -1 }, question, answer);
    const hint = element("small", {});
    const check = element("button", { type: "button", className: "check", ariaLabel: "Add to your cards", title: "Add to your cards (Enter)" });
    const words = () => ({ question: question.innerText.trim(), answer: answer.innerText.trim() });
    const problem = () => {
      for (const [name, value] of Object.entries(words())) {
        if (!value) return `The ${name} is empty.`;
        const over = value.length - limits[name];
        if (over > 0) return `Shorten the ${name} by ${over}.`;
      }
      return "";
    };
    const status = (failure) => {
      const blank = !words().question || !words().answer;
      Object.assign(hint, { textContent: failure || (blank ? "Tab to the answer, Enter to add" : problem() || "Enter to add"), className: failure ? "warn" : "" });
      check.ariaDisabled = String(Boolean(problem()));
    };
    const lock = (locked) => { for (const field of [question, answer]) field.setAttribute("contenteditable", locked ? "false" : "plaintext-only"); };
    let adding = false;
    const add = async () => {
      if (adding || problem()) return status(problem());
      adding = true;
      const final = words();
      lock(true);
      const result = await hold({ type: "own-add", url, title, ...final });
      if (result && !result.error) return toStack(card);
      adding = false;
      lock(false);
      status(result?.error ?? "Lost touch with Learn.");
    };
    card.addEventListener("input", () => {
      status();
      keepInView(card);
      hold({ type: "own-keep", ...words() });
    });
    check.addEventListener("click", (event) => { if (event.isTrusted) add(); });
    card.classList.remove("writing");
    card.replaceChildren(card.querySelector("header"), sides, element("footer", {}, hint, check));
    held.add = add;
    status();
    settle();
    question.focus({ preventScroll: true });
  }

  // Words kept from before come back on their card, unless something of Learn is already in use.
  function resume(made) {
    if (layer().querySelector(".card")) return false;
    const { card, settle, held } = placeCard({ left: innerWidth, top: innerHeight });
    held.fresh = false;
    review(card, made);
    settle();
    return true;
  }

  const SCRIBBLE = [
    { base: 18, words: [38, 24, 52, 14, 44] },
    { base: 39, words: [22, 56, 30, 18, 48, 22] },
    { base: 60, words: [46, 20, 40, 28] },
  ];
  const STROKES = [6, 3, 5, 2, 10, 4, 5, 1, 7, 3, 5, 4, 11, 2, 4, 3, 6];
  const WRITING_MS = 3600;

  function soften(points) {
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const turns = points.slice(1, -1).flatMap((turn, at) => {
      const [from, to] = [mid(points[at], turn), mid(turn, points[at + 2])];
      return [0, 0.25, 0.5, 0.75, 1].map((t) => [0, 1].map((axis) => +(((1 - t) ** 2) * from[axis] + 2 * (1 - t) * t * turn[axis] + t * t * to[axis]).toFixed(2)));
    });
    return [points[0], ...turns, points.at(-1)];
  }

  function scribble() {
    let stroke = 0;
    return SCRIBBLE.flatMap(({ base, words }, row) => {
      let x = 18;
      return words.map((width) => {
        const points = [[x, base]];
        for (let along = 3.4; along < width; along += 3.4) {
          const high = STROKES[stroke++ % STROKES.length];
          points.push(stroke % 2 ? [x + along + 1.2, base - 2 - high] : [x + along - 0.8, base + (high % 3) - 0.5]);
        }
        points.push([x + width, base - 1]);
        x += width + 8;
        return { row, points: soften(points) };
      });
    });
  }

  function writer() {
    const make = (name, attributes, ...children) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      node.append(...children);
      return node;
    };
    const gap = ([ax, ay], [bx, by]) => Math.hypot(bx - ax, by - ay);
    const words = scribble();
    let travel = 0;
    let last = words[0].points[0];
    for (const word of words) {
      travel += gap(last, word.points[0]) * 0.5;
      word.times = word.points.map((point, at) => (travel += at ? gap(word.points[at - 1], point) : 0));
      last = word.points.at(-1);
    }
    const whole = travel / 0.9;
    const repeat = { duration: WRITING_MS, iterations: Infinity };
    const moveTo = ([x, y]) => `translate(${x}px,${y}px)`;
    const drawing = make("svg", { viewBox: "0 0 272 105", preserveAspectRatio: "xMinYMin meet", "aria-hidden": "true" });
    const path = [];
    for (const word of words) {
      const { points, times } = word;
      const length = times.at(-1) - times[0];
      const ink = make("path", { class: word.row ? "word" : "word first", d: `M${points.join("L")}`, "stroke-dasharray": `${length} ${length}` });
      const start = times[0] / whole;
      ink.animate(
        [
          { offset: 0, opacity: 0, strokeDashoffset: length },
          { offset: start, opacity: 0, strokeDashoffset: length },
          ...times.map((time) => ({ offset: time / whole, opacity: 1, strokeDashoffset: length - (time - times[0]) })),
          { offset: 0.94, opacity: 1, strokeDashoffset: 0 },
          { offset: 1, opacity: 0, strokeDashoffset: 0 },
        ],
        repeat,
      );
      drawing.append(ink);
      path.push(...points.map((point, at) => ({ offset: times[at] / whole, transform: moveTo(point) })));
    }
    const pencil = make("g", { class: "pencil" }, make("g", { transform: "scale(1.7) translate(-2,-14)" },
      make("path", { d: "M2 14l1.2-4.2 7-7 3 3-7 7z", fill: "#f5c542" }),
      make("path", { d: "M10.2 2.8l1.3-1.3a1.2 1.2 0 011.7 0l1.3 1.3a1.2 1.2 0 010 1.7l-1.3 1.3z", fill: "#f2929b" }),
      make("path", { d: "M2 14l1.2-4.2 3 3z", fill: "#e9c9a0" }),
      make("path", { d: "M2 14l.45-1.6 1.15 1.15z", fill: "#14213d" }),
    ));
    const end = words.at(-1).points.at(-1);
    pencil.animate([{ offset: 0, transform: moveTo(words[0].points[0]) }, ...path, { offset: 1, transform: moveTo(end) }], repeat);
    drawing.append(pencil);
    return element("div", { className: "writer", role: "status" }, drawing, line("", "Writing your card"));
  }

  const element = (tag, properties, ...children) => {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children);
    return made;
  };

  // Removes this copy completely, so a newer one can take its place.
  const stop = () => {
    listeners.abort();
    document.querySelectorAll("learn-notes").forEach((old) => old.remove());
    try {
      ext.runtime.onMessage.removeListener(answer);
    } catch {
      // A copy cut off by a reload can no longer reach the extension.
    }
  };

  const HANDLERS = {
    selection,
    toast: ({ text, tone }) => toast(text, tone),
    preview: ({ jobId, shortened }) => void preview(jobId, { shortened }),
    resume: ({ made }) => resume(made),
    own: (message) => own(message),
    holding: ({ id }) => Boolean(shadow?.querySelector(`.card[data-id="${CSS.escape(id)}"]`)),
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
  // A copy cut off by a reload of the extension leaves when it is told to. A working copy stays,
  // so a page that sends this changes nothing.
  dispatchEvent(new Event("learn-retire"));
  addEventListener("learn-retire", () => { if (!alive()) stop(); }, { signal: listeners.signal });

  const watch = (target, type, handler) => target.addEventListener(type, handler, { capture: true, signal: listeners.signal });

  // Words not yet sent go at once when the page is hidden or left, and when Learn is switched off.
  const flush = () => { for (const keep of due) keep(); };
  watch(window, "pagehide", flush);
  watch(document, "visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  listeners.signal.addEventListener("abort", flush);

  // A page that pulls the focus back to its own boxes is not told that it moved into Learn.
  watch(window, "focusin", (event) => { if (shadow && event.target === shadow.host) event.stopImmediatePropagation(); });
  watch(window, "focusout", (event) => { if (shadow && event.relatedTarget === shadow.host) event.stopImmediatePropagation(); });

  // Enter and Escape reach the card while the focus is on the page itself. Enter adds it only
  // if the reader has not clicked, typed or moved to anything else since asking for it.
  const ownTarget = (event) => Boolean(event.target?.localName?.startsWith("learn-"));
  watch(window, "keydown", (event) => {
    if (!event.isTrusted || event.isComposing || event.keyCode === 229 || !open?.card.isConnected || ownTarget(event)) return;
    if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    const loose = (event.target === document.body || event.target === document.documentElement) && !event.metaKey && !event.ctrlKey && !event.altKey;
    if (loose && event.key === "Escape") {
      event.preventDefault();
      open.close();
    } else if (loose && event.key === "Enter" && !event.shiftKey) {
      if (!open.fresh || !open.add) return;
      event.preventDefault();
      event.stopPropagation();
      open.add();
    } else open.fresh = false;
  });
  for (const type of ["pointerdown", "focusin"]) {
    watch(window, type, (event) => { if (open && !ownTarget(event)) open.fresh = false; });
  }
  addEventListener("resize", () => { if (open) keepInView(open.card); }, { signal: listeners.signal });

  // A page brought back by Back or Forward may be older than the last change to its tab.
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
