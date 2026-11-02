// Designer preview helpers: barcode rasterising (bwip-js), text metrics, element extents.
import bwipjs from 'bwip-js/browser';
import type { BarcodeElement, LabelElement, MonoBitmap, TextElement } from '@shared/types.ts';
import { effectiveFontSize, fontInfo, symbologyInfo } from '@shared/catalog.ts';
import { hexToBytes } from '@shared/gfa.ts';

export interface Raster {
  url: string;
  w: number;
  h: number;
  error?: string;
}

const barcodeCache = new Map<string, Raster>();
const bitmapCache = new Map<string, string>();

const MM_PER_PT = 25.4 / 72;

export function renderBarcode(el: BarcodeElement, data: string): Raster {
  const key = JSON.stringify([
    el.symbology,
    data,
    el.height,
    el.moduleWidth,
    el.ratio,
    el.showText,
    el.textAbove,
    el.checkDigit,
    el.qrErrorCorrection,
    el.pdf417Columns,
  ]);
  const hit = barcodeCache.get(key);
  if (hit) return hit;
  const info = symbologyInfo(el.symbology);
  const mw = Math.max(1, Math.round(el.moduleWidth));
  const opts: Record<string, unknown> = { bcid: info.bwip, text: data || ' ' };
  if (info.twoD) {
    opts.scale = mw;
    if (el.symbology === 'qrcode') opts.eclevel = el.qrErrorCorrection || 'M';
    if (el.symbology === 'pdf417') {
      opts.rowmult = Math.max(1, Math.round(el.height / mw));
      if (el.pdf417Columns) opts.columns = el.pdf417Columns;
    }
  } else {
    opts.scaleX = mw;
    opts.scaleY = 1;
    opts.height = el.height * MM_PER_PT;
    if (el.showText) {
      opts.includetext = true;
      opts.textxalign = 'center';
      opts.textsize = Math.max(8, Math.round(mw * 9));
      if (el.textAbove) opts.textyalign = 'above';
    }
    if (el.checkDigit && ['code39', 'code93', 'i2of5'].includes(el.symbology)) opts.includecheck = true;
    if (el.symbology === 'code39' || el.symbology === 'i2of5') opts.barratio = el.ratio || 3;
  }
  let r: Raster;
  try {
    const canvas = document.createElement('canvas');
    bwipjs.toCanvas(canvas, opts as unknown as Parameters<typeof bwipjs.toCanvas>[1]);
    // bwip-js draws matrix symbologies at 2px per module per scale unit; ZPL magnification is 1 dot per module.
    const half = el.symbology === 'qrcode' || el.symbology === 'datamatrix' || el.symbology === 'aztec' ? 2 : 1;
    r = { url: canvas.toDataURL(), w: Math.round(canvas.width / half), h: Math.round(canvas.height / half) };
  } catch (e) {
    r = {
      url: '',
      w: Math.max(60, el.height * 2),
      h: info.twoD ? 60 : el.height,
      error: String((e as Error).message ?? e).replace(/^bwipp\.\w+#\d+:\s*/, ''),
    };
  }
  if (barcodeCache.size > 500) barcodeCache.clear();
  barcodeCache.set(key, r);
  return r;
}

export function bitmapToUrl(bmp: MonoBitmap): string {
  const key = `${bmp.width}x${bmp.height}:${bmp.hex.length}:${bmp.hex.slice(0, 64)}:${bmp.hex.slice(-64)}`;
  const hit = bitmapCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = Math.max(1, bmp.width);
  c.height = Math.max(1, bmp.height);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(c.width, c.height);
  const bytes = hexToBytes(bmp.hex);
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) {
      const on = (bytes[y * bmp.bytesPerRow + (x >> 3)] >> (7 - (x & 7))) & 1;
      const i = (y * c.width + x) * 4;
      img.data[i + 3] = on ? 255 : 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = c.toDataURL();
  if (bitmapCache.size > 200) bitmapCache.clear();
  bitmapCache.set(key, url);
  return url;
}

let measureCtx: CanvasRenderingContext2D | null = null;
const MONO_ADVANCE = 0.6; // em - advance width of the monospace stand-in font

export interface TextMetrics {
  scaleX: number;
  lineH: number;
  fontCss: string;
  size: { h: number; w: number };
}

export function textStyle(el: TextElement): TextMetrics {
  const size = effectiveFontSize(el.font, el.fontHeight, el.fontWidth);
  const f = fontInfo(el.font);
  const fontCss = `${f.weight} ${size.h}px ${f.css}`;
  let scaleX: number;
  if (f.scalable) scaleX = el.fontWidth > 0 ? size.w / size.h : 1;
  else scaleX = (size.w / (size.h * MONO_ADVANCE)) * (el.font === 'B' || el.font === 'A' ? 0.95 : 1);
  return { scaleX, lineH: size.h, fontCss, size };
}

export function measureText(el: TextElement, text: string): { w: number; h: number } {
  const m = textStyle(el);
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx!.font = m.fontCss;
  const lines = text.split('\n');
  if (el.block) {
    // rough wrap estimate for block height
    let count = 0;
    for (const line of lines) {
      const w = measureCtx!.measureText(line).width * m.scaleX;
      count += Math.max(1, Math.ceil(w / Math.max(1, el.block.width)));
    }
    count = Math.min(count, Math.max(1, el.block.maxLines));
    return { w: el.block.width, h: count * m.lineH + (count - 1) * (el.block.lineSpacing || 0) };
  }
  const w = Math.max(...lines.map((l) => measureCtx!.measureText(l).width)) * m.scaleX;
  return { w: Math.max(4, Math.ceil(w)), h: m.lineH * lines.length };
}

/** Unrotated content size in dots. */
export function contentSize(el: LabelElement, resolved: string): { w: number; h: number } {
  switch (el.type) {
    case 'text':
      return measureText(el, resolved);
    case 'barcode': {
      const r = renderBarcode(el, resolved);
      return { w: r.w, h: r.h };
    }
    case 'box':
    case 'ellipse':
    case 'image':
      return { w: el.width, h: el.height };
    case 'line':
      if (el.direction === 'horizontal') return { w: el.width, h: el.thickness };
      if (el.direction === 'vertical') return { w: el.thickness, h: el.height };
      return { w: el.width, h: el.height };
    case 'raw':
      return { w: 140, h: 36 };
  }
}

export function isRotated(el: LabelElement) {
  return 'orientation' in el && (el.orientation === 'R' || el.orientation === 'B');
}

export function boundingSize(el: LabelElement, resolved: string) {
  const s = contentSize(el, resolved);
  return isRotated(el) ? { w: s.h, h: s.w } : s;
}
