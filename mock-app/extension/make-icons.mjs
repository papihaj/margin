// Draws the icon: a white card with a red header line and blue rules.
import { writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

for (const size of [16, 48, 128]) {
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const top = Math.round(size * 0.16), bottom = size - top, edge = Math.max(1, Math.round(size / 32));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (y < top || y >= bottom) continue;
      const row = (y - top) / (bottom - top);
      let color = [255, 255, 255];
      if ([0.54, 0.74].some((at) => Math.abs(row - at) < 0.045)) color = [110, 150, 225];
      if (Math.abs(row - 0.28) < 0.06) color = [217, 45, 53];
      if (x < edge || x >= size - edge || y < top + edge || y >= bottom - edge) color = [29, 59, 120];
      pixels.set([...color, 255], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
  writeFileSync(new URL(`icons/${size}.png`, import.meta.url), png);
}
console.log("icons written");
