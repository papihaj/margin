const stage = document.getElementById("stage");
let current = null;
let press = null;

window.reshape = (wide, tall) => {
  stage.style.setProperty("--wider", `${198 * (wide - 1)}px`);
  stage.style.setProperty("--taller", `${198 * (tall - 1)}px`);
  stage.style.setProperty("--lean", 1 / Math.max(1, wide, tall));
  stage.classList.toggle("stretched", wide !== 1 || tall !== 1);
};

window.show = (notes, compact, tossing, dark) => {
  document.body.classList.toggle("dark", Boolean(dark));
  document.body.classList.toggle("compact", Boolean(compact));
  window.tossing = tossing;
  const top = [...notes].sort((a, b) => b.z - a.z || b.createdAt - a.createdAt)[0];
  if (!top) return;
  if (!current || current.id !== top.id || current.looks !== JSON.stringify(lookOf(top))) {
    if (current) save(current);
    current = makeRow(top);
  }
  follow(current, top);
  fade(stage, top);
  const under = ["second", "first"].slice(Math.max(0, 3 - notes.length)).map((name) => {
    const sheet = learnPaper.blank(...lookOf(top));
    sheet.classList.add("under", name);
    return sheet;
  });
  const badge = notes.length > 1
    ? Object.assign(document.createElement("button"), { id: "badge", type: "button", textContent: notes.length, title: `Click for the next note. Hold ${onWindows ? "Alt" : "⌥"} and drag a note to take it out.` })
    : null;
  const keep = current.sheet;
  [...stage.children].forEach((child) => { if (child !== keep) child.remove(); });
  if (!keep.isConnected) stage.append(keep);
  keep.before(...under);
  const grip = (kind, name, title) => Object.assign(document.createElement("span"), { className: `${kind} ${name}`, title });
  stage.append(
    ...["l", "r"].map((side) => grip("edge", side, "Drag to change the width")),
    ...["t", "b"].map((side) => grip("edge", side, "Drag to change the height")),
    ...["tl", "tr", "bl", "br"].map((corner) => grip("corner", corner, "Drag to resize")),
  );
  if (!badge) return;
  const paint = getComputedStyle(keep);
  for (const name of ["--paper", "--ink", "--accent"]) badge.style.setProperty(name, paint.getPropertyValue(name));
  stage.append(badge);
};

stage.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || !current) return;
  const grip = event.target.closest(".corner, .edge");
  if (grip) {
    event.preventDefault();
    document.activeElement?.blur();
    native?.postMessage({ cmd: "resize", grip: grip.classList[1] });
    return;
  }
  const badge = event.target.closest("#badge");
  if (!badge && (event.target.closest("a, button") || !event.target.closest(".paper"))) return;
  const onWords = current.words.contains(event.target);
  if (onWords && document.activeElement === current.words) return touch(current.id);
  event.preventDefault();
  if (!badge && document.activeElement === current.words) current.words.blur();
  press = { x: event.screenX, y: event.screenY, at: [event.clientX, event.clientY], badge: Boolean(badge), onWords, alone: event.altKey && !badge };
});
addEventListener("pointermove", (event) => {
  if (!press || Math.hypot(event.screenX - press.x, event.screenY - press.y) < 5) return;
  const whole = !press.alone;
  press = null;
  document.activeElement?.blur();
  native?.postMessage({ cmd: "drag", whole, id: current.id });
});
addEventListener("pointerup", async () => {
  if (!press) return;
  const { badge, onWords, at } = press;
  press = null;
  if (badge) {
    await save(current);
    await api("/api/notes/flip", { id: current.id }).then(changed, () => {});
  } else {
    if (onWords) {
      current.words.focus();
      const range = document.caretRangeFromPoint?.(...at);
      if (range) getSelection().setBaseAndExtent(range.startContainer, range.startOffset, range.startContainer, range.startOffset);
    }
    await touch(current.id);
  }
});
stage.addEventListener("click", (event) => { if (current && event.target.closest(".link")) touch(current.id); });
addEventListener("pagehide", () => { if (current) save(current, { keepalive: true }); });
window.flush = () => (current ? current.leaving ?? save(current) : null);
