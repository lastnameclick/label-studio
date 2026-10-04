// Raster image -> 1-bit printer bitmap (threshold or Floyd-Steinberg dithering).
import type { ImageElement, MonoBitmap } from '@shared/types.ts';
import { bytesToHex } from '@shared/gfa.ts';
import { bitmapToUrl } from './render.ts';

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Downscale very large sources so templates stay small. */
export async function normalizeSource(dataUrl: string, maxPx = 1200): Promise<{ url: string; w: number; h: number }> {
  const img = await loadImage(dataUrl);
  const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { url: c.toDataURL('image/png'), w: c.width, h: c.height };
}

export async function rasterize(
  source: string,
  width: number,
  height: number,
  threshold: number,
  dither: boolean,
  invert: boolean,
): Promise<MonoBitmap> {
  const img = await loadImage(source);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255;
    const l = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    gray[i] = l * a + 255 * (1 - a);
  }
  const bpr = Math.ceil(w / 8);
  const out = new Uint8Array(bpr * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const old = gray[i];
      let black = old < threshold;
      if (invert) black = !black;
      if (black) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
      if (dither) {
        const err = old - (old < threshold ? 0 : 255);
        if (x + 1 < w) gray[i + 1] += (err * 7) / 16;
        if (y + 1 < h) {
          if (x > 0) gray[i + w - 1] += (err * 3) / 16;
          gray[i + w] += (err * 5) / 16;
          if (x + 1 < w) gray[i + w + 1] += err / 16;
        }
      }
    }
  }
  return { width: w, height: h, bytesPerRow: bpr, hex: bytesToHex(out) };
}

/** Rebuild the printable bitmap after a size/threshold change. */
export async function rebuildImage(el: ImageElement): Promise<ImageElement> {
  const source = el.source || bitmapToUrl(el.bitmap);
  const bitmap = await rasterize(source, el.width, el.height, el.threshold, el.dither, el.invert);
  return { ...el, bitmap };
}
