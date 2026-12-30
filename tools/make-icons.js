/** Draws the extension icons: a stamp with a card on it. Usage: node tools/make-icons.js */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BROWN = [123, 74, 22];
const WHITE = [255, 255, 255];

/** Colour at (x, y) in a 0..1 square, or null where the icon is transparent. */
function paint(x, y) {
  const edge = 0.055;
  const holes = 7;
  const step = 1 / holes;
  // Perforation: half circles cut out of every side.
  for (const [along, across] of [[x, y], [x, 1 - y], [y, x], [y, 1 - x]]) {
    const middle = (Math.floor(along / step) + 0.5) * step;
    if (Math.hypot(along - middle, across) < edge) return null;
  }
  const inside = (left, top, right, bottom, r) => {
    const dx = Math.max(left + r - x, 0, x - (right - r));
    const dy = Math.max(top + r - y, 0, y - (bottom - r));
    return Math.hypot(dx, dy) <= r;
  };
  if (!inside(0.31, 0.2, 0.69, 0.8, 0.05)) return BROWN;
  return inside(0.38, 0.28, 0.62, 0.5, 0.01) ? BROWN : WHITE;
}

function png(size) {
  const samples = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let solid = 0;
      for (let k = 0; k < samples * samples; k++) {
        const c = paint((px + ((k % samples) + 0.5) / samples) / size, (py + (Math.floor(k / samples) + 0.5) / samples) / size);
        if (!c) continue;
        solid++;
        c.forEach((v, i) => (sum[i] += v));
      }
      const at = py * (size * 4 + 1) + 1 + px * 4;
      if (solid) sum.forEach((v, i) => (raw[at + i] = Math.round(v / solid)));
      raw[at + 3] = Math.round((255 * solid) / samples ** 2);
    }
  }
  const crc = (buffer) => {
    let c = ~0;
    for (const byte of buffer) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const size of [16, 32, 48, 128]) writeFileSync(new URL(`../extension/icons/${size}.png`, import.meta.url), png(size));
