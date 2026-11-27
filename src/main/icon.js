// Draws the small menu-bar icon (a clock-like ring) as a PNG at runtime — no image files needed.
const zlib = require('zlib');
const { nativeImage } = require('electron');

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const a = pixel(x + 0.5, y + 0.5, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = 0; raw[o + 1] = 0; raw[o + 2] = 0; raw[o + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Anti-aliased ring with a "progress" wedge (filled share of the circle).
function drawer(progress) {
  return (x, y, size) => {
    const c = size / 2;
    const dx = x - c;
    const dy = y - c;
    const r = Math.hypot(dx, dy);
    const outer = size * 0.44;
    const ring = size * 0.085;
    let a = Math.min(1, Math.max(0, outer - r + 0.5)) * Math.min(1, Math.max(0, r - (outer - ring) + 0.5));
    if (progress > 0 && r < outer - ring * 2) {
      const ang = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI);
      if (ang <= progress * 2 * Math.PI) a = Math.max(a, Math.min(1, outer - ring * 2 - r + 0.5));
    } else if (progress <= 0) {
      // Clock hands
      const hand = (Math.abs(dx) < size * 0.05 && dy < 0 && dy > -outer * 0.62) || (Math.abs(dy) < size * 0.05 && dx > 0 && dx < outer * 0.45);
      if (hand) a = 1;
    }
    return a;
  };
}

const cache = new Map();
function trayIcon(progress = 0) {
  const step = Math.round(progress * 24) / 24;
  if (cache.has(step)) return cache.get(step);
  const img = nativeImage.createEmpty();
  img.addRepresentation({ scaleFactor: 1, buffer: png(16, drawer(step)) });
  img.addRepresentation({ scaleFactor: 2, buffer: png(32, drawer(step)) });
  img.setTemplateImage(true);
  cache.set(step, img);
  return img;
}

module.exports = { trayIcon };
