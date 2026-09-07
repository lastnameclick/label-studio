// Template -> ZPL II compiler. Emits standard ZPL II understood by any ZPL-compatible printer.
import type { BarcodeElement, LabelElement, Printer, Template, TextElement } from './types.ts';
import { mmToDots, effectiveFontSize } from './catalog.ts';
import { substitute, type VarContext } from './vars.ts';
import { graphicField, scaleBitmap } from './gfa.ts';

export interface CompileOptions {
  /** Target printer (DPI scaling, offsets, media commands). */
  printer?: Pick<Printer, 'dpi' | 'offsetX' | 'offsetY' | 'media' | 'sendMediaSettings'> | null;
  copies?: number;
  /** Values for {{variables}}; resolved before calling. */
  values?: Record<string, string>;
  ctx?: VarContext;
}

/** Escape field data for use after ^FH (hex indicator '_'). */
export function escapeFieldData(s: string): string {
  return s.replace(/[_^~]/g, (c) => '_' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const yn = (b: boolean) => (b ? 'Y' : 'N');

function textZpl(el: TextElement, data: string, s: (n: number) => number, labelW: number): string {
  const sz = effectiveFontSize(el.font, s(el.fontHeight), el.fontWidth > 0 ? s(el.fontWidth) : 0);
  const wPart = el.fontWidth > 0 || el.font !== '0' ? `,${sz.w}` : '';
  let out = `^FO${s(el.x)},${s(el.y)}`;
  if (el.font === '@') out += `^A@${el.orientation},${sz.h},${sz.w},${el.fontPath || 'E:TT0003M_.TTF'}`;
  else out += `^A${el.font}${el.orientation},${sz.h}${wPart}`;
  let block = el.block;
  if (!block && data.includes('\n')) {
    block = { width: Math.max(10, labelW - s(el.x)), maxLines: data.split('\n').length, lineSpacing: 0, justify: 'L' };
  }
  if (block) {
    out += `^FB${s(block.width)},${clamp(block.maxLines, 1, 9999)},${block.lineSpacing ? s(block.lineSpacing) : 0},${block.justify},0`;
    data = data.replace(/\r?\n/g, '\\&');
  }
  if (el.reverse) out += '^FR';
  return `${out}^FH^FD${escapeFieldData(data)}^FS`;
}

function barcodeZpl(el: BarcodeElement, data: string, s: (n: number) => number): string {
  const o = el.orientation;
  const h = s(el.height);
  const f = yn(el.showText);
  const g = yn(el.textAbove);
  const e = yn(el.checkDigit);
  const mw = clamp(Math.round(s(el.moduleWidth * 100) / 100), 1, 10);
  const by = `^BY${mw},${(el.ratio || 3).toFixed(1)},${h}`;
  let cmd = '';
  let fd = escapeFieldData(data);
  switch (el.symbology) {
    case 'code128':
      cmd = `${by}^BC${o},${h},${f},${g},N,${el.code128Mode || 'N'}`;
      break;
    case 'code39':
      cmd = `${by}^B3${o},${e},${h},${f},${g}`;
      break;
    case 'code93':
      cmd = `${by}^BA${o},${h},${f},${g},${e}`;
      break;
    case 'ean13':
      cmd = `${by}^BE${o},${h},${f},${g}`;
      break;
    case 'ean8':
      cmd = `${by}^B8${o},${h},${f},${g}`;
      break;
    case 'upca':
      cmd = `${by}^BU${o},${h},${f},${g},${e}`;
      break;
    case 'upce':
      cmd = `${by}^B9${o},${h},${f},${g},${e}`;
      break;
    case 'i2of5':
      cmd = `${by}^B2${o},${h},${f},${g},${e}`;
      break;
    case 'qrcode':
      // ^BQ only supports normal orientation; model 2; data prefixed with error correction + input mode
      cmd = `^BQN,2,${clamp(mw, 1, 10)}`;
      fd = `${el.qrErrorCorrection || 'M'}A,${fd}`;
      break;
    case 'datamatrix':
      cmd = `^BX${o},${clamp(mw, 1, 40)},200`;
      break;
    case 'pdf417':
      cmd = `^BY${mw}^B7${o},${Math.max(1, h)},${el.pdf417Security ?? 0},${el.pdf417Columns || ''},,N`;
      break;
    case 'aztec':
      cmd = `^BO${o},${clamp(mw, 1, 10)},N,0`;
      break;
  }
  return `^FO${s(el.x)},${s(el.y)}${cmd}^FH^FD${fd}^FS`;
}

function elementZpl(el: LabelElement, opts: CompileOptions, s: (n: number) => number, labelW: number): string {
  if (el.hidden) return '';
  const sub = (str: string) => substitute(str, opts.values ?? {}, opts.ctx);
  switch (el.type) {
    case 'text':
      return textZpl(el, sub(el.text), s, labelW);
    case 'barcode': {
      const data = sub(el.data);
      return data ? barcodeZpl(el, data, s) : '';
    }
    case 'box': {
      const th = clamp(s(el.thickness), 1, 32000);
      return `^FO${s(el.x)},${s(el.y)}^GB${Math.max(s(el.width), th)},${Math.max(s(el.height), th)},${th},${el.color},${clamp(el.rounding, 0, 8)}${el.reverse ? '^FR' : ''}^FS`;
    }
    case 'line': {
      const th = Math.max(1, s(el.thickness));
      const x = s(el.x),
        y = s(el.y);
      switch (el.direction) {
        case 'horizontal':
          return `^FO${x},${y}^GB${Math.max(s(el.width), th)},${th},${th},${el.color},0^FS`;
        case 'vertical':
          return `^FO${x},${y}^GB${th},${Math.max(s(el.height), th)},${th},${el.color},0^FS`;
        case 'diag-down':
          return `^FO${x},${y}^GD${s(el.width)},${s(el.height)},${th},${el.color},L^FS`;
        case 'diag-up':
          return `^FO${x},${y}^GD${s(el.width)},${s(el.height)},${th},${el.color},R^FS`;
      }
      return '';
    }
    case 'ellipse': {
      const w = s(el.width),
        h = s(el.height),
        th = Math.max(1, s(el.thickness));
      return w === h
        ? `^FO${s(el.x)},${s(el.y)}^GC${w},${th},${el.color}^FS`
        : `^FO${s(el.x)},${s(el.y)}^GE${w},${h},${th},${el.color}^FS`;
    }
    case 'image': {
      let bmp = el.bitmap;
      if (!bmp || !bmp.hex) return '';
      const tw = s(bmp.width),
        th = s(bmp.height);
      if (tw !== bmp.width || th !== bmp.height) bmp = scaleBitmap(bmp, tw, th);
      return `^FO${s(el.x)},${s(el.y)}${graphicField(bmp)}^FS`;
    }
    case 'raw':
      return sub(el.zpl);
  }
  return '';
}

/** Compile one label format (^XA ... ^XZ). */
export function compileLabel(t: Template, opts: CompileOptions = {}): string {
  const tdpi = t.dpi || 203;
  const pdpi = opts.printer?.dpi ?? tdpi;
  const k = pdpi / tdpi;
  const s = (n: number) => Math.round((Number(n) || 0) * k);
  const w = mmToDots(t.widthMm, pdpi);
  const h = mmToDots(t.heightMm, pdpi);
  const lines: string[] = ['^XA', '^CI28'];
  const p = opts.printer;
  if (p?.sendMediaSettings) {
    lines.push(`^MN${p.media.tracking === 'gap' ? 'Y' : p.media.tracking === 'mark' ? 'M' : 'N'}`);
    lines.push(`^MT${p.media.thermal === 'transfer' ? 'T' : 'D'}`);
  }
  lines.push(`^PW${w}`, `^LL${h}`, `^LH${p?.offsetX ?? 0},${p?.offsetY ?? 0}`);
  const st = t.settings ?? {};
  if (st.labelTop) lines.push(`^LT${clamp(st.labelTop, -120, 120)}`);
  if (st.speed) lines.push(`^PR${clamp(st.speed, 1, 14)}`);
  if (st.darkness) lines.push(`^MD${clamp(st.darkness, -30, 30)}`);
  if (st.mirror) lines.push('^PMY');
  if (st.invertLabel) lines.push('^POI');
  for (const el of t.elements) {
    const z = elementZpl(el, opts, s, w);
    if (z) lines.push(z);
  }
  const copies = Math.max(1, Math.floor(opts.copies ?? 1));
  if (copies > 1) lines.push(`^PQ${copies},0,1,Y`);
  lines.push('^XZ');
  return lines.join('\n');
}

/** Compile a batch: one format per record. */
export function compileBatch(
  t: Template,
  records: Record<string, string>[],
  opts: Omit<CompileOptions, 'values' | 'ctx'> = {},
): string {
  const now = new Date();
  return records
    .map((values, i) => compileLabel(t, { ...opts, values, ctx: { index: i + 1, count: records.length, now } }))
    .join('\n');
}

/** For ^FO-based barcodes the printer ignores orientation on QR - surface that to the UI. */
export function elementWarnings(el: LabelElement): string[] {
  const w: string[] = [];
  if (el.type === 'barcode' && el.symbology === 'qrcode' && el.orientation !== 'N')
    w.push('QR codes cannot be rotated in ZPL (^BQ is normal-orientation only).');
  if (el.type === 'image' && el.bitmap && el.bitmap.width * el.bitmap.height > 1_000_000)
    w.push('Large image - printing may be slow.');
  return w;
}
