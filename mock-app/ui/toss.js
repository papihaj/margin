window.toss = async (sheet) => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !sheet.animate) return null;
  const stage = sheet.parentElement;
  const around = (reach, jag) => {
    const edge = [];
    for (let side = 0; side < 4; side++) {
      for (let step = 0; step < 5; step++) {
        const t = step * 20;
        edge.push([[t, 0], [100, t], [100 - t, 100], [0, 100 - t]][side]);
      }
    }
    return `polygon(${edge.map(([x, y], i) => {
      const length = Math.hypot(x - 50, y - 50) || 1;
      const out = reach + (i % 2 ? -jag : jag) * (0.5 + ((i * 7) % 5) / 8);
      return `${(50 + ((x - 50) / length) * out).toFixed(1)}% ${(50 + ((y - 50) / length) * out).toFixed(1)}%`;
    }).join(",")})`;
  };
  const flat = "polygon(" + [0, 20, 40, 60, 80].map((t) => `${t}% 0%`).concat([0, 20, 40, 60, 80].map((t) => `100% ${t}%`), [0, 20, 40, 60, 80].map((t) => `${100 - t}% 100%`), [0, 20, 40, 60, 80].map((t) => `0% ${100 - t}%`)).join(",") + ")";

  const creases = Object.assign(document.createElement("div"), { className: "creases" });
  for (const [shape, shade] of [
    ["0 0,55% 38%,18% 62%", "#0000001c"], ["55% 38%,100% 8%,76% 56%", "#ffffffb0"], ["18% 62%,55% 38%,48% 100%", "#00000012"],
    ["55% 38%,76% 56%,48% 100%", "#00000024"], ["76% 56%,100% 8%,100% 90%", "#00000014"], ["0 0,100% 8%,55% 38%", "#00000009"],
    ["0 100%,18% 62%,48% 100%", "#ffffff90"], ["48% 100%,76% 56%,100% 90%", "#ffffff70"],
  ]) {
    const facet = document.createElement("i");
    Object.assign(facet.style, { clipPath: `polygon(${shape})`, background: shade });
    creases.append(facet);
  }
  sheet.append(creases);

  const svg = (name, attributes) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const bin = svg("svg", { viewBox: "0 0 44 52", width: 44, height: 52, class: "bin" });
  const lid = svg("g", { class: "lid" });
  lid.append(svg("rect", { x: 4, y: 9, width: 36, height: 5, rx: 2.5, fill: "#8d929c" }), svg("rect", { x: 16, y: 5, width: 12, height: 5, rx: 2, fill: "#8d929c" }));
  bin.append(svg("path", { d: "M8 16h28l-3 31a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3z", fill: "#b9bec8" }), svg("path", { d: "M16 22v22M22 22v22M28 22v22", stroke: "#8d929c", "stroke-width": 2, "stroke-linecap": "round" }), lid);
  document.body.append(bin);
  stage.style.pointerEvents = "none";

  const play = (node, frames, options) => node.animate(frames, { fill: "forwards", ...options });
  const running = [
    play(sheet, [
      { clipPath: flat, transform: "none", offset: 0 },
      { clipPath: around(58, 9), transform: "rotate(-9deg) scale(.74)", offset: 0.45 },
      { clipPath: around(46, 8), transform: "rotate(16deg) scale(.46)", offset: 0.75 },
      { clipPath: around(43, 5), transform: "rotate(48deg) scale(.31)", offset: 1 },
    ], { duration: 430, easing: "ease-in" }),
    play(creases, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 }),
    play(bin, [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 220, delay: 180, easing: "ease-out", fill: "both" }),
    play(lid, [{ transform: "none" }, { transform: "rotate(-38deg)" }], { duration: 160, delay: 330 }),
  ];
  await running[3].finished;
  const flight = play(sheet, [
    { transform: "rotate(48deg) scale(.31)", opacity: 1, offset: 0 },
    { transform: "translate(22px, -34px) rotate(150deg) scale(.27)", opacity: 1, offset: 0.4 },
    { transform: "translate(53px, 56px) rotate(290deg) scale(.17)", opacity: 1, offset: 0.9 },
    { transform: "translate(53px, 74px) rotate(320deg) scale(.1)", opacity: 0, offset: 1 },
  ], { duration: 430, easing: "cubic-bezier(.4,.1,.7,1)" });
  running.push(flight);
  await flight.finished;
  running.push(play(lid, [{ transform: "rotate(-38deg)" }, { transform: "none" }], { duration: 110 }));
  running.push(play(bin, [{ transform: "none" }, { transform: "rotate(7deg)" }, { transform: "rotate(-5deg)" }, { transform: "none" }], { duration: 230, delay: 90 }));
  await running.at(-1).finished;

  const done = () => {
    bin.remove();
    stage.style.pointerEvents = "";
  };
  return {
    done,
    undo() {
      done();
      creases.remove();
      running.forEach((animation) => animation.cancel());
    },
  };
};
