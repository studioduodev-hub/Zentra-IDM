// Generates 16x16, 48x48, and 128x128 Split Wedge (#12) Zentra icons for Chrome/Edge extension.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function makePng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 48;

  const clamp = (v, min = 0, max = 255) => Math.max(min, Math.min(max, Math.round(v)));
  const blend = (x, y, r, g, b, alpha) => {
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
  };
  const setPx = (x, y, r, g, b, a = 255) => {
    const i = y * (size * 4 + 1) + 1 + x * 4;
    raw[i] = clamp(r);
    raw[i + 1] = clamp(g);
    raw[i + 2] = clamp(b);
    raw[i + 3] = clamp(a);
  };
  const rrSDF = (x, y, half, r) => {
    const cx = size / 2;
    const qx = Math.abs(x - cx) - (half - r);
    const qy = Math.abs(y - cx) - (half - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  const inPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0] * s, yi = poly[i][1] * s;
      const xj = poly[j][0] * s, yj = poly[j][1] * s;
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };
  const cov = (x, y, poly) => {
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        if (inPoly(x + (sx + 0.5) / 4 - 0.5, y + (sy + 0.5) / 4 - 0.5, poly)) hits++;
      }
    }
    return hits / 16;
  };

  const topWedge = [[12, 12], [36, 12], [12, 26]];
  const botWedge = [[36, 36], [12, 36], [36, 22]];

  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const d = rrSDF(x, y, 22.5 * s, 11 * s);
      if (d > 1) {
        setPx(x, y, 0, 0, 0, 0);
        continue;
      }
      setPx(x, y, 17, 22, 19, Math.max(0, Math.min(1, 1 - d)) * 255);
      const ct = cov(x, y, topWedge);
      if (ct > 0) blend(x, y, 5, 150, 105, ct);
      const cb = cov(x, y, botWedge);
      if (cb > 0) blend(x, y, 255, 255, 255, cb);
    }
  }

  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, "..", "extensions", "chromium", "icons");
fs.mkdirSync(outDir, { recursive: true });
for (const s of [16, 48, 128]) {
  const target = path.join(outDir, `icon${s}.png`);
  fs.writeFileSync(target, makePng(s));
  console.log("Generated Split Wedge:", target);
}
