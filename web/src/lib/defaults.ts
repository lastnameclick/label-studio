import type { ElementType, LabelElement, Symbology, Template } from '@shared/types.ts';
import { symbologyInfo } from '@shared/catalog.ts';

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));

export function newElement(
  type: ElementType,
  x: number,
  y: number,
  dpi: number,
  extra: Record<string, unknown> = {},
): LabelElement {
  const k = dpi / 203;
  const d = (n: number) => Math.round(n * k);
  const id = uid();
  switch (type) {
    case 'text':
      return {
        id,
        type,
        x,
        y,
        text: 'Text',
        font: '0',
        fontHeight: d(30),
        fontWidth: 0,
        orientation: 'N',
        block: null,
      };
    case 'barcode': {
      const sym = (extra.symbology as Symbology) || 'code128';
      const info = symbologyInfo(sym);
      return {
        id,
        type,
        x,
        y,
        symbology: sym,
        data: info.sample,
        orientation: 'N',
        height: d(info.twoD ? 10 : 60),
        moduleWidth: info.twoD ? (sym === 'qrcode' ? d(4) : d(5)) : d(2),
        ratio: 3,
        showText: info.supportsText,
        textAbove: false,
        checkDigit: false,
        qrErrorCorrection: 'M',
      };
    }
    case 'box':
      return { id, type, x, y, width: d(120), height: d(60), thickness: d(3), rounding: 0, color: 'B' };
    case 'line':
      return { id, type, x, y, direction: 'horizontal', width: d(150), height: d(60), thickness: d(3), color: 'B' };
    case 'ellipse':
      return { id, type, x, y, width: d(60), height: d(60), thickness: d(3), color: 'B' };
    case 'image':
      return {
        id,
        type,
        x,
        y,
        width: d(80),
        height: d(80),
        threshold: 128,
        dither: true,
        invert: false,
        bitmap: { width: 0, height: 0, bytesPerRow: 0, hex: '' },
      };
    case 'raw':
      return { id, type, x, y, zpl: '^FO' + x + ',' + y + '^A0N,30^FDRaw ZPL^FS' };
  }
}

export function blankTemplate(): Omit<Template, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    name: '',
    description: '',
    widthMm: 50.8,
    heightMm: 25.4,
    dpi: 203,
    mediaColor: null,
    routeTags: [],
    variables: [],
    elements: [],
    settings: {},
  };
}

export const ELEMENT_LABEL: Record<ElementType, string> = {
  text: 'Text',
  barcode: 'Barcode',
  box: 'Box',
  line: 'Line',
  ellipse: 'Ellipse',
  image: 'Image',
  raw: 'Raw ZPL',
};

export function elementTitle(el: LabelElement): string {
  if (el.name) return el.name;
  if (el.type === 'text') return el.text.split('\n')[0].slice(0, 28) || 'Text';
  if (el.type === 'barcode') return `${symbologyInfo(el.symbology).label}: ${el.data.slice(0, 20)}`;
  return ELEMENT_LABEL[el.type];
}
