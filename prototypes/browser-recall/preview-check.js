// Runs inside preview/index.html. Clicks every button on every screen and measures layout.
(() => {
  const root = document.getElementById("root");
  const { mock, show } = window.app;
  const rects = (elements) => elements.flatMap((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()];
  });
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const seen = new Set();
  const queue = [...root.querySelectorAll("nav button")].map((_, i) => ({ from: null, selector: "nav button", i }));
  const problems = [];
  let clicks = 0;
  while (queue.length) {
    const { from, selector, i } = queue.shift();
    if (from) show(...from);
    root.querySelectorAll(selector)[i].click();
    clicks++;
    const state = [mock.state.mode, mock.state.step];
    const id = state.join(":");
    if (seen.has(id)) continue;
    seen.add(id);
    const text = rects([...root.querySelectorAll("article h1, article p")]);
    const floating = [...root.querySelectorAll('[style*="position: absolute"]')].filter((e) => !e.querySelector("article") && e.offsetWidth > 40);
    for (const element of floating) {
      const box = element.getBoundingClientRect();
      const covered = text.filter((line) => hit(box, line)).length;
      if (covered) problems.push(`${id} "${element.getAttribute("aria-label")}" covers ${covered} text lines`);
    }
    for (const element of root.querySelectorAll("aside, button, article")) {
      if (element.scrollHeight > element.clientHeight + 1) problems.push(`${id} ${element.localName} clips its content by ${element.scrollHeight - element.clientHeight}px`);
    }
    const stack = root.querySelector('[aria-label="Card stack resting in the corner"]');
    const frame = root.firstElementChild.children[1].getBoundingClientRect();
    if (stack && stack.getBoundingClientRect().top - 16 >= frame.bottom) problems.push(`${id} stack thickness is off screen`);
    for (const selectorNext of ["nav + div + div button", "article button", "aside button", 'button[aria-label="Take the related card"]', 'button[aria-label="Flip the card"]']) {
      root.querySelectorAll(selectorNext).forEach((_, index) => queue.push({ from: state, selector: selectorNext, i: index }));
    }
  }
  return JSON.stringify({ screens: seen.size, clicks, problems }, null, 1);
})()
