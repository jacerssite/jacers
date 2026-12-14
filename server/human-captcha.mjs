// Draws human-check codes as a noisy PNG bitmap. The response contains only
// pixels: no text, SVG paths or other machine-readable shapes, so a bot has to
// run OCR instead of reading the answer out of the JSON.
import crypto from "node:crypto";
import zlib from "node:zlib";

// Stroke font on a 4 x 6 grid (y grows downward). Each glyph is a list of
// polylines. The alphabet deliberately skips look-alikes (I, O, 0, 1).
const GLYPHS = {
  A: [[[0, 6], [2, 0], [4, 6]], [[1, 3.6], [3, 3.6]]],
  B: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[3, 3], [4, 4], [4, 5], [3, 6], [0, 6]]],
  C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3, 3]]],
  G: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3.5], [2.5, 3.5]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  J: [[[4, 0], [4, 5], [3, 6], [1, 6], [0, 5]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3.6]], [[1.3, 2.6], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  M: [[[0, 6], [0, 0], [2, 3], [4, 0], [4, 6]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  P: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
  Q: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]], [[2.5, 4.5], [4.3, 6.4]]],
  R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[2, 3], [4, 6]]],
  S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  W: [[[0, 0], [1, 6], [2, 3], [3, 6], [4, 0]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]],
  Z: [[[0, 0], [4, 0], [0, 6], [4, 6]]],
  2: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [0, 6], [4, 6]]],
  3: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [1.5, 3]], [[3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  4: [[[3, 6], [3, 0], [0, 4], [4, 4]]],
  5: [[[4, 0], [0, 0], [0, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  6: [[[3.5, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]]],
  7: [[[0, 0], [4, 0], [1.5, 6]]],
  8: [[[1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3]]],
  9: [[[4, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [0.5, 6]]],
  "+": [[[0.3, 3], [3.7, 3]], [[2, 1.3], [2, 4.7]]],
  "=": [[[0.3, 2.2], [3.7, 2.2]], [[0.3, 3.8], [3.7, 3.8]]],
  "?": [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [2, 3.3], [2, 4.4]], [[2, 5.6], [2, 6]]],
};

export const CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const WIDTH = 240;
const HEIGHT = 84;
const random = (min, max) => min + (crypto.randomInt(0, 1_000_000) / 1_000_000) * (max - min);

function createCanvas() {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3);
  const noise = crypto.randomBytes(WIDTH * HEIGHT);
  for (let index = 0; index < WIDTH * HEIGHT; index++) {
    // Dark navy with grain so flat-background thresholding is less useful.
    const grain = noise[index] % 22;
    pixels[index * 3] = 12 + grain;
    pixels[index * 3 + 1] = 28 + grain;
    pixels[index * 3 + 2] = 44 + grain;
  }
  return pixels;
}

function stamp(pixels, cx, cy, radius, color) {
  const minX = Math.max(0, Math.floor(cx - radius - 1));
  const maxX = Math.min(WIDTH - 1, Math.ceil(cx + radius + 1));
  const minY = Math.max(0, Math.floor(cy - radius - 1));
  const maxY = Math.min(HEIGHT - 1, Math.ceil(cy + radius + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const coverage = Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(x - cx, y - cy)));
      if (!coverage) continue;
      const offset = (y * WIDTH + x) * 3;
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = Math.round(pixels[offset + channel] * (1 - coverage) + color[channel] * coverage);
      }
    }
  }
}

function drawLine(pixels, from, to, radius, color) {
  const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2));
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    stamp(pixels, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, radius, color);
  }
}

function drawNoiseCurve(pixels, radius, color) {
  const points = [[random(-10, 20), random(10, HEIGHT - 10)]];
  for (let index = 0; index < 6; index++) {
    const [x, y] = points[points.length - 1];
    points.push([x + random(30, 50), Math.max(4, Math.min(HEIGHT - 4, y + random(-22, 22)))]);
  }
  for (let index = 1; index < points.length; index++) drawLine(pixels, points[index - 1], points[index], radius, color);
}

function encodePng(pixels) {
  const crcTable = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc32 = (buffer) => {
    let c = -1;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor RGB
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    rows[y * (WIDTH * 3 + 1)] = 0;
    Buffer.from(pixels.buffer, y * WIDTH * 3, WIDTH * 3).copy(rows, y * (WIDTH * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Returns a data: URL for a PNG showing `text` with per-character rotation,
// scale, wobble and colour, plus crossing noise curves and speckles.
export function renderHumanCheckImage(text) {
  const pixels = createCanvas();
  const palette = [[246, 196, 110], [237, 118, 87], [110, 203, 255], [190, 230, 200], [215, 194, 255]];
  for (let index = 0; index < 3; index++) drawNoiseCurve(pixels, 1, palette[crypto.randomInt(0, palette.length)].map((value) => value * 0.55));
  const characters = [...text];
  const cell = (WIDTH - 24) / characters.length;
  characters.forEach((character, position) => {
    const glyph = GLYPHS[character];
    if (!glyph) throw new Error(`No glyph for ${character}`);
    const scale = random(6.2, 7.6);
    const angle = random(-0.38, 0.38);
    const shear = random(-0.25, 0.25);
    const centerX = 12 + cell * (position + 0.5) + random(-3, 3);
    const centerY = HEIGHT / 2 + random(-7, 7);
    const color = palette[crypto.randomInt(0, palette.length)];
    const transform = ([gx, gy]) => {
      const x = (gx - 2 + random(-0.12, 0.12)) * scale;
      const y = (gy - 3 + random(-0.12, 0.12)) * scale;
      const sx = x + shear * y;
      return [centerX + sx * Math.cos(angle) - y * Math.sin(angle), centerY + sx * Math.sin(angle) + y * Math.cos(angle)];
    };
    const radius = random(1.6, 2.3);
    glyph.forEach((polyline) => {
      const points = polyline.map(transform);
      for (let index = 1; index < points.length; index++) drawLine(pixels, points[index - 1], points[index], radius, color);
    });
  });
  // A crossing curve drawn over the characters at stroke-like thickness.
  drawNoiseCurve(pixels, 1.4, palette[crypto.randomInt(0, palette.length)]);
  for (let index = 0; index < 260; index++) {
    stamp(pixels, random(0, WIDTH), random(0, HEIGHT), random(0.4, 1.1), palette[crypto.randomInt(0, palette.length)].map((value) => value * random(0.5, 1)));
  }
  return `data:image/png;base64,${encodePng(pixels).toString("base64")}`;
}
