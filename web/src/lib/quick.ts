// QuickLabel: an unsaved one-off template with a single centred text box, sized to a stock that's loaded.
import type { Dpi, Template } from '@shared/types.ts';
import { mmToDots } from '@shared/catalog.ts';
import { uid } from './defaults.ts';

export interface Stock {
  widthMm: number;
  heightMm: number;
  color: string | null;
  dpi: Dpi;
}

export function quickTemplate(s: Stock): Template {
  const w = mmToDots(s.widthMm, s.dpi);
  const h = mmToDots(s.heightMm, s.dpi);
  const margin = Math.round((s.dpi / 25.4) * 1.5); // 1.5 mm
  const fontH = Math.max(20, Math.min(Math.round(h * 0.35), Math.round(s.dpi * 0.6)));
  const maxLines = Math.max(1, Math.floor((h - 2 * margin) / fontH));
  const now = new Date().toISOString();
  const size = `${+(s.widthMm / 25.4).toFixed(2)}×${+(s.heightMm / 25.4).toFixed(2)}″`;
  return {
    id: `draft-${uid()}`,
    name: `Quick label ${size}${s.color ? ` ${s.color}` : ''}`,
    description: '',
    widthMm: s.widthMm,
    heightMm: s.heightMm,
    dpi: s.dpi,
    mediaColor: s.color,
    routeTags: [],
    variables: [],
    elements: [
      {
        id: uid(),
        type: 'text',
        name: 'Text',
        x: margin,
        y: Math.max(0, Math.round((h - fontH) / 2)),
        text: 'Text',
        font: '0',
        fontHeight: fontH,
        fontWidth: 0,
        orientation: 'N',
        block: { width: Math.max(10, w - 2 * margin), maxLines, lineSpacing: 0, justify: 'C' },
      },
    ],
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

export const isDraftId = (id: string) => id.startsWith('draft-');
