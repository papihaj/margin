const { shapeOf, clamp, SCALES, STRETCHES } = require("./library");

const SIDE = 198;
const SIZES = { small: 0.85, medium: 1, large: 1.2 };
let scale = 1;

const setSize = (name) => (scale = SIZES[name]);
const stacking = () => 30 * scale;
const zoom = (shape) => scale * shape.scale;
const size = (shape) => ({
  width: Math.round((36 + SIDE * shape.wide) * scale * shape.scale),
  height: Math.round((40 + SIDE * shape.tall) * scale * shape.scale),
});

function edge(shape) {
  const k = zoom(shape);
  return { top: Math.round(20 * k), left: Math.round(18 * k), bottom: Math.round(20 * k), right: Math.round(18 * k) };
}

function paper(frame, shape) {
  const around = edge(shape);
  return { x: frame.x + around.left, y: frame.y + around.top, width: frame.width - around.left - around.right, height: frame.height - around.top - around.bottom };
}

const frame = (x, y, shape) => ({ x: Math.round(x), y: Math.round(y), ...size(shape) });

function fit(box, shape, area) {
  const around = edge(shape);
  return {
    ...box,
    x: Math.round(Math.min(Math.max(box.x, area.x - around.left), area.x + area.width - box.width + around.right)),
    y: Math.round(Math.min(Math.max(box.y, area.y - around.top), area.y + area.height - box.height + around.bottom)),
  };
}

function near(point, step, shape, area) {
  const around = edge(shape);
  const whole = size(shape);
  const width = whole.width - around.left - around.right;
  const height = whole.height - around.top - around.bottom;
  const gap = 14 + step * 26;
  let left = point.x + gap;
  if (left + width > area.x + area.width) left = point.x - gap - width;
  let top = point.y + gap;
  if (top + height > area.y + area.height) top = point.y - gap - height;
  return fit(frame(left - around.left, top - around.top, shape), shape, area);
}

const grown = (box, by) => ({ x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 });
const crosses = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function free(taken, area, shape) {
  const around = edge(shape);
  const whole = size(shape);
  for (let x = area.x + area.width - whole.width + 8; x >= area.x - around.left; x -= 24) {
    for (let y = area.y; y <= area.y + area.height - whole.height + around.bottom; y += 24) {
      const spot = { x, y, ...whole };
      const room = grown(paper(spot, shape), 5);
      if (!taken.some((other) => crosses(grown(other, 5), room))) return spot;
    }
  }
  const step = (taken.length % 8) * 26;
  return fit({ x: area.x + (area.width - whole.width) / 2 + step, y: area.y + (area.height - whole.height) / 2 + step, ...whole }, shape, area);
}

function resized(was, start, grip, moved, area) {
  const left = grip.includes("l");
  const right = grip.includes("r");
  const top = grip.includes("t");
  const bottom = grip.includes("b");
  const across = right ? moved.x : left ? -moved.x : 0;
  const down = bottom ? moved.y : top ? -moved.y : 0;
  const sideways = left || right;
  const corner = sideways && (top || bottom);
  const key = corner ? "scale" : sideways ? "wide" : "tall";
  const old = was[key];
  const wanted = corner ? old * (1 + (across / start.width + down / start.height) / 2) : old + (sideways ? across : down) / (SIDE * zoom(was));
  const limits = corner ? SCALES : STRETCHES;
  const held = paper(start, was);
  const allowed = grown({
    x: Math.min(area.x, held.x),
    y: Math.min(area.y, held.y),
    width: Math.max(area.x + area.width, held.x + held.width) - Math.min(area.x, held.x),
    height: Math.max(area.y + area.height, held.y + held.height) - Math.min(area.y, held.y),
  }, 0.5);
  const inside = (box) => box.x >= allowed.x && box.y >= allowed.y && box.x + box.width <= allowed.x + allowed.width && box.y + box.height <= allowed.y + allowed.height;
  const result = (value) => {
    const shape = shapeOf({ ...was, [key]: value });
    const around = edge(shape);
    const whole = size(shape);
    const x = left ? held.x + held.width + around.right - whole.width : held.x - around.left;
    const y = bottom ? held.y - around.top : held.y + held.height + around.bottom - whole.height;
    return { shape, frame: { x, y, ...whole } };
  };
  let value = clamp(wanted, limits);
  let next = result(value);
  while (value > old && !inside(paper(next.frame, next.shape))) {
    value = Math.max(old, value - 0.01);
    next = result(value);
  }
  return next;
}

module.exports = { SIZES, setSize, stacking, zoom, paper, frame, fit, near, free, resized, grown };
