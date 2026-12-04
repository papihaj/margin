window.crumple = async (sheet, id) => {
  const wanted = window.tossing ?? !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!wanted || !sheet.animate) return null;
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

  const shape = (points) => `polygon(${points.map(([x, y]) => `${x}% ${y}%`).join(",")})`;
  const kinds = ["ball", "plane", "snowball"];
  const kind = kinds[(kinds.indexOf(localStorage.getItem("tossed")) + 1) % kinds.length];
  localStorage.setItem("tossed", kind);
  const creases = Object.assign(document.createElement("div"), { className: "creases" });
  for (const [outline, shade] of {
    ball: [
      ["0 0,55% 38%,18% 62%", "#0000001c"], ["55% 38%,100% 8%,76% 56%", "#ffffffb0"], ["18% 62%,55% 38%,48% 100%", "#00000012"],
      ["55% 38%,76% 56%,48% 100%", "#00000024"], ["76% 56%,100% 8%,100% 90%", "#00000014"], ["0 0,100% 8%,55% 38%", "#00000009"],
      ["0 100%,18% 62%,48% 100%", "#ffffff90"], ["48% 100%,76% 56%,100% 90%", "#ffffff70"],
    ],
    plane: [["0 15%,100% 50%,22% 50%", "#ffffff80"], ["22% 50%,100% 50%,0 85%", "#00000022"]],
    snowball: [["0 0,100% 0,100% 100%,0 100%", "radial-gradient(circle at 36% 32%, #ffffff 0 30%, #eef5fb 52%, #b9cfe2 75%)"]],
  }[kind]) {
    const facet = document.createElement("i");
    Object.assign(facet.style, { clipPath: `polygon(${outline})`, background: shade });
    creases.append(facet);
  }
  sheet.append(creases);

  stage.style.pointerEvents = "none";

  const wide = sheet.offsetWidth / 198 || 1;
  const tall = sheet.offsetHeight / 198 || 1;
  const shrink = (size, progress) => `scale(${size / wide ** progress}, ${size / tall ** progress})`;

  const play = (node, frames, options) => node.animate(frames, { fill: "forwards", ...options });
  const round = (radius) => shape(Array.from({ length: 20 }, (_, i) => {
    const angle = ((i - 2.5) / 20) * 2 * Math.PI - Math.PI / 2 - Math.PI / 4 + Math.PI / 20;
    return [(50 + radius * Math.cos(angle)).toFixed(1), (50 + radius * Math.sin(angle)).toFixed(1)];
  }));
  const dart = shape([
    [0, 15], [20, 22], [40, 29], [60, 36], [78, 42],
    [88, 46], [94, 48], [100, 50], [94, 52], [88, 54],
    [78, 58], [60, 64], [40, 71], [20, 78], [0, 85],
    [6, 76], [14, 63], [22, 50], [14, 37], [6, 24],
  ]);
  const frames = {
    ball: [
      { clipPath: flat, transform: "none", offset: 0 },
      { clipPath: around(58, 9), transform: `rotate(-9deg) ${shrink(0.74, 0.45)}`, offset: 0.45 },
      { clipPath: around(46, 8), transform: `rotate(16deg) ${shrink(0.46, 0.75)}`, offset: 0.75 },
      { clipPath: around(43, 5), transform: `rotate(48deg) ${shrink(0.31, 1)}`, offset: 1 },
    ],
    plane: [
      { clipPath: flat, transform: "none", offset: 0 },
      { clipPath: dart, transform: `rotate(0deg) ${shrink(0.8, 0.5)}`, offset: 0.55 },
      { clipPath: dart, transform: `rotate(-8deg) ${shrink(0.45, 1)}`, offset: 1 },
    ],
    snowball: [
      { clipPath: flat, transform: "none", offset: 0 },
      { clipPath: round(52), transform: `rotate(0deg) ${shrink(0.7, 0.5)}`, offset: 0.5 },
      { clipPath: round(46), transform: `rotate(30deg) ${shrink(0.31, 1)}`, offset: 1 },
    ],
  }[kind];
  const running = [
    play(sheet, frames, { duration: 430, easing: "ease-in" }),
    play(creases, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 }),
  ];
  await Promise.race([running[0].finished, new Promise((done) => setTimeout(done, 600))]);
  window.webkit?.messageHandlers?.learn?.postMessage({ cmd: "crumpled", id, kind });

  const done = () => {
    sheet.style.visibility = "hidden";
    stage.style.pointerEvents = "";
  };
  return {
    done,
    undo() {
      stage.style.pointerEvents = "";
      creases.remove();
      running.forEach((animation) => animation.cancel());
    },
  };
};
