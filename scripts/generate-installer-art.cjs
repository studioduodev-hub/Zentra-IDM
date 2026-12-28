// Generates clean, unslop branded 24-bit BMP artwork for the WiX (.msi) installer
// replacing the default red CD-disc WiX banner with Zentra's #12 Split Wedge mark:
//   - src-tauri/icons/wix-dialog.bmp (493 x 312)
//   - src-tauri/icons/wix-banner.bmp (493 x 58)
const fs = require("fs");
const path = require("path");

function writeBmp(filePath, width, height, drawFn) {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER
  buf.write("BM", 0, "ascii");
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22); // bottom-up
  buf.writeUInt16LE(1, 26); // planes
  buf.writeUInt16LE(24, 28); // 24-bit BGR
  buf.writeUInt32LE(pixelBytes, 34);

  const px = new Float32Array(width * height * 3);
  const setRgb = (x, y, r, g, b, a = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
    const i = (y * width + x) * 3;
    px[i] = px[i] * (1 - a) + r * a;
    px[i + 1] = px[i + 1] * (1 - a) + g * a;
    px[i + 2] = px[i + 2] * (1 - a) + b * a;
  };
  drawFn(setRgb, width, height);

  for (let y = 0; y < height; y++) {
    const bmpY = height - 1 - y;
    const rowOff = 54 + bmpY * rowStride;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const p = rowOff + x * 3;
      buf[p] = Math.max(0, Math.min(255, Math.round(px[i + 2])));     // B
      buf[p + 1] = Math.max(0, Math.min(255, Math.round(px[i + 1]))); // G
      buf[p + 2] = Math.max(0, Math.min(255, Math.round(px[i])));     // R
    }
  }
  fs.writeFileSync(filePath, buf);
  console.log("Wrote", path.basename(filePath), buf.length, "bytes");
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

function drawSplitWedge(setRgb, ox, oy, size, bg, top, bot) {
  const s = size / 48;
  const r = 12 * s;
  const cx = ox + size / 2;
  const cy = oy + size / 2;
  const topPoly = [[12, 12], [36, 12], [12, 26]].map(([x, y]) => [ox + x * s, oy + y * s]);
  const botPoly = [[36, 36], [12, 36], [36, 22]].map(([x, y]) => [ox + x * s, oy + y * s]);

  for (let y = Math.floor(oy); y <= Math.ceil(oy + size); y++) {
    for (let x = Math.floor(ox); x <= Math.ceil(ox + size); x++) {
      const qx = Math.abs(x + 0.5 - cx) - (size / 2 - r);
      const qy = Math.abs(y + 0.5 - cy) - (size / 2 - r);
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      const a = Math.max(0, Math.min(1, 0.5 - d));
      if (a <= 0) continue;
      setRgb(x, y, bg[0], bg[1], bg[2], a);

      let ht = 0, hb = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const sxp = x + (sx + 0.5) / 3;
          const syp = y + (sy + 0.5) / 3;
          if (inPoly(sxp, syp, topPoly)) ht++;
          if (inPoly(sxp, syp, botPoly)) hb++;
        }
      }
      if (ht > 0) setRgb(x, y, top[0], top[1], top[2], ht / 9);
      if (hb > 0) setRgb(x, y, bot[0], bot[1], bot[2], hb / 9);
    }
  }
}

const outDir = path.join(__dirname, "..", "src-tauri", "icons");
fs.mkdirSync(outDir, { recursive: true });

// 1. Dialog sidebar image (493 x 312) — Graphite sidebar (164px) + crisp emerald accent rule + white body
writeBmp(path.join(outDir, "wix-dialog.bmp"), 493, 312, (setRgb, w, h) => {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < 164) {
        // Subtle vertical depth inside graphite ramp (#111613 -> #18201C)
        const t = y / h;
        setRgb(x, y, 17 + t * 7, 22 + t * 9, 19 + t * 8, 1);
      } else if (x < 166) {
        setRgb(x, y, 5, 150, 105, 1); // crisp 2px emerald accent seam
      } else {
        setRgb(x, y, 255, 255, 255, 1);
      }
    }
  }
  // Centered Split Wedge logo inside sidebar
  drawSplitWedge(setRgb, 44, 114, 76, [5, 150, 105], [17, 22, 19], [255, 255, 255]);
});

// 2. Top banner image (493 x 58) — Pure white header + subtle hairline + Split Wedge right-aligned
writeBmp(path.join(outDir, "wix-banner.bmp"), 493, 58, (setRgb, w, h) => {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y === h - 1) setRgb(x, y, 218, 224, 221, 1); // crisp hairline bottom border
      else setRgb(x, y, 255, 255, 255, 1);
    }
  }
  drawSplitWedge(setRgb, w - 50, 11, 36, [5, 150, 105], [17, 22, 19], [255, 255, 255]);
});
