import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Geometric K polygon in 512x512 coordinates (matches public/icon.svg)
const K_POLY = [
  [158, 124],
  [214, 124],
  [214, 234],
  [318, 124],
  [388, 124],
  [272, 246],
  [394, 388],
  [322, 388],
  [228, 278],
  [214, 293],
  [214, 388],
  [158, 388],
];

function renderIconPng(size) {
  const bg = [0x17, 0x2b, 0x27]; // #172B27
  const fg = [0xff, 0xff, 0xff]; // #FFFFFF
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const ss = 4; // 4x4 supersampling for crisp edges
  const inv = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        const ny = ((y + (sy + 0.5) / ss) / size) * 512;
        for (let sx = 0; sx < ss; sx++) {
          const nx = ((x + (sx + 0.5) / ss) / size) * 512;
          if (pointInPoly(nx, ny, K_POLY)) hits++;
        }
      }
      const a = hits * inv;
      const p = rowStart + 1 + x * 3;
      raw[p] = Math.round(bg[0] * (1 - a) + fg[0] * a);
      raw[p + 1] = Math.round(bg[1] * (1 - a) + fg[1] * a);
      raw[p + 2] = Math.round(bg[2] * (1 - a) + fg[2] * a);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve('public');
for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  const buf = renderIconPng(size);
  fs.writeFileSync(path.join(outDir, name), buf);
  console.log(`Generated ${name} (${size}x${size}, ${buf.length} bytes)`);
}
