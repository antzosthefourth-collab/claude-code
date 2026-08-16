// Generates public/icon-192.png and public/icon-512.png with no image
// dependencies — a minimal hand-rolled PNG encoder.
//
// The mark: the Budget HQ progress bar, mostly filled, on the app's ink
// background. Re-run with `node scripts/make-icons.js` if the palette changes.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const INK = [13, 17, 23];
const EDGE = [35, 43, 54];
const ACCENT = [88, 166, 255];
const GOOD = [63, 185, 80];

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function png(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolor + alpha
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Prepend a filter byte (0 = none) to each scanline.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function draw(size) {
  const buf = Buffer.alloc(size * size * 4);
  const px = (x, y, [r, g, b], a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  };

  // Background: full bleed so the maskable safe zone stays clean.
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px(x, y, INK);

  const rect = (x0, y0, w, h, color) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px(x, y, color);
  };

  // Three stacked bars: two full-width tracks and a filled progress bar,
  // echoing the gap meter on the home screen.
  const unit = size / 16;
  const barH = Math.round(unit * 1.6);
  const left = Math.round(unit * 3.5);
  const width = Math.round(unit * 9);
  const gap = Math.round(unit * 1.1);
  const top = Math.round(size / 2 - (barH * 3 + gap * 2) / 2);

  rect(left, top, width, barH, EDGE);
  rect(left, top, Math.round(width * 0.45), barH, ACCENT);

  rect(left, top + barH + gap, width, barH, EDGE);
  rect(left, top + barH + gap, Math.round(width * 0.75), barH, ACCENT);

  rect(left, top + (barH + gap) * 2, width, barH, EDGE);
  rect(left, top + (barH + gap) * 2, width, barH, GOOD);

  return buf;
}

const out = path.join(__dirname, "..", "public");
for (const size of [192, 512]) {
  const file = path.join(out, `icon-${size}.png`);
  fs.writeFileSync(file, png(size, size, draw(size)));
  console.log(`wrote ${file}`);
}
