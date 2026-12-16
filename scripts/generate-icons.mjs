#!/usr/bin/env node
// Gera os ícones PNG do PWA em public/icons/ sem dependências (só node:zlib).
// Desenho próprio: fundo verde #2f7d5b com uma gota branca (mesma forma do icon.svg).
// Uso: node scripts/generate-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const GREEN = [0x2f, 0x7d, 0x5b];
const WHITE = [0xff, 0xff, 0xff];
const SS = 4; // supersampling por eixo (antisserrilhado)

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtro "none"
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Gota em coordenadas de 0..512: círculo (256,316) r=120 + cone até o ápice (256,96). */
function inDrop(x, y) {
  const cx = 256, cy = 316, r = 120, ax = 256, ay = 96;
  const dx = x - cx, dy = y - cy;
  if (dx * dx + dy * dy <= r * r) return true;
  const d = cy - ay;
  // O cone só vai até os pontos de tangência (y = cy - r²/d); abaixo disso vale o círculo.
  if (y < ay || y > cy - (r * r) / d) return false;
  const tanA = r / Math.sqrt(d * d - r * r); // meio-ângulo do cone tangente ao círculo
  return Math.abs(x - ax) <= (y - ay) * tanA;
}

/** Cantos arredondados (rx=96 em 512), como no icon.svg. */
function inRoundedSquare(x, y) {
  const rx = 96;
  const qx = Math.max(rx - x, x - (512 - rx), 0);
  const qy = Math.max(rx - y, y - (512 - rx), 0);
  return qx * qx + qy * qy <= rx * rx;
}

function render(size, { maskable }) {
  const rgba = Buffer.alloc(size * size * 4);
  // Maskable: fundo sangrado e gota reduzida para caber na zona segura (80%).
  const scale = maskable ? 0.72 : 1;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 512;
          const y = ((py + (sy + 0.5) / SS) / size) * 512;
          if (!maskable && !inRoundedSquare(x, y)) continue;
          bg++;
          // Centro óptico da gota ≈ (256, 266).
          if (inDrop(256 + (x - 256) / scale, 266 + (y - 266) / scale)) fg++;
        }
      }
      const total = SS * SS;
      const alpha = bg / total;
      const t = bg === 0 ? 0 : fg / bg;
      const i = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(GREEN[c] * (1 - t) + WHITE[c] * t);
      rgba[i + 3] = Math.round(alpha * 255);
    }
  }
  return encodePng(size, rgba);
}

mkdirSync(OUT, { recursive: true });
const targets = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-512-maskable.png', 512, true],
  ['apple-touch-icon-180.png', 180, true], // iOS aplica a própria máscara: fundo cheio
];
for (const [name, size, maskable] of targets) {
  writeFileSync(join(OUT, name), render(size, { maskable }));
  console.log(`public/icons/${name} (${size}x${size})`);
}
