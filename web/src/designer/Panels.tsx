// Right-hand side panels: element inspector, layers, variables, label setup.
import { useRef, useState } from 'react';
import type {
  BarcodeElement,
  Dpi,
  ImageElement,
  LabelElement,
  Orientation,
  Template,
  TemplateVariable,
  TextElement,
  ZebraFont,
} from '@shared/types.ts';
import { COMMON_SIZES, FONTS, MEDIA_COLORS, SYMBOLOGIES, dotsToMm, dpmm, symbologyInfo } from '@shared/catalog.ts';
import { DPIS } from '@shared/types.ts';
import { elementWarnings } from '@shared/zpl.ts';
import { templateReferencedVariables } from '@shared/vars.ts';
import { ColorChip, Field, Icon, Length, Num, fmtSize, useToast } from '../ui.tsx';
import { useApp } from '../shell/Shell.tsx';
import { ELEMENT_LABEL, elementTitle } from '../lib/defaults.ts';
import { normalizeSource, readFileAsDataUrl, rebuildImage } from '../lib/image.ts';
import { canRotate, rescale } from './ops.ts';

type Upd = (fn: (t: Template) => Template, coalesce?: string) => void;

const ORIENTS: { o: Orientation; label: string }[] = [
  { o: 'N', label: '0°' },
  { o: 'R', label: '90°' },
  { o: 'I', label: '180°' },
  { o: 'B', label: '270°' },
];

function VarInsert({ template, onInsert }: { template: Template; onInsert: (s: string) => void }) {
  return (
    <select
      value=""
      onChange={(e) => {
        if (e.target.value) onInsert(e.target.value);
      }}
      style={{ width: 'auto' }}
      title="Insert variable"
    >
      <option value="">+ variable</option>
      {template.variables.map((v) => (
        <option key={v.name} value={`{{${v.name}}}`}>
          {v.label || v.name}
        </option>
      ))}
      <optgroup label="Built-in">
        <option value="{{$date}}">Date</option>
        <option value="{{$time}}">Time</option>
        <option value="{{$datetime}}">Date + time</option>
        <option value="{{$index}}">Label # in batch</option>
        <option value="{{$count}}">Batch size</option>
      </optgroup>
    </select>
  );
}

export function Inspector({
  template,
  el,
  update,
  dpi,
}: {
  template: Template;
  el: LabelElement;
  update: Upd;
  dpi: number;
}) {
  const toast = useToast();
  const set = (patch: Partial<LabelElement>, key?: string) =>
    update(
      (t) => ({ ...t, elements: t.elements.map((x) => (x.id === el.id ? ({ ...x, ...patch } as LabelElement) : x)) }),
      key ? `${el.id}:${key}` : undefined,
    );
  const mm = (d: number) => `${dotsToMm(d, dpi).toFixed(1)} mm`;
  const warnings = elementWarnings(el);
  const fileRef = useRef<HTMLInputElement>(null);

  const setImage = async (img: ImageElement, patch: Partial<ImageElement>) => {
    const next = await rebuildImage({ ...img, ...patch });
    update((t) => ({ ...t, elements: t.elements.map((x) => (x.id === el.id ? next : x)) }), `${el.id}:img`);
  };

  return (
    <div className="stack">
      <div className="section">
        <div className="row" style={{ alignItems: 'center' }}>
          <h3 style={{ flex: 1 }}>{ELEMENT_LABEL[el.type]}</h3>
          <button
            className={`icon ghost ${el.locked ? 'on' : ''}`}
            title="Lock position"
            onClick={() => set({ locked: !el.locked })}
          >
            <Icon name={el.locked ? 'lock' : 'unlock'} />
          </button>
          <button
            className={`icon ghost ${el.hidden ? 'on' : ''}`}
            title="Hide (not printed)"
            onClick={() => set({ hidden: !el.hidden })}
          >
            <Icon name={el.hidden ? 'eyeoff' : 'eye'} />
          </button>
        </div>
        <Field label="Name">
          <input
            value={el.name ?? ''}
            placeholder={elementTitle(el)}
            onChange={(e) => set({ name: e.target.value || undefined }, 'name')}
          />
        </Field>
        <div className="grid2">
          <Field label="X (dots)" hint={mm(el.x)}>
            <Num value={el.x} min={0} onChange={(n) => set({ x: Math.round(n) }, 'x')} />
          </Field>
          <Field label="Y (dots)" hint={mm(el.y)}>
            <Num value={el.y} min={0} onChange={(n) => set({ y: Math.round(n) }, 'y')} />
          </Field>
        </div>
      </div>

      {el.type === 'text' && <TextProps el={el} set={set} template={template} />}
      {el.type === 'barcode' && <BarcodeProps el={el} set={set} template={template} />}

      {(el.type === 'box' || el.type === 'ellipse') && (
        <div className="section">
          <div className="grid2">
            <Field label="Width" hint={mm(el.width)}>
              <Num value={el.width} min={1} onChange={(n) => set({ width: Math.round(n) }, 'w')} />
            </Field>
            <Field label="Height" hint={mm(el.height)}>
              <Num value={el.height} min={1} onChange={(n) => set({ height: Math.round(n) }, 'h')} />
            </Field>
            <Field label="Line thickness">
              <Num value={el.thickness} min={1} onChange={(n) => set({ thickness: Math.round(n) }, 't')} />
            </Field>
            {el.type === 'box' && (
              <Field label="Corner rounding (0–8)">
                <Num value={el.rounding} min={0} max={8} onChange={(n) => set({ rounding: Math.round(n) }, 'r')} />
              </Field>
            )}
          </div>
          <div className="row">
            <label className="check">
              <input
                type="checkbox"
                checked={el.thickness * 2 >= Math.min(el.width, el.height)}
                onChange={(e) =>
                  set({
                    thickness: e.target.checked
                      ? Math.ceil(Math.min(el.width, el.height) / 2) + 1
                      : Math.max(1, Math.round(dpi / 70)),
                  })
                }
              />{' '}
              Filled
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={el.color === 'W'}
                onChange={(e) => set({ color: e.target.checked ? 'W' : 'B' })}
              />{' '}
              White
            </label>
            {el.type === 'box' && (
              <label className="check">
                <input type="checkbox" checked={!!el.reverse} onChange={(e) => set({ reverse: e.target.checked })} />{' '}
                Reverse (^FR)
              </label>
            )}
          </div>
        </div>
      )}

      {el.type === 'line' && (
        <div className="section">
          <Field label="Direction">
            <select value={el.direction} onChange={(e) => set({ direction: e.target.value as typeof el.direction })}>
              <option value="horizontal">Horizontal</option>
              <option value="vertical">Vertical</option>
              <option value="diag-down">Diagonal ╲</option>
              <option value="diag-up">Diagonal ╱</option>
            </select>
          </Field>
          <div className="grid2">
            {el.direction !== 'vertical' && (
              <Field label="Length / width" hint={mm(el.width)}>
                <Num value={el.width} min={1} onChange={(n) => set({ width: Math.round(n) }, 'w')} />
              </Field>
            )}
            {el.direction !== 'horizontal' && (
              <Field label="Height" hint={mm(el.height)}>
                <Num value={el.height} min={1} onChange={(n) => set({ height: Math.round(n) }, 'h')} />
              </Field>
            )}
            <Field label="Thickness">
              <Num value={el.thickness} min={1} onChange={(n) => set({ thickness: Math.round(n) }, 't')} />
            </Field>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={el.color === 'W'}
              onChange={(e) => set({ color: e.target.checked ? 'W' : 'B' })}
            />{' '}
            White
          </label>
        </div>
      )}

      {el.type === 'image' && (
        <div className="section">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const src = await normalizeSource(await readFileAsDataUrl(f));
                const h = Math.round(el.width * (src.h / src.w));
                await setImage(el, { source: src.url, height: h });
              } catch (err) {
                toast((err as Error).message, 'err');
              }
              e.target.value = '';
            }}
          />
          <button onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> Replace image…
          </button>
          <div className="grid2">
            <Field label="Width" hint={mm(el.width)}>
              <Num
                value={el.width}
                min={1}
                onChange={(n) => setImage(el, { width: Math.round(n), height: Math.round(el.height * (n / el.width)) })}
              />
            </Field>
            <Field label="Height" hint={mm(el.height)}>
              <Num value={el.height} min={1} onChange={(n) => setImage(el, { height: Math.round(n) })} />
            </Field>
          </div>
          <Field label={`Threshold (${el.threshold})`}>
            <input
              type="range"
              min={1}
              max={254}
              value={el.threshold}
              onChange={(e) => setImage(el, { threshold: Number(e.target.value) })}
            />
          </Field>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={el.dither} onChange={(e) => setImage(el, { dither: e.target.checked })} />{' '}
              Dither
            </label>
            <label className="check">
              <input type="checkbox" checked={el.invert} onChange={(e) => setImage(el, { invert: e.target.checked })} />{' '}
              Invert
            </label>
          </div>
          <div className="small muted">
            {el.bitmap.width}×{el.bitmap.height} dots · {((el.bitmap.bytesPerRow * el.bitmap.height) / 1024).toFixed(1)}{' '}
            KB as ^GFA{!el.source && ' · imported bitmap'}
          </div>
        </div>
      )}

      {el.type === 'raw' && (
        <div className="section">
          <Field
            label="ZPL (emitted verbatim, variables substituted)"
            hint="Positioned by its own ^FO commands – X/Y only move the placeholder."
          >
            <textarea rows={8} value={el.zpl} onChange={(e) => set({ zpl: e.target.value }, 'zpl')} />
          </Field>
        </div>
      )}

      {!canRotate(el) && el.type !== 'raw' && el.type !== 'image' && (
        <div className="small muted">This element can't be rotated.</div>
      )}
      {warnings.map((w) => (
        <div key={w} className="notice warn">
          {w}
        </div>
      ))}
    </div>
  );
}

function TextProps({
  el,
  set,
  template,
}: {
  el: TextElement;
  set: (p: Partial<TextElement>, key?: string) => void;
  template: Template;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const insert = (s: string) => {
    const t = ta.current;
    const pos = t ? t.selectionStart : el.text.length;
    set({ text: el.text.slice(0, pos) + s + el.text.slice(t ? t.selectionEnd : pos) });
  };
  const font = FONTS.find((f) => f.id === el.font)!;
  return (
    <>
      <div className="section">
        <div className="row" style={{ alignItems: 'center' }}>
          <h3 style={{ flex: 1 }}>Content</h3>
          <VarInsert template={template} onInsert={insert} />
        </div>
        <textarea
          ref={ta}
          rows={3}
          data-el-text={el.id}
          value={el.text}
          onChange={(e) => set({ text: e.target.value }, 'text')}
          style={{ fontFamily: 'inherit', fontSize: 14 }}
        />
      </div>
      <div className="section">
        <h3>ZPL font</h3>
        <select
          value={el.font}
          onChange={(e) => {
            const f = FONTS.find((x) => x.id === e.target.value)!;
            set({
              font: f.id as ZebraFont,
              fontHeight: f.scalable ? el.fontHeight : f.baseH * Math.max(1, Math.round(el.fontHeight / f.baseH)),
              fontWidth: 0,
            });
          }}
        >
          {FONTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        {el.font === '@' && (
          <Field label="Font path on printer">
            <input
              value={el.fontPath ?? ''}
              placeholder="E:TT0003M_.TTF"
              onChange={(e) => set({ fontPath: e.target.value }, 'fp')}
            />
          </Field>
        )}
        <div className="grid2">
          <Field label="Height (dots)" hint={font.scalable ? undefined : `${font.baseH} × magnification`}>
            <Num
              value={el.fontHeight}
              min={font.scalable ? 10 : font.baseH}
              step={font.scalable ? 1 : font.baseH}
              onChange={(n) => set({ fontHeight: Math.round(n) }, 'fh')}
            />
          </Field>
          <Field label="Width (0 = auto)">
            <Num
              value={el.fontWidth}
              min={0}
              step={font.scalable ? 1 : font.baseW}
              onChange={(n) => set({ fontWidth: Math.round(n) }, 'fw')}
            />
          </Field>
        </div>
        <div className="seg">
          {ORIENTS.map((o) => (
            <button key={o.o} className={el.orientation === o.o ? 'on' : ''} onClick={() => set({ orientation: o.o })}>
              {o.label}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={!!el.reverse} onChange={(e) => set({ reverse: e.target.checked })} /> Reverse
          print (^FR, white on black)
        </label>
      </div>
      <div className="section">
        <label className="check">
          <input
            type="checkbox"
            checked={!!el.block}
            onChange={(e) =>
              set({ block: e.target.checked ? { width: 300, maxLines: 2, lineSpacing: 0, justify: 'L' } : null })
            }
          />{' '}
          Text block (^FB – wrapping &amp; alignment)
        </label>
        {el.block && (
          <>
            <div className="grid3">
              <Field label="Width">
                <Num
                  value={el.block.width}
                  min={10}
                  onChange={(n) => set({ block: { ...el.block!, width: Math.round(n) } }, 'bw')}
                />
              </Field>
              <Field label="Max lines">
                <Num
                  value={el.block.maxLines}
                  min={1}
                  max={99}
                  onChange={(n) => set({ block: { ...el.block!, maxLines: Math.round(n) } }, 'bl')}
                />
              </Field>
              <Field label="Line gap">
                <Num
                  value={el.block.lineSpacing}
                  onChange={(n) => set({ block: { ...el.block!, lineSpacing: Math.round(n) } }, 'bs')}
                />
              </Field>
            </div>
            <div className="seg">
              {(['L', 'C', 'R', 'J'] as const).map((j) => (
                <button
                  key={j}
                  className={el.block!.justify === j ? 'on' : ''}
                  onClick={() => set({ block: { ...el.block!, justify: j } })}
                >
                  {{ L: 'Left', C: 'Centre', R: 'Right', J: 'Justify' }[j]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function BarcodeProps({
  el,
  set,
  template,
}: {
  el: BarcodeElement;
  set: (p: Partial<BarcodeElement>, key?: string) => void;
  template: Template;
}) {
  const info = symbologyInfo(el.symbology);
  return (
    <>
      <div className="section">
        <h3>Symbology</h3>
        <select
          value={el.symbology}
          onChange={(e) => {
            const s = symbologyInfo(e.target.value as BarcodeElement['symbology']);
            set({
              symbology: s.id,
              data: /\{\{/.test(el.data) ? el.data : s.sample,
              orientation: s.rotatable ? el.orientation : 'N',
              showText: s.supportsText,
              moduleWidth: s.twoD ? Math.max(3, el.moduleWidth) : Math.min(el.moduleWidth, 4),
              height: s.twoD ? 10 : Math.max(el.height, 40),
            });
          }}
        >
          <optgroup label="Linear">
            {SYMBOLOGIES.filter((s) => !s.twoD).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="2D">
            {SYMBOLOGIES.filter((s) => s.twoD).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </optgroup>
        </select>
        <div className="row" style={{ alignItems: 'center' }}>
          <span className="small muted" style={{ flex: 1 }}>
            Data
          </span>
          <VarInsert template={template} onInsert={(s) => set({ data: el.data + s })} />
        </div>
        <input value={el.data} onChange={(e) => set({ data: e.target.value }, 'data')} className="mono" />
      </div>
      <div className="section">
        <div className="grid2">
          {(!info.twoD || el.symbology === 'pdf417') && (
            <Field label={el.symbology === 'pdf417' ? 'Row height' : 'Bar height (dots)'}>
              <Num value={el.height} min={1} onChange={(n) => set({ height: Math.round(n) }, 'h')} />
            </Field>
          )}
          <Field
            label={
              info.twoD
                ? el.symbology === 'qrcode'
                  ? 'Magnification (1–10)'
                  : 'Module size'
                : 'Narrow bar (^BY, 1–10)'
            }
          >
            <Num
              value={el.moduleWidth}
              min={1}
              max={info.twoD ? 40 : 10}
              onChange={(n) => set({ moduleWidth: Math.round(n) }, 'mw')}
            />
          </Field>
          {info.supportsRatio && (
            <Field label="Wide:narrow ratio">
              <Num value={el.ratio} min={2} max={3} step={0.1} onChange={(n) => set({ ratio: n }, 'ratio')} />
            </Field>
          )}
          {el.symbology === 'qrcode' && (
            <Field label="Error correction">
              <select
                value={el.qrErrorCorrection ?? 'M'}
                onChange={(e) => set({ qrErrorCorrection: e.target.value as 'M' })}
              >
                <option value="L">L – 7%</option>
                <option value="M">M – 15%</option>
                <option value="Q">Q – 25%</option>
                <option value="H">H – 30%</option>
              </select>
            </Field>
          )}
          {el.symbology === 'code128' && (
            <Field label="Mode">
              <select value={el.code128Mode ?? 'N'} onChange={(e) => set({ code128Mode: e.target.value as 'N' })}>
                <option value="N">Normal</option>
                <option value="A">Automatic (best compression)</option>
                <option value="U">UCC case</option>
                <option value="D">GS1-128</option>
              </select>
            </Field>
          )}
          {el.symbology === 'pdf417' && (
            <Field label="Columns (blank = auto)">
              <Num
                value={el.pdf417Columns ?? null}
                min={1}
                max={30}
                onChange={(n) => set({ pdf417Columns: Math.round(n) || undefined }, 'pc')}
              />
            </Field>
          )}
          {el.symbology === 'pdf417' && (
            <Field label="Security level (0–8)">
              <Num
                value={el.pdf417Security ?? 0}
                min={0}
                max={8}
                onChange={(n) => set({ pdf417Security: Math.round(n) }, 'ps')}
              />
            </Field>
          )}
        </div>
        {info.rotatable && (
          <div className="seg">
            {ORIENTS.map((o) => (
              <button
                key={o.o}
                className={el.orientation === o.o ? 'on' : ''}
                onClick={() => set({ orientation: o.o })}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
        {info.supportsText && (
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={el.showText} onChange={(e) => set({ showText: e.target.checked })} />{' '}
              Human-readable
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={el.textAbove}
                disabled={!el.showText}
                onChange={(e) => set({ textAbove: e.target.checked })}
              />{' '}
              Above
            </label>
          </div>
        )}
        {info.supportsCheck && (
          <label className="check">
            <input type="checkbox" checked={el.checkDigit} onChange={(e) => set({ checkDigit: e.target.checked })} />{' '}
            Check digit
          </label>
        )}
      </div>
    </>
  );
}

// layers
export function LayersPanel({
  template,
  selected,
  onSelect,
  update,
}: {
  template: Template;
  selected: string[];
  onSelect: (ids: string[]) => void;
  update: Upd;
}) {
  const set = (id: string, patch: Partial<LabelElement>) =>
    update((t) => ({
      ...t,
      elements: t.elements.map((x) => (x.id === id ? ({ ...x, ...patch } as LabelElement) : x)),
    }));
  const move = (id: string, dir: -1 | 1) =>
    update((t) => {
      const els = [...t.elements];
      const i = els.findIndex((e) => e.id === id),
        j = i + dir;
      if (i < 0 || j < 0 || j >= els.length) return t;
      [els[i], els[j]] = [els[j], els[i]];
      return { ...t, elements: els };
    });
  if (!template.elements.length)
    return (
      <div className="empty small">
        No elements yet. Drag something from the toolbox or the Insert ribbon onto the label.
      </div>
    );
  return (
    <div className="stack" style={{ gap: 2 }}>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Top of the list prints last (on top).
      </div>
      {[...template.elements].reverse().map((el) => (
        <div
          key={el.id}
          className={`layer ${selected.includes(el.id) ? 'active' : ''}`}
          onClick={(e) => onSelect(e.shiftKey || e.metaKey ? [...selected, el.id] : [el.id])}
        >
          <Icon
            name={el.type === 'barcode' ? (symbologyInfo(el.symbology).twoD ? 'qr' : 'barcode') : el.type}
            size={14}
          />
          <span className="name">{elementTitle(el)}</span>
          <button
            className="icon ghost"
            title="Up"
            onClick={(e) => {
              e.stopPropagation();
              move(el.id, 1);
            }}
          >
            <Icon name="up" size={13} />
          </button>
          <button
            className="icon ghost"
            title="Down"
            onClick={(e) => {
              e.stopPropagation();
              move(el.id, -1);
            }}
          >
            <Icon name="down" size={13} />
          </button>
          <button
            className="icon ghost"
            title="Visible"
            onClick={(e) => {
              e.stopPropagation();
              set(el.id, { hidden: !el.hidden });
            }}
          >
            <Icon name={el.hidden ? 'eyeoff' : 'eye'} size={13} />
          </button>
          <button
            className="icon ghost"
            title="Lock"
            onClick={(e) => {
              e.stopPropagation();
              set(el.id, { locked: !el.locked });
            }}
          >
            <Icon name={el.locked ? 'lock' : 'unlock'} size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

// variables
export function VariablesPanel({ template, update }: { template: Template; update: Upd }) {
  const used = new Set(templateReferencedVariables(template));
  const defined = new Set(template.variables.map((v) => v.name));
  const undefinedRefs = [...used].filter((v) => !defined.has(v));
  const setVar = (i: number, patch: Partial<TemplateVariable>, key?: string) =>
    update(
      (t) => ({ ...t, variables: t.variables.map((v, j) => (j === i ? { ...v, ...patch } : v)) }),
      key ? `var${i}:${key}` : undefined,
    );
  const rename = (i: number, name: string) =>
    update((t) => {
      const old = t.variables[i].name;
      const re = new RegExp(`\\{\\{\\s*${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s|:}])`, 'g');
      const swap = (s: string) => s.replace(re, `{{${name}`);
      return {
        ...t,
        variables: t.variables.map((v, j) => (j === i ? { ...v, name } : v)),
        elements: t.elements.map((e) =>
          e.type === 'text'
            ? { ...e, text: swap(e.text) }
            : e.type === 'barcode'
              ? { ...e, data: swap(e.data) }
              : e.type === 'raw'
                ? { ...e, zpl: swap(e.zpl) }
                : e,
        ),
      };
    }, `var${i}:name`);
  const add = (name?: string) =>
    update((t) => {
      let n = name ?? 'field';
      if (!name) for (let k = t.variables.length + 1; t.variables.some((v) => v.name === n); k++) n = `field${k}`;
      return {
        ...t,
        variables: [...t.variables, { name: n, label: '', type: 'text', defaultValue: '', required: false }],
      };
    });
  return (
    <div className="stack">
      <div className="small muted">
        Use <code>{'{{name}}'}</code> in any text, barcode or raw ZPL field. Filters: <code>{'{{name|upper}}'}</code>,{' '}
        <code>|pad:6</code>, <code>|default:N/A</code>, <code>|truncate:20</code>. Built-ins: <code>{'{{$date}}'}</code>
        , <code>{'{{$date:DD/MM/YY}}'}</code>, <code>{'{{$time}}'}</code>, <code>{'{{$index}}'}</code>.
      </div>
      {undefinedRefs.length > 0 && (
        <div className="notice warn">
          Referenced but not defined:{' '}
          {undefinedRefs.map((v) => (
            <button key={v} className="chip" style={{ marginLeft: 4 }} onClick={() => add(v)}>
              + {v}
            </button>
          ))}
        </div>
      )}
      {template.variables.map((v, i) => (
        <div key={i} className="var-row">
          <div className="row">
            <Field label="Name">
              <input
                className="mono"
                value={v.name}
                onChange={(e) => rename(i, e.target.value.replace(/[^\w.-]/g, '_'))}
              />
            </Field>
            <Field label="Type">
              <select value={v.type} onChange={(e) => setVar(i, { type: e.target.value as TemplateVariable['type'] })}>
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="select">List</option>
              </select>
            </Field>
            <button
              className="icon ghost shrink danger"
              title="Remove"
              onClick={() => update((t) => ({ ...t, variables: t.variables.filter((_, j) => j !== i) }))}
            >
              <Icon name="trash" />
            </button>
          </div>
          <Field label="Prompt / label">
            <input value={v.label ?? ''} onChange={(e) => setVar(i, { label: e.target.value }, 'label')} />
          </Field>
          <Field label="Default (also used for preview)">
            <input value={v.defaultValue} onChange={(e) => setVar(i, { defaultValue: e.target.value }, 'def')} />
          </Field>
          {v.type === 'select' && (
            <Field label="Options (comma separated)">
              <input
                value={(v.options ?? []).join(', ')}
                onChange={(e) =>
                  setVar(
                    i,
                    {
                      options: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    },
                    'opts',
                  )
                }
              />
            </Field>
          )}
          <div className="row" style={{ alignItems: 'center' }}>
            <label className="check">
              <input type="checkbox" checked={v.required} onChange={(e) => setVar(i, { required: e.target.checked })} />{' '}
              Required
            </label>
            <Field label="Max length">
              <Num
                value={v.maxLength ?? null}
                min={0}
                onChange={(n) => setVar(i, { maxLength: n || undefined }, 'max')}
              />
            </Field>
          </div>
          {!used.has(v.name) && <div className="small muted">Not used on the label yet.</div>}
        </div>
      ))}
      <button onClick={() => add()}>
        <Icon name="plus" /> Add variable
      </button>
    </div>
  );
}

// label setup
export function LabelPanel({
  template: t,
  update,
  sizeTolerance,
}: {
  template: Template;
  update: Upd;
  sizeTolerance: number;
}) {
  const { unit, printers } = useApp();
  const [presetKey, setPresetKey] = useState('');
  const set = (patch: Partial<Template>, key?: string) =>
    update((x) => ({ ...x, ...patch }), key ? `label:${key}` : undefined);
  const st = t.settings ?? {};
  const setS = (patch: Partial<Template['settings']>, key?: string) =>
    update((x) => ({ ...x, settings: { ...x.settings, ...patch } }), key ? `ls:${key}` : undefined);
  const matches = printers.filter(
    (p) =>
      p.enabled &&
      Math.abs(p.media.widthMm - t.widthMm) <= sizeTolerance &&
      (p.media.tracking === 'continuous' || Math.abs(p.media.heightMm - t.heightMm) <= sizeTolerance) &&
      (!t.mediaColor || p.media.color === t.mediaColor) &&
      t.routeTags.every((tag) => p.tags.includes(tag)),
  );
  return (
    <div className="stack">
      <div className="section">
        <Field label="Template name">
          <input value={t.name} onChange={(e) => set({ name: e.target.value }, 'name')} />
        </Field>
        <Field label="Description">
          <textarea
            rows={2}
            style={{ fontFamily: 'inherit' }}
            value={t.description}
            onChange={(e) => set({ description: e.target.value }, 'desc')}
          />
        </Field>
      </div>
      <div className="section">
        <h3>Label stock</h3>
        <select
          value={presetKey}
          onChange={(e) => {
            setPresetKey('');
            const s = COMMON_SIZES.find((x) => x.label === e.target.value);
            if (s) set({ widthMm: +(s.w * 25.4).toFixed(2), heightMm: +(s.h * 25.4).toFixed(2) });
          }}
        >
          <option value="">Common sizes…</option>
          {COMMON_SIZES.map((s) => (
            <option key={s.label}>{s.label}</option>
          ))}
        </select>
        <div className="grid2">
          <Field label={`Width (${unit})`}>
            <Length mm={t.widthMm} unit={unit} onChange={(mm) => set({ widthMm: mm }, 'w')} />
          </Field>
          <Field label={`Height (${unit})`}>
            <Length mm={t.heightMm} unit={unit} onChange={(mm) => set({ heightMm: mm }, 'h')} />
          </Field>
        </div>
        <Field label="Design resolution">
          <select
            value={t.dpi}
            onChange={(e) => {
              const d = Number(e.target.value) as Dpi;
              update((x) => rescale(x, d));
            }}
          >
            {DPIS.map((d) => (
              <option key={d} value={d}>
                {d} dpi ({dpmm(d)} dots/mm)
              </option>
            ))}
          </select>
        </Field>
        <div className="small muted">Printing on a printer with a different DPI rescales automatically.</div>
      </div>
      <div className="section">
        <h3>Routing</h3>
        <Field label="Required label colour" hint="Jobs only route to printers loaded with this colour.">
          <select value={t.mediaColor ?? ''} onChange={(e) => set({ mediaColor: e.target.value || null })}>
            <option value="">Any colour</option>
            {MEDIA_COLORS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Required printer tags" hint="Comma separated, e.g. shipping, freezer">
          <input
            value={t.routeTags.join(', ')}
            onChange={(e) =>
              set(
                {
                  routeTags: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                },
                'tags',
              )
            }
          />
        </Field>
        <div className="notice small">
          <div style={{ marginBottom: 4 }}>
            <strong>{matches.length}</strong> printer{matches.length === 1 ? '' : 's'} match{' '}
            {fmtSize(t.widthMm, t.heightMm, unit)} <ColorChip color={t.mediaColor} />
          </div>
          {matches.map((p) => (
            <div key={p.id}>
              <span className={`dot ${p.status?.health ?? ''}`} /> {p.name}
            </div>
          ))}
          {!matches.length && (
            <span className="muted">
              No printer is configured with this stock – printing will fail unless one is chosen explicitly.
            </span>
          )}
        </div>
      </div>
      <div className="section">
        <h3>Print settings</h3>
        <div className="grid2">
          <Field label="Speed (^PR, in/s)">
            <select
              value={st.speed ?? ''}
              onChange={(e) => setS({ speed: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">Printer default</option>
              {[1, 2, 3, 4, 5, 6, 8, 10, 12, 14].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Darkness adjust (^MD)">
            <Num value={st.darkness ?? 0} min={-30} max={30} onChange={(n) => setS({ darkness: n || null }, 'md')} />
          </Field>
          <Field label="Label top (^LT)">
            <Num value={st.labelTop ?? 0} min={-120} max={120} onChange={(n) => setS({ labelTop: n || null }, 'lt')} />
          </Field>
        </div>
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={!!st.invertLabel}
              onChange={(e) => setS({ invertLabel: e.target.checked })}
            />{' '}
            Print upside-down (^POI)
          </label>
          <label className="check">
            <input type="checkbox" checked={!!st.mirror} onChange={(e) => setS({ mirror: e.target.checked })} /> Mirror
          </label>
        </div>
      </div>
    </div>
  );
}
