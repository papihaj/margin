const fs = require("node:fs");
const path = require("node:path");

const sizes = [16, 48, 128, 256];
const pictures = sizes.map((size) => fs.readFileSync(size === 256 ? process.argv[3] : path.join(__dirname, `../extension/icons/${size}.png`)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((size, at) => {
  const entry = 6 + 16 * at;
  head.writeUInt8(size % 256, entry);
  head.writeUInt8(size % 256, entry + 1);
  head.writeUInt16LE(1, entry + 4);
  head.writeUInt16LE(32, entry + 6);
  head.writeUInt32LE(pictures[at].length, entry + 8);
  head.writeUInt32LE(offset, entry + 12);
  offset += pictures[at].length;
});
fs.writeFileSync(process.argv[2], Buffer.concat([head, ...pictures]));
