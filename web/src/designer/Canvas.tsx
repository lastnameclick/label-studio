// WYSIWYG label canvas: renders elements at printer-dot resolution and handles drag/move/resize/drop.
import { memo, useRef, type CSSProperties, type DragEvent, type PointerEvent as RPointerEvent } from 'react';
import type { LabelElement, Template } from '@shared/types.ts';
import { renderBarcode, bitmapToUrl, contentSize, textStyle, isRotated } from '../lib/render.ts';
import { resolvedText, labelDots } from './ops.ts';
import { DRAG_MIME } from '../shell/commands.ts';
import { colorCss } from '../ui.tsx';

export type Handle = 'e' | 's' | 'se';

// Cursor position lives outside React state so mouse moves don't re-render the canvas.
type Point = { x: number; y: number } | null;
let cursor: Point = null;
const cursorListeners = new Set<() => void>();
export const cursorStore = {
  get: () => cursor,
  set(p: Point) {
    cursor = p;
    cursorListeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    cursorListeners.add(l);
    return () => {
      cursorListeners.delete(l);
    };
  },
};

interface Props {
  template: Template;
  values: Record<string, string>;
  zoom: number;
  grid: boolean;
  gridSize: number;
  snap: boolean;
  selected: string[];
  onSelect: (ids: string[]) => void;
  /** live preview update during drag (no history) */
  onLive: (fn: (t: Template) => Template) => void;
  /** begin a drag: push a history checkpoint */
  onCheckpoint: () => void;
  onDragEnd: (resizedId?: string) => void;
  onDropNew: (payload: { type: string; symbology?: string }, x: number, y: number) => void;
}

export function Canvas(p: Props) {
  const { template: t, zoom } = p;
  const L = labelDots(t);
  const sheetRef = useRef<HTMLDivElement>(null);

  const toDots = (clientX: number, clientY: number) => {
    const r = sheetRef.current!.getBoundingClientRect();
    return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
  };
  const snapV = (v: number) => (p.snap ? Math.round(v / p.gridSize) * p.gridSize : Math.round(v));

  const startMove = (e: RPointerEvent, el: LabelElement) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    let ids = p.selected;
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      ids = ids.includes(el.id) ? ids.filter((i) => i !== el.id) : [...ids, el.id];
      p.onSelect(ids);
      return;
    }
    if (!ids.includes(el.id)) {
      ids = [el.id];
      p.onSelect(ids);
    }
    const movable = t.elements.filter((x) => ids.includes(x.id) && !x.locked);
    if (!movable.length) return;
    const start = new Map(movable.map((x) => [x.id, { x: x.x, y: x.y }]));
    const anchor = start.get(el.id) ?? start.values().next().value!;
    const sx = e.clientX,
      sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / zoom,
        dy = (ev.clientY - sy) / zoom;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 2 / zoom + 1) return;
      if (!moved) {
        moved = true;
        p.onCheckpoint();
      }
      // snap the anchor element, move the rest by the same delta
      const nx = Math.max(0, snapV(anchor.x + dx)) - anchor.x;
      const ny = Math.max(0, snapV(anchor.y + dy)) - anchor.y;
      p.onLive((tt) => ({
        ...tt,
        elements: tt.elements.map((x) => {
          const s = start.get(x.id);
          return s ? { ...x, x: Math.max(0, s.x + nx), y: Math.max(0, s.y + ny) } : x;
        }),
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) p.onDragEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startResize = (e: RPointerEvent, el: LabelElement, h: Handle) => {
    e.stopPropagation();
    e.preventDefault();
    const orig = structuredClone(el);
    const size0 = contentSize(el, resolvedText(el, p.values));
    const sx = e.clientX,
      sy = e.clientY;
    const rot = isRotated(el);
    p.onCheckpoint();
    const move = (ev: PointerEvent) => {
      let dx = (ev.clientX - sx) / zoom,
        dy = (ev.clientY - sy) / zoom;
      if (rot) [dx, dy] = [dy, dx];
      if (h === 's') dx = 0;
      if (h === 'e') dy = 0;
      const r = (v: number) => Math.max(1, p.snap ? Math.round(v / p.gridSize) * p.gridSize || 1 : Math.round(v));
      const next = resizeElement(orig, size0, dx, dy, h, r, ev.shiftKey);
      p.onLive((tt) => ({ ...tt, elements: tt.elements.map((x) => (x.id === el.id ? next : x)) }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      p.onDragEnd(el.id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onDragOver = (e: DragEvent) => {
    if (e.dataTransfer.types.includes(DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onDrop = (e: DragEvent) => {
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (!raw) return;
    e.preventDefault();
    const d = toDots(e.clientX, e.clientY);
    p.onDropNew(JSON.parse(raw), Math.max(0, snapV(d.x)), Math.max(0, snapV(d.y)));
  };

  const sheetStyle: CSSProperties & Record<string, string | number> = { width: L.w * zoom, height: L.h * zoom };
  if (t.mediaColor && t.mediaColor !== 'white') sheetStyle['--media'] = colorCss(t.mediaColor);

  return (
    <div
      className="stage"
      onPointerDown={() => p.onSelect([])}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPointerMove={(e) => {
        if (!sheetRef.current) return;
        const d = toDots(e.clientX, e.clientY);
        cursorStore.set(d.x >= 0 && d.y >= 0 && d.x <= L.w && d.y <= L.h ? d : null);
      }}
      onPointerLeave={() => cursorStore.set(null)}
    >
      <div className="stage-inner">
        <div
          ref={sheetRef}
          className={`label-sheet ${t.mediaColor && t.mediaColor !== 'white' ? 'colored' : ''}`}
          style={sheetStyle}
        >
          <div className="label-scale" style={{ width: L.w, height: L.h, transform: `scale(${zoom})` }}>
            {p.grid && <GridOverlay w={L.w} h={L.h} size={p.gridSize} zoom={zoom} />}
            {t.elements.map((el) => (
              <ElementView
                key={el.id}
                el={el}
                values={p.values}
                zoom={zoom}
                selected={p.selected.includes(el.id)}
                single={p.selected.length === 1}
                onPointerDown={startMove}
                onResize={startResize}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function resizeElement(
  el: LabelElement,
  size0: { w: number; h: number },
  dx: number,
  dy: number,
  h: Handle,
  r: (v: number) => number,
  shift: boolean,
): LabelElement {
  switch (el.type) {
    case 'box':
    case 'image':
    case 'ellipse': {
      let w = r(el.width + dx),
        hh = r(el.height + dy);
      if ((shift || el.type === 'image') && h === 'se') {
        const k = Math.max(w / el.width, hh / el.height);
        w = Math.max(1, Math.round(el.width * k));
        hh = Math.max(1, Math.round(el.height * k));
      }
      return { ...el, width: w, height: hh };
    }
    case 'line':
      if (el.direction === 'horizontal') return { ...el, width: r(el.width + dx) };
      if (el.direction === 'vertical') return { ...el, height: r(el.height + dy) };
      return { ...el, width: r(el.width + dx), height: r(el.height + dy) };
    case 'text': {
      if (h === 'e' && el.block) return { ...el, block: { ...el.block, width: r(el.block.width + dx) } };
      if (h === 'e') return { ...el, block: { width: r(size0.w + dx), maxLines: 1, lineSpacing: 0, justify: 'L' } };
      const k = Math.max(0.1, (size0.h + dy) / size0.h);
      return {
        ...el,
        fontHeight: Math.max(10, Math.round(el.fontHeight * k)),
        fontWidth: el.fontWidth ? Math.max(10, Math.round(el.fontWidth * k)) : 0,
        block: el.block && h === 'se' ? { ...el.block, width: r(el.block.width + dx) } : el.block,
      };
    }
    case 'barcode': {
      const twoD = ['qrcode', 'datamatrix', 'aztec'].includes(el.symbology);
      if (twoD || h === 'e' || (h === 'se' && Math.abs(dx) > Math.abs(dy) * 1.5)) {
        const k = (size0.w + dx) / size0.w;
        const mw = Math.min(twoD ? 20 : 10, Math.max(1, Math.round(el.moduleWidth * k)));
        if (h === 'e' || twoD) return { ...el, moduleWidth: mw };
      }
      return { ...el, height: Math.max(5, Math.round(el.height + dy)) };
    }
    default:
      return el;
  }
}

function GridOverlay({ w, h, size, zoom }: { w: number; h: number; size: number; zoom: number }) {
  if (size * zoom < 4) return null;
  return (
    <svg className="grid-overlay" width={w} height={h}>
      <defs>
        <pattern id={`g${size}`} width={size} height={size} patternUnits="userSpaceOnUse">
          <path d={`M ${size} 0 L 0 0 0 ${size}`} fill="none" stroke="rgba(37,99,235,.16)" strokeWidth={1 / zoom} />
        </pattern>
      </defs>
      <rect width={w} height={h} fill={`url(#g${size})`} />
    </svg>
  );
}

interface EVProps {
  el: LabelElement;
  values: Record<string, string>;
  zoom: number;
  selected: boolean;
  single: boolean;
  onPointerDown: (e: RPointerEvent, el: LabelElement) => void;
  onResize: (e: RPointerEvent, el: LabelElement, h: Handle) => void;
}

const ElementView = memo(function ElementView({
  el,
  values,
  zoom,
  selected,
  single,
  onPointerDown,
  onResize,
}: EVProps) {
  const text = resolvedText(el, values);
  const inner = contentSize(el, text);
  const rot = 'orientation' in el ? el.orientation : 'N';
  const outer = rot === 'R' || rot === 'B' ? { w: inner.h, h: inner.w } : inner;
  const transform =
    rot === 'R'
      ? `translate(${inner.h}px,0) rotate(90deg)`
      : rot === 'I'
        ? `translate(${inner.w}px,${inner.h}px) rotate(180deg)`
        : rot === 'B'
          ? `translate(0,${inner.w}px) rotate(270deg)`
          : undefined;
  const hs = 9 / zoom;
  const resizable = !el.locked && el.type !== 'raw';
  const handles: Handle[] =
    el.type === 'text'
      ? ['e', 'se']
      : el.type === 'line'
        ? el.direction === 'horizontal'
          ? ['e']
          : el.direction === 'vertical'
            ? ['s']
            : ['se']
        : el.type === 'barcode'
          ? ['s', 'e', 'se']
          : ['e', 's', 'se'];
  const handlePos = (h: Handle): CSSProperties => {
    // positions in the rotated (outer) frame: map unrotated handles for rotated elements
    const rotated = rot === 'R' || rot === 'B';
    const hh: Handle = rotated ? (h === 'e' ? 's' : h === 's' ? 'e' : 'se') : h;
    const base: CSSProperties = {
      width: hs,
      height: hs,
      borderWidth: 1.5 / zoom,
      cursor: hh === 'e' ? 'ew-resize' : hh === 's' ? 'ns-resize' : 'nwse-resize',
    };
    if (hh === 'e') return { ...base, right: -hs / 2, top: outer.h / 2 - hs / 2 };
    if (hh === 's') return { ...base, bottom: -hs / 2, left: outer.w / 2 - hs / 2 };
    return { ...base, right: -hs / 2, bottom: -hs / 2 };
  };
  return (
    <div
      className={`el ${selected ? 'selected' : ''} ${el.locked ? 'locked' : ''} ${el.hidden ? 'hidden-el' : ''}`}
      style={{ left: el.x, top: el.y, width: Math.max(1, outer.w), height: Math.max(1, outer.h) }}
      onPointerDown={(e) => onPointerDown(e, el)}
      data-id={el.id}
    >
      <div className="content" style={{ width: inner.w, height: inner.h, transform }}>
        <Content el={el} text={text} w={inner.w} h={inner.h} />
      </div>
      <div className="el-outline" style={{ outlineWidth: (selected ? 1.5 : 1) / zoom }} />
      {selected &&
        single &&
        resizable &&
        handles.map((h) => (
          <div key={h} className="handle" style={handlePos(h)} onPointerDown={(e) => onResize(e, el, h)} />
        ))}
    </div>
  );
});

function Content({ el, text, w, h }: { el: LabelElement; text: string; w: number; h: number }) {
  switch (el.type) {
    case 'text': {
      const m = textStyle(el);
      const style: CSSProperties = {
        font: m.fontCss,
        lineHeight: `${m.lineH + (el.block?.lineSpacing ?? 0)}px`,
        whiteSpace: el.block ? 'pre-wrap' : 'pre',
        width: el.block ? el.block.width / m.scaleX : undefined,
        transform: `scaleX(${m.scaleX})`,
        transformOrigin: '0 0',
        textAlign: el.block
          ? ({ L: 'left', C: 'center', R: 'right', J: 'justify' } as const)[el.block.justify]
          : undefined,
        color: el.reverse ? '#fff' : '#000',
        mixBlendMode: el.reverse ? 'difference' : undefined,
        maxHeight: el.block ? h : undefined,
        overflow: el.block ? 'hidden' : undefined,
        wordBreak: 'break-word',
        textTransform: el.font === 'B' ? 'uppercase' : undefined,
      };
      return <div style={style}>{text || ' '}</div>;
    }
    case 'barcode': {
      const r = renderBarcode(el, text);
      if (r.error)
        return (
          <div className="bc-error" style={{ width: w, height: h }}>
            {r.error}
          </div>
        );
      return (
        <img
          src={r.url}
          width={r.w}
          height={r.h}
          style={{ display: 'block', imageRendering: 'pixelated' }}
          draggable={false}
          alt=""
        />
      );
    }
    case 'box':
    case 'ellipse': {
      const c = el.color === 'W' ? '#fff' : '#000';
      const filled = el.thickness * 2 >= Math.min(el.width, el.height);
      const radius = el.type === 'ellipse' ? '50%' : `${((el.rounding / 8) * Math.min(el.width, el.height)) / 2}px`;
      const rev = el.type === 'box' && el.reverse;
      return (
        <div
          style={{
            width: w,
            height: h,
            border: filled ? 0 : `${el.thickness}px solid ${rev ? '#fff' : c}`,
            background: filled ? (rev ? '#fff' : c) : 'transparent',
            borderRadius: radius,
            boxSizing: 'border-box',
            mixBlendMode: rev ? 'difference' : undefined,
          }}
        />
      );
    }
    case 'line': {
      const c = el.color === 'W' ? '#fff' : '#000';
      if (el.direction === 'horizontal' || el.direction === 'vertical')
        return <div style={{ width: w, height: h, background: c }} />;
      const pts =
        el.direction === 'diag-down'
          ? `0,0 ${el.thickness},0 ${w},${h} ${w - el.thickness},${h}`
          : `0,${h} ${el.thickness},${h} ${w},0 ${w - el.thickness},0`;
      return (
        <svg width={w} height={h} style={{ display: 'block', overflow: 'visible' }}>
          <polygon points={pts} fill={c} />
        </svg>
      );
    }
    case 'image': {
      if (!el.bitmap?.hex)
        return (
          <div className="raw-el" style={{ width: w, height: h }}>
            image
          </div>
        );
      return (
        <img
          src={bitmapToUrl(el.bitmap)}
          width={w}
          height={h}
          style={{ display: 'block', imageRendering: 'pixelated' }}
          draggable={false}
          alt=""
        />
      );
    }
    case 'raw':
      return (
        <div className="raw-el" style={{ width: w, height: h }} title={el.zpl}>
          {'{ZPL}'} {el.name ?? ''}
        </div>
      );
  }
}

/** Non-interactive render used for library thumbnails. */
export function StaticLabel({ template: t, maxW, maxH }: { template: Template; maxW: number; maxH: number }) {
  const L = labelDots(t);
  const k = Math.min(maxW / L.w, maxH / L.h);
  const values = Object.fromEntries(t.variables.map((v) => [v.name, v.defaultValue || v.name]));
  const noop = () => {};
  return (
    <div
      className="label-mini"
      style={{
        width: L.w * k,
        height: L.h * k,
        background: t.mediaColor && t.mediaColor !== 'white' ? colorCss(t.mediaColor) : '#fff',
      }}
    >
      <div className="label-scale" style={{ width: L.w, height: L.h, transform: `scale(${k})`, pointerEvents: 'none' }}>
        {t.elements
          .filter((e) => !e.hidden)
          .map((el) => (
            <ElementView
              key={el.id}
              el={el}
              values={values}
              zoom={k}
              selected={false}
              single={false}
              onPointerDown={noop}
              onResize={noop}
            />
          ))}
      </div>
    </div>
  );
}
