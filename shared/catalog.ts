import type { Symbology, ZebraFont } from './types.ts';

export const mmToDots = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
export const dotsToMm = (dots: number, dpi: number) => (dots / dpi) * 25.4;
export const inToMm = (inch: number) => inch * 25.4;
export const mmToIn = (mm: number) => mm / 25.4;

/** Closest supported resolution for an arbitrary dpi value (e.g. from SGD detection). */
export function nearestDpi(n: number): 152 | 203 | 300 | 600 {
  const all = [152, 203, 300, 600] as const;
  return all.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), 203);
}
export const dpmm = (dpi: number) => Math.round(dpi / 25.4);

export interface FontInfo {
  id: ZebraFont;
  label: string;
  scalable: boolean;
  /** base matrix height x width in dots (bitmap fonts; 203 dpi) */
  baseH: number;
  baseW: number;
  /** CSS family used to approximate the printer font in the designer */
  css: string;
  weight: number;
}

// Matrix sizes per the ZPL programming guide (resident fonts, 6/8 dot/mm printheads).
export const FONTS: FontInfo[] = [
  {
    id: '0',
    label: '0 - CG Triumvirate Bold Condensed (scalable)',
    scalable: true,
    baseH: 15,
    baseW: 12,
    css: '"Roboto Condensed", "Arial Narrow", sans-serif',
    weight: 700,
  },
  {
    id: 'A',
    label: 'A - 9×5 bitmap',
    scalable: false,
    baseH: 9,
    baseW: 5,
    css: 'ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: 'B',
    label: 'B - 11×7 bitmap (caps)',
    scalable: false,
    baseH: 11,
    baseW: 7,
    css: 'ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: 'C',
    label: 'C - 18×10 bitmap',
    scalable: false,
    baseH: 18,
    baseW: 10,
    css: 'ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: 'D',
    label: 'D - 18×10 bitmap',
    scalable: false,
    baseH: 18,
    baseW: 10,
    css: 'ui-monospace, Menlo, monospace',
    weight: 700,
  },
  {
    id: 'E',
    label: 'E - 28×15 OCR-B',
    scalable: false,
    baseH: 28,
    baseW: 15,
    css: '"OCR B", ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: 'F',
    label: 'F - 26×13 bitmap',
    scalable: false,
    baseH: 26,
    baseW: 13,
    css: 'ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: 'G',
    label: 'G - 60×40 bitmap',
    scalable: false,
    baseH: 60,
    baseW: 40,
    css: 'ui-monospace, Menlo, monospace',
    weight: 700,
  },
  {
    id: 'H',
    label: 'H - 21×13 OCR-A',
    scalable: false,
    baseH: 21,
    baseW: 13,
    css: '"OCR A", ui-monospace, Menlo, monospace',
    weight: 400,
  },
  {
    id: '@',
    label: '@ - Font by path (e.g. E:TT0003M_.TTF)',
    scalable: true,
    baseH: 15,
    baseW: 12,
    css: 'Helvetica, Arial, sans-serif',
    weight: 400,
  },
];

export const fontInfo = (id: ZebraFont) => FONTS.find((f) => f.id === id) ?? FONTS[0];

/** Effective rendered size: bitmap fonts only scale in whole multiples of the base matrix (1-10). */
export function effectiveFontSize(font: ZebraFont, h: number, w: number): { h: number; w: number } {
  const f = fontInfo(font);
  if (f.scalable) {
    const hh = Math.max(10, h);
    return { h: hh, w: w > 0 ? Math.max(10, w) : hh };
  }
  const mh = Math.min(10, Math.max(1, Math.round(h / f.baseH)));
  const mw = w > 0 ? Math.min(10, Math.max(1, Math.round(w / f.baseW))) : mh;
  return { h: f.baseH * mh, w: f.baseW * mw };
}

export interface SymbologyInfo {
  id: Symbology;
  label: string;
  twoD: boolean;
  bwip: string; // bwip-js encoder name for preview
  sample: string;
  rotatable: boolean;
  supportsText: boolean;
  supportsRatio: boolean;
  supportsCheck: boolean;
}

export const SYMBOLOGIES: SymbologyInfo[] = [
  {
    id: 'code128',
    label: 'Code 128',
    twoD: false,
    bwip: 'code128',
    sample: 'ABC-12345',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'code39',
    label: 'Code 39',
    twoD: false,
    bwip: 'code39',
    sample: 'ABC123',
    rotatable: true,
    supportsText: true,
    supportsRatio: true,
    supportsCheck: true,
  },
  {
    id: 'code93',
    label: 'Code 93',
    twoD: false,
    bwip: 'code93',
    sample: 'ABC123',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: true,
  },
  {
    id: 'ean13',
    label: 'EAN-13',
    twoD: false,
    bwip: 'ean13',
    sample: '590123412345',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'ean8',
    label: 'EAN-8',
    twoD: false,
    bwip: 'ean8',
    sample: '9638507',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'upca',
    label: 'UPC-A',
    twoD: false,
    bwip: 'upca',
    sample: '03600029145',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: true,
  },
  {
    id: 'upce',
    label: 'UPC-E',
    twoD: false,
    bwip: 'upce',
    sample: '0123456',
    rotatable: true,
    supportsText: true,
    supportsRatio: false,
    supportsCheck: true,
  },
  {
    id: 'i2of5',
    label: 'Interleaved 2 of 5',
    twoD: false,
    bwip: 'interleaved2of5',
    sample: '12345678',
    rotatable: true,
    supportsText: true,
    supportsRatio: true,
    supportsCheck: true,
  },
  {
    id: 'qrcode',
    label: 'QR Code',
    twoD: true,
    bwip: 'qrcode',
    sample: 'https://example.com',
    rotatable: false,
    supportsText: false,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'datamatrix',
    label: 'Data Matrix',
    twoD: true,
    bwip: 'datamatrix',
    sample: 'ABC123',
    rotatable: true,
    supportsText: false,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'pdf417',
    label: 'PDF417',
    twoD: true,
    bwip: 'pdf417',
    sample: 'PDF417 DATA',
    rotatable: true,
    supportsText: false,
    supportsRatio: false,
    supportsCheck: false,
  },
  {
    id: 'aztec',
    label: 'Aztec',
    twoD: true,
    bwip: 'azteccode',
    sample: 'AZTEC',
    rotatable: true,
    supportsText: false,
    supportsRatio: false,
    supportsCheck: false,
  },
];

export const symbologyInfo = (id: Symbology) => SYMBOLOGIES.find((s) => s.id === id) ?? SYMBOLOGIES[0];

export const MEDIA_COLORS = ['white', 'yellow', 'red', 'orange', 'pink', 'green', 'blue', 'clear', 'black'];

/** Common label stock sizes (width x height in inches). */
export const COMMON_SIZES: { label: string; w: number; h: number }[] = [
  { label: '2" × 1"', w: 2, h: 1 },
  { label: '2" × 0.5"', w: 2, h: 0.5 },
  { label: '2.25" × 1.25"', w: 2.25, h: 1.25 },
  { label: '1.5" × 1"', w: 1.5, h: 1 },
  { label: '1.25" × 1"', w: 1.25, h: 1 },
  { label: '1" × 1"', w: 1, h: 1 },
  { label: '2" × 3"', w: 2, h: 3 },
  { label: '2" × 4"', w: 2, h: 4 },
  { label: '3" × 2"', w: 3, h: 2 },
  { label: '4" × 2"', w: 4, h: 2 },
  { label: '4" × 3"', w: 4, h: 3 },
  { label: '4" × 6" (shipping)', w: 4, h: 6 },
  { label: '100 × 150 mm', w: 100 / 25.4, h: 150 / 25.4 },
  { label: '57 × 32 mm', w: 57 / 25.4, h: 32 / 25.4 },
  { label: '50 × 25 mm', w: 50 / 25.4, h: 25 / 25.4 },
];
