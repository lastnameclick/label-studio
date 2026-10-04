// Pure editing operations on templates/elements.
import type { Dpi, LabelElement, Orientation, Template } from '@shared/types.ts';
import { mmToDots } from '@shared/catalog.ts';
import { scaleBitmap } from '@shared/gfa.ts';
import { substitute } from '@shared/vars.ts';
import { boundingSize } from '../lib/render.ts';
import { uid } from '../lib/defaults.ts';

export const sampleValues = (t: Template): Record<string, string> =>
  Object.fromEntries(
    t.variables.map((v) => [v.name, v.defaultValue || (v.type === 'select' ? (v.options?.[0] ?? '') : `‹${v.name}›`)]),
  );

export function resolvedText(el: LabelElement, values: Record<string, string>): string {
  if (el.type === 'text') return substitute(el.text, values, { index: 1, count: 1 });
  if (el.type === 'barcode') return substitute(el.data, values, { index: 1, count: 1 });
  return '';
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export function boundsOf(el: LabelElement, values: Record<string, string>): Rect {
  const s = boundingSize(el, resolvedText(el, values));
  return { x: el.x, y: el.y, w: s.w, h: s.h };
}

export const labelDots = (t: Template) => ({ w: mmToDots(t.widthMm, t.dpi), h: mmToDots(t.heightMm, t.dpi) });

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export function align(t: Template, ids: string[], mode: AlignMode): Template {
  const values = sampleValues(t);
  const sel = t.elements.filter((e) => ids.includes(e.id) && !e.locked);
  if (!sel.length) return t;
  const rects = new Map(sel.map((e) => [e.id, boundsOf(e, values)]));
  let ref: Rect;
  if (sel.length === 1) {
    const l = labelDots(t);
    ref = { x: 0, y: 0, w: l.w, h: l.h };
  } else {
    const rs = [...rects.values()];
    const x0 = Math.min(...rs.map((r) => r.x)),
      y0 = Math.min(...rs.map((r) => r.y));
    ref = {
      x: x0,
      y: y0,
      w: Math.max(...rs.map((r) => r.x + r.w)) - x0,
      h: Math.max(...rs.map((r) => r.y + r.h)) - y0,
    };
  }
  return {
    ...t,
    elements: t.elements.map((e) => {
      const r = rects.get(e.id);
      if (!r) return e;
      switch (mode) {
        case 'left':
          return { ...e, x: ref.x };
        case 'center':
          return { ...e, x: Math.round(ref.x + (ref.w - r.w) / 2) };
        case 'right':
          return { ...e, x: ref.x + ref.w - r.w };
        case 'top':
          return { ...e, y: ref.y };
        case 'middle':
          return { ...e, y: Math.round(ref.y + (ref.h - r.h) / 2) };
        case 'bottom':
          return { ...e, y: ref.y + ref.h - r.h };
      }
    }),
  };
}

const NEXT: Record<Orientation, Orientation> = { N: 'R', R: 'I', I: 'B', B: 'N' };
export function rotate(el: LabelElement): LabelElement {
  switch (el.type) {
    case 'text':
      return { ...el, orientation: NEXT[el.orientation] };
    case 'barcode':
      return el.symbology === 'qrcode' ? el : { ...el, orientation: NEXT[el.orientation] };
    case 'box':
    case 'ellipse':
      return { ...el, width: el.height, height: el.width };
    case 'line':
      if (el.direction === 'horizontal') return { ...el, direction: 'vertical', height: el.width };
      if (el.direction === 'vertical') return { ...el, direction: 'horizontal', width: el.height };
      return { ...el, direction: el.direction === 'diag-down' ? 'diag-up' : 'diag-down' };
    default:
      return el;
  }
}
export const canRotate = (el: LabelElement) =>
  !(el.type === 'image' || el.type === 'raw' || (el.type === 'barcode' && el.symbology === 'qrcode'));

export function reorder(t: Template, ids: string[], how: 'front' | 'back' | 'forward' | 'backward'): Template {
  const els = [...t.elements];
  if (how === 'front' || how === 'back') {
    const sel = els.filter((e) => ids.includes(e.id));
    const rest = els.filter((e) => !ids.includes(e.id));
    return { ...t, elements: how === 'front' ? [...rest, ...sel] : [...sel, ...rest] };
  }
  const dir = how === 'forward' ? 1 : -1;
  const order = dir === 1 ? [...els.keys()].reverse() : [...els.keys()];
  for (const i of order) {
    if (!ids.includes(els[i].id)) continue;
    const j = i + dir;
    if (j < 0 || j >= els.length || ids.includes(els[j].id)) continue;
    [els[i], els[j]] = [els[j], els[i]];
  }
  return { ...t, elements: els };
}

/** Re-scale all dot measurements when the template DPI changes. */
export function rescale(t: Template, newDpi: Dpi): Template {
  const k = newDpi / t.dpi;
  if (k === 1) return t;
  const s = (n: number) => Math.round(n * k);
  const elements = t.elements.map((e): LabelElement => {
    const base = { ...e, x: s(e.x), y: s(e.y) };
    switch (base.type) {
      case 'text':
        return {
          ...base,
          fontHeight: s(base.fontHeight),
          fontWidth: s(base.fontWidth),
          block: base.block
            ? { ...base.block, width: s(base.block.width), lineSpacing: s(base.block.lineSpacing) }
            : base.block,
        };
      case 'barcode':
        return { ...base, height: s(base.height), moduleWidth: Math.max(1, s(base.moduleWidth)) };
      case 'box':
      case 'ellipse':
        return { ...base, width: s(base.width), height: s(base.height), thickness: Math.max(1, s(base.thickness)) };
      case 'line':
        return { ...base, width: s(base.width), height: s(base.height), thickness: Math.max(1, s(base.thickness)) };
      case 'image':
        return {
          ...base,
          width: s(base.width),
          height: s(base.height),
          bitmap: base.bitmap.hex ? scaleBitmap(base.bitmap, s(base.bitmap.width), s(base.bitmap.height)) : base.bitmap,
        };
      default:
        return base;
    }
  });
  return { ...t, dpi: newDpi, elements };
}

export function cloneElements(els: LabelElement[], offset = 10): LabelElement[] {
  return els.map((e) => ({ ...structuredClone(e), id: uid(), x: e.x + offset, y: e.y + offset }));
}
