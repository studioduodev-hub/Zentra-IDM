// Generates Zentra's 64x64 System Tray status PNGs (unslop flat geometric style):
//   - tray-idle.png          (#12 Split Wedge — emerald tile)
//   - tray-downloading.png   (D4: dark tile + emerald corner arrow badge)
//   - tray-downloading-2.png (D4 frame 2: arrow nudged 2px down for gentle animation)
//   - tray-paused.png        (P5: emerald tile + amber rounded-square "11" pause stamp)
//   - tray-error.png         (E5: full red alert tile + white/red alert dot)
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const SIZE = 64;
const S = SIZE / 48;

function clamp(v, min = 0, max = 255) {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function makeCanvas() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) raw[y * (SIZE * 4 + 1)] = 0;
  return raw;
}

function blend(raw, x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || alpha <= 0) return;
  const i = y * (SIZE * 4 + 1) + 1 + x * 4;
  const srcA = Math.min(1, alpha);
  const dstA = raw[i + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  raw[i] = clamp((r * srcA + raw[i] * dstA * (1 - srcA)) / outA);
  raw[i + 1] = clamp((g * srcA + raw[i + 1] * dstA * (1 - srcA)) / outA);
  raw[i + 2] = clamp((b * srcA + raw[i + 2] * dstA * (1 - srcA)) / outA);
  raw[i + 3] = clamp(outA * 255);
}

function rrSDF(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function fillRoundRect(raw, x, y, w, h, r, rgb) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const d = rrSDF((px + 0.5) / S, (py + 0.5) / S, cx, cy, w / 2, h / 2, r);
      const a = Math.max(0, Math.min(1, 0.5 - d * S + 0.5));
      if (a > 0) blend(raw, px, py, rgb[0], rgb[1], rgb[2], a);
    }
  }
}

function fillCircle(raw, cx, cy, r, rgb) {
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const d = Math.hypot((px + 0.5) / S - cx, (py + 0.5) / S - cy) - r;
      const a = Math.max(0, Math.min(1, 0.5 - d * S + 0.5));
      if (a > 0) blend(raw, px, py, rgb[0], rgb[1], rgb[2], a);
    }
  }
}

function inPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const inter = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (inter) inside = !inside;
  }
  return inside;
}

function fillPoly(raw, poly, rgb) {
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let hits = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          if (inPoly((px + (sx + 0.5) / 3) / S, (py + (sy + 0.5) / 3) / S, poly)) hits++;
        }
      }
      if (hits > 0) blend(raw, px, py, rgb[0], rgb[1], rgb[2], hits / 9);
    }
  }
}

function distToSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function strokeSeg(raw, ax, ay, bx, by, width, rgb) {
  const hw = width / 2;
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const d = distToSeg((px + 0.5) / S, (py + 0.5) / S, ax, ay, bx, by) - hw;
      const a = Math.max(0, Math.min(1, 0.5 - d * S + 0.5));
      if (a > 0) blend(raw, px, py, rgb[0], rgb[1], rgb[2], a);
    }
  }
}

function drawWedge(raw, bg, top, bot, scale = 1, tx = 0, ty = 0) {
  fillRoundRect(raw, tx, ty, 48 * scale, 48 * scale, 12 * scale, bg);
  const map = (pts) => pts.map(([x, y]) => [tx + x * scale, ty + y * scale]);
  fillPoly(raw, map([[12, 12], [36, 12], [12, 26]]), top);
  fillPoly(raw, map([[36, 36], [12, 36], [36, 22]]), bot);
}

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function writePng(filePath, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
  console.log("Wrote", path.basename(filePath), png.length, "bytes");
}

const EMERALD = [5, 150, 105];
const INK = [17, 22, 19];
const WHITE = [255, 255, 255];
const AMBER = [217, 119, 6];
const RED = [220, 38, 38];

const outDir = path.join(__dirname, "..", "src-tauri", "icons");
fs.mkdirSync(outDir, { recursive: true });

// 1. Idle (clean Split Wedge)
const idle = makeCanvas();
drawWedge(idle, EMERALD, INK, WHITE, 1, 0, 0);
writePng(path.join(outDir, "tray-idle.png"), idle);

// 2. Downloading (D4: dark Split Wedge + emerald corner arrow badge)
function buildD4(arrowOffsetY) {
  const c = makeCanvas();
  drawWedge(c, INK, EMERALD, WHITE, 0.82, 0, 0);
  fillCircle(c, 36, 36, 12.2, WHITE);
  fillCircle(c, 36, 36, 10, EMERALD);
  strokeSeg(c, 36, 29.8 + arrowOffsetY, 36, 39.2 + arrowOffsetY, 2.8, WHITE);
  strokeSeg(c, 32.0, 35.6 + arrowOffsetY, 36, 39.6 + arrowOffsetY, 2.8, WHITE);
  strokeSeg(c, 40.0, 35.6 + arrowOffsetY, 36, 39.6 + arrowOffsetY, 2.8, WHITE);
  return c;
}
writePng(path.join(outDir, "tray-downloading.png"), buildD4(0));
writePng(path.join(outDir, "tray-downloading-2.png"), buildD4(1.8));

// 3. Paused (P5: emerald Split Wedge + amber rounded-square "11" stamp)
const paused = makeCanvas();
drawWedge(paused, EMERALD, INK, WHITE, 0.82, 0, 0);
fillRoundRect(paused, 23.2, 23.2, 24.4, 24.4, 7, WHITE);
fillRoundRect(paused, 25.4, 25.4, 20, 20, 5.5, AMBER);
fillRoundRect(paused, 30.8, 30.2, 3.3, 10.4, 1, WHITE);
fillRoundRect(paused, 36.7, 30.2, 3.3, 10.4, 1, WHITE);
writePng(path.join(outDir, "tray-paused.png"), paused);

// 4. Error (E5: full red alert tile + white/red dot top-right)
const err = makeCanvas();
drawWedge(err, RED, INK, WHITE, 0.96, 1, 1);
fillCircle(err, 39, 10, 7.2, WHITE);
fillCircle(err, 39, 10, 4.6, RED);
writePng(path.join(outDir, "tray-error.png"), err);
