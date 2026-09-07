// ^GF graphic field helpers: ZPL ASCII hex compression (encode + decode),
// Z64/B64 decode hook, and nearest-neighbour bitmap scaling.
import type { MonoBitmap } from './types.ts';

const COUNT_LO = 'GHIJKLMNOPQRSTUVWXY'; // 1..19
const COUNT_HI = 'ghijklmnopqrstuvwxyz'; // 20,40..400

function encodeCount(n: number): string {
  let out = '';
  while (n > 400) {
    out += 'z';
    n -= 400;
  }
  if (n >= 20) {
    out += COUNT_HI[Math.floor(n / 20) - 1];
    n %= 20;
  }
  if (n > 0) out += COUNT_LO[n - 1];
  return out;
}

/** Zebra ASCII compression of uncompressed hex rows (see ZPL guide, "Alternative Data Compression Scheme"). */
export function compressHex(hex: string, bytesPerRow: number): string {
  const rowLen = bytesPerRow * 2;
  const up = hex.toUpperCase();
  let out = '';
  let prev = '';
  for (let i = 0; i < up.length; i += rowLen) {
    const row = up.slice(i, i + rowLen).padEnd(rowLen, '0');
    if (row === prev) {
      out += ':';
      continue;
    }
    prev = row;
    // trailing zeros -> ',', trailing F's -> '!'
    let body = row;
    let tail = '';
    const mZero = body.match(/0+$/);
    const mOne = body.match(/F+$/);
    if (mZero && mZero[0].length > 2) {
      body = body.slice(0, -mZero[0].length);
      tail = ',';
    } else if (mOne && mOne[0].length > 2) {
      body = body.slice(0, -mOne[0].length);
      tail = '!';
    }
    let j = 0;
    while (j < body.length) {
      const c = body[j];
      let k = j;
      while (k < body.length && body[k] === c) k++;
      const run = k - j;
      out += run > 1 ? encodeCount(run) + c : c;
      j = k;
    }
    out += tail;
    if (body.length === 0 && tail === '') out += ',';
  }
  return out;
}

/** Decode Zebra ASCII-compressed hex back to plain hex. */
export function decompressHex(data: string, bytesPerRow: number): string {
  const rowLen = bytesPerRow * 2;
  let out = '';
  let row = '';
  let prevRow = '';
  let count = 0;
  const flushRow = () => {
    out += row;
    prevRow = row;
    row = '';
  };
  for (const ch of data.replace(/\s+/g, '')) {
    const lo = COUNT_LO.indexOf(ch);
    const hi = COUNT_HI.indexOf(ch);
    if (lo >= 0) {
      count += lo + 1;
      continue;
    }
    if (hi >= 0) {
      count += (hi + 1) * 20;
      continue;
    }
    if (ch === ',') {
      row = row.padEnd(rowLen, '0');
      flushRow();
      count = 0;
      continue;
    }
    if (ch === '!') {
      row = row.padEnd(rowLen, 'F');
      flushRow();
      count = 0;
      continue;
    }
    if (ch === ':') {
      if (row.length) {
        row = row.padEnd(rowLen, '0');
        flushRow();
      }
      row = prevRow || '0'.repeat(rowLen);
      flushRow();
      count = 0;
      continue;
    }
    if (/[0-9A-Fa-f]/.test(ch)) {
      row += ch.toUpperCase().repeat(Math.max(1, count));
      count = 0;
      while (row.length >= rowLen) {
        const extra = row.slice(rowLen);
        row = row.slice(0, rowLen);
        flushRow();
        row = extra;
      }
    }
  }
  if (row.length) {
    row = row.padEnd(rowLen, '0');
    flushRow();
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const b = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.substr(i * 2, 2), 16) || 0;
  return b;
}

export function bytesToHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s.toUpperCase();
}

export function getPixel(bmp: MonoBitmap, bytes: Uint8Array, x: number, y: number): boolean {
  const byte = bytes[y * bmp.bytesPerRow + (x >> 3)];
  return ((byte >> (7 - (x & 7))) & 1) === 1;
}

/** Nearest-neighbour rescale (used when a template is printed on a printer with a different DPI). */
export function scaleBitmap(bmp: MonoBitmap, newW: number, newH: number): MonoBitmap {
  newW = Math.max(1, Math.round(newW));
  newH = Math.max(1, Math.round(newH));
  if (newW === bmp.width && newH === bmp.height) return bmp;
  const src = hexToBytes(bmp.hex);
  const bpr = Math.ceil(newW / 8);
  const dst = new Uint8Array(bpr * newH);
  for (let y = 0; y < newH; y++) {
    const sy = Math.min(bmp.height - 1, Math.floor((y * bmp.height) / newH));
    for (let x = 0; x < newW; x++) {
      const sx = Math.min(bmp.width - 1, Math.floor((x * bmp.width) / newW));
      if (getPixel(bmp, src, sx, sy)) dst[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { width: newW, height: newH, bytesPerRow: bpr, hex: bytesToHex(dst) };
}

export function invertBitmap(bmp: MonoBitmap): MonoBitmap {
  const b = hexToBytes(bmp.hex);
  for (let i = 0; i < b.length; i++) b[i] = ~b[i] & 0xff;
  // clear padding bits at row ends
  const pad = bmp.bytesPerRow * 8 - bmp.width;
  if (pad > 0) {
    const mask = (0xff << pad) & 0xff;
    for (let y = 0; y < bmp.height; y++) b[y * bmp.bytesPerRow + bmp.bytesPerRow - 1] &= mask;
  }
  return { ...bmp, hex: bytesToHex(b) };
}

/** ^GFA command for a bitmap. */
export function graphicField(bmp: MonoBitmap): string {
  const total = bmp.bytesPerRow * bmp.height;
  return `^GFA,${total},${total},${bmp.bytesPerRow},${compressHex(bmp.hex, bmp.bytesPerRow)}`;
}
