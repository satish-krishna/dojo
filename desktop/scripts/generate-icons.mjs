#!/usr/bin/env node
/**
 * Generates minimal valid neutral PNG and ICO icons under desktop/src-tauri/icons/
 * using only Node built-in zlib so Tauri builds cleanly out of the box.
 * Deployments replace these icons as part of white-label packaging.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = resolve(HERE, '..', 'src-tauri', 'icons');
mkdirSync(ICONS_DIR, { recursive: true });

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function createNeutralPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const border = x < Math.max(2, size >> 4) || y < Math.max(2, size >> 4) || x >= size - Math.max(2, size >> 4) || y >= size - Math.max(2, size >> 4);
      const inner = x >= size * 0.28 && x <= size * 0.72 && y >= size * 0.28 && y <= size * 0.72;
      if (border) {
        raw[px] = 28; raw[px + 1] = 25; raw[px + 2] = 23; raw[px + 3] = 255;
      } else if (inner) {
        raw[px] = 245; raw[px + 1] = 245; raw[px + 2] = 244; raw[px + 3] = 255;
      } else {
        raw[px] = 68; raw[px + 1] = 64; raw[px + 2] = 60; raw[px + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function createIcoFromPng(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const dir = Buffer.alloc(16);
  dir[0] = size === 256 ? 0 : size;
  dir[1] = size === 256 ? 0 : size;
  dir[2] = 0; dir[3] = 0;
  dir.writeUInt16LE(1, 4);
  dir.writeUInt16LE(32, 6);
  dir.writeUInt32LE(pngBuf.length, 8);
  dir.writeUInt32LE(22, 12);
  return Buffer.concat([header, dir, pngBuf]);
}

const p32 = createNeutralPng(32);
const p128 = createNeutralPng(128);
const p256 = createNeutralPng(256);

writeFileSync(join(ICONS_DIR, '32x32.png'), p32);
writeFileSync(join(ICONS_DIR, '128x128.png'), p128);
writeFileSync(join(ICONS_DIR, '128x128@2x.png'), p256);
writeFileSync(join(ICONS_DIR, 'icon.png'), p256);
writeFileSync(join(ICONS_DIR, 'icon.ico'), createIcoFromPng(p256, 256));
console.log(`Generated Tauri icons in ${ICONS_DIR}`);
