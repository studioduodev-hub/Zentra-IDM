// Generates a flat 512x512 RGBA PNG app icon for Zentra (#12 Split Wedge).
// Graphite rounded squircle (#111613), emerald top triangle (#059669), white bottom triangle (#FFFFFF).
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const size = 512;
const raw = Buffer.alloc((size * 4 + 1) * size);
const s = size / 48;

function clamp(v, min = 0, max = 255) {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function blendPixel(x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= size || y >= size || alpha <= 0) return;
  const i = y * (size * 4 + 1) + 1 + x * 4;
  const srcA = Math.min(1, alpha);
  const dstA = raw[i + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  raw[i] = clamp((r * srcA + raw[i] * dstA * (1 - srcA)) / outA);
  raw[i + 1] = clamp((g * srcA + raw[i + 1] * dstA * (1 - srcA)) / outA);
  raw[i + 2] = clamp((b * srcA + raw[i + 2] * dstA * (1 - srcA)) / outA);
  raw[i + 3] = clamp(outA * 255);
}

function setPixel(x, y, r, g, b, a = 255) {
  const i = y * (size * 4 + 1) + 1 + x * 4;
  raw[i] = clamp(r);
  raw[i + 1] = clamp(g);
  raw[i + 2] = clamp(b);
  raw[i + 3] = clamp(a);
}

function roundedRectSDF(x, y, halfW, halfH, r) {
  const cx = size / 2;
  const cy = size / 2;
  const qx = Math.abs(x - cx) - (halfW - r);
  const qy = Math.abs(y - cy) - (halfH - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0] * s, yi = poly[i][1] * s;
    const xj = poly[j][0] * s, yj = poly[j][1] * s;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function coverage(x, y, poly) {
  let hits = 0;
  for (let sy = 0; sy < 4; sy++) {
    const py = y + (sy + 0.5) / 4 - 0.5;
    for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4 - 0.5;
      if (pointInPolygon(px, py, poly)) hits++;
    }
  }
  return hits / 16;
}

const topWedge = [[12, 12], [36, 12], [12, 26]];
const botWedge = [[36, 36], [12, 36], [36, 22]];

for (let y = 0; y < size; y++) {
  raw[y * (size * 4 + 1)] = 0;
  for (let x = 0; x < size; x++) {
    const dOuter = roundedRectSDF(x, y, 240, 240, 120);
    if (dOuter > 1) {
      setPixel(x, y, 0, 0, 0, 0);
      continue;
    }
    const outerA = Math.max(0, Math.min(1, 1 - dOuter));
    // Graphite base (#111613)
    setPixel(x, y, 17, 22, 19, outerA * 255);

    const cTop = coverage(x, y, topWedge);
    if (cTop > 0) blendPixel(x, y, 5, 150, 105, cTop);

    const cBot = coverage(x, y, botWedge);
    if (cBot > 0) blendPixel(x, y, 255, 255, 255, cBot);
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  sig,
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outPath = path.join(__dirname, "..", "src-tauri", "icons", "app-icon.png");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, png);
console.log("Generated Split Wedge app icon:", outPath, png.length, "bytes");
