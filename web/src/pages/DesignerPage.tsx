import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LabelElement, Template } from '@shared/types.ts';
import { compileLabel } from '@shared/zpl.ts';
import { dotsToMm, symbologyInfo, SYMBOLOGIES } from '@shared/catalog.ts';
import { api, download } from '../api.ts';
import { Icon, fmtSize, useToast } from '../ui.tsx';
import { DRAG_MIME, dragPayloadFor, usePublish, useShell, type CommandMap, type DocBridge } from '../shell/commands.ts';
import { useApp } from '../shell/Shell.tsx';
import { Canvas, cursorStore } from '../designer/Canvas.tsx';
import { Inspector, LabelPanel, LayersPanel, VariablesPanel } from '../designer/Panels.tsx';
import {
  align,
  canRotate,
  cloneElements,
  labelDots,
  reorder,
  rotate,
  sampleValues,
  type AlignMode,
} from '../designer/ops.ts';
import { newElement } from '../lib/defaults.ts';
import { isDraftId } from '../lib/quick.ts';
import { normalizeSource, readFileAsDataUrl, rasterize, rebuildImage } from '../lib/image.ts';
import { PrintDialog } from '../dialogs/PrintDialog.tsx';
import { RoutingTester } from '../dialogs/RoutingTester.tsx';
import { LabelaryDialog } from '../dialogs/LabelaryDialog.tsx';

let clipboard: LabelElement[] = [];

function exportJson(t: Template) {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = t;
  download(`${t.name}.json`, JSON.stringify(rest, null, 2), 'application/json');
}

interface Hist {
  past: Template[];
  present: Template;
  future: Template[];
}

export function DesignerPage({
  id,
  draft,
  tabKey,
  active,
  bridge,
}: {
  id: string;
  draft?: Template;
  tabKey: string;
  active: boolean;
  bridge: { current: DocBridge | null };
}) {
  const isDraft = isDraftId(id);
  const toast = useToast();
  const shell = useShell();
  const { unit } = useApp();
  const [hist, setHist] = useState<Hist | null>(null);
  const [saved, setSaved] = useState<Template | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [zoom, setZoom] = useState(2);
  const [grid, setGrid] = useState(true);
  const [snap, setSnap] = useState(true);
  const [showZpl, setShowZpl] = useState(false);
  const [side, setSide] = useState<'props' | 'layers' | 'data' | 'label'>('props');
  const [dialog, setDialog] = useState<null | 'print' | 'route' | 'labelary'>(null);
  const [tolerance, setTolerance] = useState(1.5);
  const lastCoalesce = useRef<{ key: string; at: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingImagePos = useRef<{ x: number; y: number } | null>(null);
  const stageWrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const open = (t: Template) => {
      setHist({ past: [], present: t, future: [] });
      setSaved(t);
      shell.renameTab(tabKey, t.name);
      requestAnimationFrame(() => fitZoom(t));
    };
    if (isDraft) {
      if (!draft) {
        setError('This quick label was not saved and is no longer available.');
        return;
      }
      open(draft);
      // QuickLabel: select the text box and put the cursor in it, ready to type.
      const textEl = draft.elements.find((e) => e.type === 'text');
      if (textEl) {
        setSelected([textEl.id]);
        setTimeout(() => {
          const ta = document.querySelector<HTMLTextAreaElement>(`textarea[data-el-text="${textEl.id}"]`);
          ta?.focus();
          ta?.select();
        }, 80);
      }
    } else
      api
        .template(id)
        .then(open)
        .catch((e) => setError(e.message));
    api
      .health()
      .then((h) => setTolerance(h.sizeToleranceMm))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const t = hist?.present ?? null;
  const presentRef = useRef<Template | null>(null);
  presentRef.current = t;
  const dirty = !!t && t !== saved;

  // history
  const update = useCallback((fn: (t: Template) => Template, coalesce?: string) => {
    setHist((h) => {
      if (!h) return h;
      const next = fn(h.present);
      if (next === h.present) return h;
      const now = Date.now();
      const lc = lastCoalesce.current;
      const merge = coalesce && lc && lc.key === coalesce && now - lc.at < 1500;
      lastCoalesce.current = coalesce ? { key: coalesce, at: now } : null;
      return merge
        ? { ...h, present: next, future: [] }
        : { past: [...h.past.slice(-99), h.present], present: next, future: [] };
    });
  }, []);
  const checkpoint = useCallback(() => {
    lastCoalesce.current = null;
    setHist((h) => (h ? { ...h, past: [...h.past.slice(-99), h.present], future: [] } : h));
  }, []);
  const live = useCallback(
    (fn: (t: Template) => Template) => setHist((h) => (h ? { ...h, present: fn(h.present) } : h)),
    [],
  );
  const undo = () =>
    setHist((h) =>
      h && h.past.length
        ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }
        : h,
    );
  const redo = () =>
    setHist((h) =>
      h && h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h,
    );

  const values = useMemo(() => (t ? sampleValues(t) : {}), [t]);

  function fitZoom(tt = t) {
    if (!tt || !stageWrap.current) return;
    const L = labelDots(tt);
    const r = stageWrap.current.getBoundingClientRect();
    const z = Math.min((r.width - 120) / L.w, (r.height - 120) / L.h);
    setZoom(Math.max(0.25, Math.min(8, Math.floor(z * 4) / 4)));
  }

  // element ops
  const addElement = (type: string, x?: number, y?: number, extra: Record<string, unknown> = {}) => {
    if (!t) return;
    const L = labelDots(t);
    const px = x ?? Math.round(L.w * 0.08 + (t.elements.length % 6) * 12);
    const py = y ?? Math.round(L.h * 0.12 + (t.elements.length % 6) * 12);
    if (type === 'image') {
      pendingImagePos.current = { x: px, y: py };
      fileRef.current?.click();
      return;
    }
    let el: LabelElement;
    if (type === 'var') {
      let name = t.variables[0]?.name;
      if (!name) {
        name = 'field1';
        update((tt) => ({
          ...tt,
          variables: [
            ...tt.variables,
            { name: 'field1', label: 'Field 1', type: 'text', defaultValue: 'Sample', required: false },
          ],
        }));
      }
      el = { ...(newElement('text', px, py, t.dpi) as Extract<LabelElement, { type: 'text' }>), text: `{{${name}}}` };
    } else el = newElement(type as LabelElement['type'], px, py, t.dpi, extra);
    update((tt) => ({ ...tt, elements: [...tt.elements, el] }));
    setSelected([el.id]);
    setSide('props');
  };

  const onImageFile = async (file: File) => {
    if (!t) return;
    try {
      const src = await normalizeSource(await readFileAsDataUrl(file));
      const L = labelDots(t);
      const pos = pendingImagePos.current ?? { x: 10, y: 10 };
      const maxW = Math.max(16, L.w * 0.5),
        maxH = Math.max(16, L.h * 0.8);
      const k = Math.min(maxW / src.w, maxH / src.h, 1);
      const w = Math.max(8, Math.round(src.w * k)),
        h = Math.max(8, Math.round(src.h * k));
      const bitmap = await rasterize(src.url, w, h, 128, true, false);
      const el: LabelElement = {
        ...(newElement('image', pos.x, pos.y, t.dpi) as Extract<LabelElement, { type: 'image' }>),
        width: w,
        height: h,
        source: src.url,
        bitmap,
      };
      update((tt) => ({ ...tt, elements: [...tt.elements, el] }));
      setSelected([el.id]);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const del = () => {
    update((tt) => ({ ...tt, elements: tt.elements.filter((e) => !selected.includes(e.id) || e.locked) }));
    setSelected([]);
  };
  const dup = () => {
    if (!t) return;
    const copies = cloneElements(t.elements.filter((e) => selected.includes(e.id)));
    update((tt) => ({ ...tt, elements: [...tt.elements, ...copies] }));
    setSelected(copies.map((c) => c.id));
  };
  const copy = () => {
    if (t) {
      clipboard = structuredClone(t.elements.filter((e) => selected.includes(e.id)));
      toast(`Copied ${clipboard.length} element${clipboard.length > 1 ? 's' : ''}`);
    }
  };
  const paste = () => {
    if (!clipboard.length) return;
    const copies = cloneElements(clipboard, 12);
    clipboard = copies;
    update((tt) => ({ ...tt, elements: [...tt.elements, ...copies] }));
    setSelected(copies.map((c) => c.id));
  };
  const nudge = useCallback(
    (dx: number, dy: number) =>
      update(
        (tt) => ({
          ...tt,
          elements: tt.elements.map((e) =>
            selected.includes(e.id) && !e.locked ? { ...e, x: Math.max(0, e.x + dx), y: Math.max(0, e.y + dy) } : e,
          ),
        }),
        'nudge',
      ),
    [selected, update],
  );

  // arrow-key nudging (not a menu command)
  useEffect(() => {
    if (!active) return;
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
        document.querySelector('.modal-back') ||
        !selected.length
      )
        return;
      const step = e.shiftKey ? 10 : 1;
      const m: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      if (m[e.key]) {
        e.preventDefault();
        nudge(...m[e.key]);
      }
      if (e.key === 'Escape') setSelected([]);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [active, selected, nudge]);

  /** QuickLabel -> library: create a real template, then swap the draft tab for it. */
  const saveDraft = async (): Promise<Template | null> => {
    if (!t) return null;
    const base = window.prompt('Save this label to the library as:', t.name)?.trim();
    if (!base) return null;
    try {
      const taken = new Set((await api.templates()).map((x) => x.name.toLowerCase()));
      let name = base;
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})`;
      const { id: _id, ...rest } = t;
      const created = await api.createTemplate({ ...rest, name });
      toast(`Saved "${created.name}" to the library`, 'ok');
      shell.closeTab(tabKey, true);
      shell.openTab({ kind: 'design', id: created.id, title: created.name });
      return created;
    } catch (e) {
      toast((e as Error).message, 'err');
      return null;
    }
  };

  const save = async (silent = false): Promise<Template | null> => {
    if (!t) return null;
    if (isDraft) return saveDraft();
    try {
      const s = await api.saveTemplate(t);
      // keep the in-memory object identity so "dirty" resets without disturbing undo history
      setSaved(t);
      shell.renameTab(tabKey, s.name);
      if (!silent) toast('Saved', 'ok');
      return t;
    } catch (e) {
      toast((e as Error).message, 'err');
      return null;
    }
  };
  const saveCopy = async () => {
    if (!t) return;
    if (isDraft) {
      await saveDraft();
      return;
    }
    try {
      let name = `${t.name} copy`;
      const existing = new Set((await api.templates()).map((x) => x.name.toLowerCase()));
      for (let i = 2; existing.has(name.toLowerCase()); i++) name = `${t.name} copy ${i}`;
      const c = await api.createTemplate({ ...t, name });
      shell.openTab({ kind: 'design', id: c.id, title: c.name });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const print = async () => {
    if (!isDraft && dirty && !(await save(true))) return;
    setDialog('print');
  };

  const sel = t?.elements.filter((e) => selected.includes(e.id)) ?? [];
  const hasSel = sel.length > 0;
  const zplText = useMemo(() => (t && showZpl ? compileLabel(t, { values }) : ''), [t, showZpl, values]);

  const alignCmd = (m: AlignMode) => ({ run: () => t && update((tt) => align(tt, selected, m)), enabled: hasSel });
  const commands: CommandMap = t
    ? {
        'file.save': { run: () => save(), enabled: dirty || isDraft, label: isDraft ? 'Save to library…' : undefined },
        'file.saveCopy': { run: saveCopy },
        'file.exportZpl': { run: () => download(`${t.name}.zpl`, compileLabel(t, { values })) },
        'file.exportJson': { run: () => exportJson(t) },
        'file.print': { run: print },
        'edit.undo': { run: undo, enabled: !!hist?.past.length },
        'edit.redo': { run: redo, enabled: !!hist?.future.length },
        'edit.copy': { run: copy, enabled: hasSel },
        'edit.paste': { run: paste, enabled: clipboard.length > 0 },
        'edit.duplicate': { run: dup, enabled: hasSel },
        'edit.delete': { run: del, enabled: hasSel },
        'edit.selectAll': { run: () => setSelected(t.elements.map((e) => e.id)), enabled: t.elements.length > 0 },
        'view.zoomIn': { run: () => setZoom((z) => Math.min(12, +(z * 1.25).toFixed(2))) },
        'view.zoomOut': { run: () => setZoom((z) => Math.max(0.25, +(z / 1.25).toFixed(2))) },
        'view.zoomFit': { run: () => fitZoom() },
        'view.zoom100': { run: () => setZoom(1), label: `${Math.round(zoom * 100)}%` },
        'view.grid': { run: () => setGrid((g) => !g), checked: grid },
        'view.snap': { run: () => setSnap((s) => !s), checked: snap },
        'view.zpl': { run: () => setShowZpl((s) => !s), checked: showZpl },
        'view.labelary': { run: () => setDialog('labelary') },
        'insert.text': { run: () => addElement('text') },
        'insert.var': { run: () => addElement('var') },
        ...Object.fromEntries(
          SYMBOLOGIES.map((s) => [
            `insert.barcode.${s.id}`,
            { run: () => addElement('barcode', undefined, undefined, { symbology: s.id }) },
          ]),
        ),
        'insert.box': { run: () => addElement('box') },
        'insert.line': { run: () => addElement('line') },
        'insert.ellipse': { run: () => addElement('ellipse') },
        'insert.image': { run: () => addElement('image') },
        'insert.raw': { run: () => addElement('raw') },
        'arrange.alignLeft': alignCmd('left'),
        'arrange.alignCenter': alignCmd('center'),
        'arrange.alignRight': alignCmd('right'),
        'arrange.alignTop': alignCmd('top'),
        'arrange.alignMiddle': alignCmd('middle'),
        'arrange.alignBottom': alignCmd('bottom'),
        'arrange.rotate': {
          run: () =>
            update((tt) => ({
              ...tt,
              elements: tt.elements.map((e) => (selected.includes(e.id) && !e.locked ? rotate(e) : e)),
            })),
          enabled: sel.some(canRotate),
        },
        'arrange.front': { run: () => update((tt) => reorder(tt, selected, 'front')), enabled: hasSel },
        'arrange.forward': { run: () => update((tt) => reorder(tt, selected, 'forward')), enabled: hasSel },
        'arrange.backward': { run: () => update((tt) => reorder(tt, selected, 'backward')), enabled: hasSel },
        'arrange.back': { run: () => update((tt) => reorder(tt, selected, 'back')), enabled: hasSel },
        'label.properties': { run: () => setSide('label'), checked: side === 'label' },
        'label.variables': { run: () => setSide('data'), checked: side === 'data' },
        'print.route': { run: () => setDialog('route') },
      }
    : {};

  const L = t ? labelDots(t) : { w: 0, h: 0 };
  usePublish(
    bridge,
    active,
    {
      commands,
      dirty,
      status: t ? (
        <>
          <span>
            {fmtSize(t.widthMm, t.heightMm, unit)} · {L.w}×{L.h} dots @ {t.dpi} dpi
            {t.mediaColor ? ` · ${t.mediaColor} stock` : ''}
          </span>
          <CursorPos dpi={t.dpi} unit={unit} />
          <span>
            {sel.length
              ? `${sel.length} selected`
              : `${t.elements.length} element${t.elements.length === 1 ? '' : 's'}`}
          </span>
          <span>{Math.round(zoom * 100)}%</span>
        </>
      ) : (
        'Loading…'
      ),
    },
    `${t?.widthMm}|${t?.heightMm}|${t?.dpi}|${t?.mediaColor}|${sel.length}|${t?.elements.length}|${zoom}|${unit}`,
  );

  if (error)
    return (
      <div className="page">
        <div className="notice err">{error}</div>
      </div>
    );
  if (!t || !hist) return <div className="page muted">Loading label…</div>;

  const single = sel.length === 1 ? sel[0] : null;

  return (
    <div className="designer">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImageFile(f);
          e.target.value = '';
        }}
      />
      <div className="toolbox" aria-label="Toolbox">
        {[
          ['insert.text', 'text', 'Text'],
          ['insert.var', 'text', 'Variable'],
          ['insert.barcode.code128', 'barcode', 'Barcode'],
          ['insert.barcode.qrcode', 'qr', 'QR'],
          ['insert.barcode.datamatrix', 'qr', 'Matrix'],
          ['insert.box', 'box', 'Box'],
          ['insert.line', 'line', 'Line'],
          ['insert.ellipse', 'ellipse', 'Ellipse'],
          ['insert.image', 'image', 'Image'],
          ['insert.raw', 'raw', 'ZPL'],
        ].map(([cmd, icon, label]) => (
          <button
            key={cmd}
            className="tool"
            draggable
            title={`Drag onto the label or click to add ${label.toLowerCase()}`}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_MIME, dragPayloadFor(cmd)!);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => commands[cmd]?.run()}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div ref={stageWrap} style={{ gridColumn: 2, gridRow: 1, minHeight: 0, display: 'flex' }}>
        <Canvas
          template={t}
          values={values}
          zoom={zoom}
          grid={grid}
          snap={snap}
          gridSize={Math.max(1, Math.round(t.dpi / 25.4))}
          selected={selected}
          onSelect={setSelected}
          onLive={live}
          onCheckpoint={checkpoint}
          onDragEnd={(rid) => {
            // re-rasterise a resized image so the preview equals what prints
            setTimeout(() => {
              const cur = presentRef.current?.elements.find((e) => e.id === rid);
              if (cur?.type === 'image')
                rebuildImage(cur).then((next) =>
                  live((tt) => ({ ...tt, elements: tt.elements.map((e) => (e.id === rid ? next : e)) })),
                );
            }, 0);
          }}
          onDropNew={(payload, x, y) =>
            addElement(payload.type, x, y, payload.symbology ? { symbology: payload.symbology } : {})
          }
        />
      </div>
      {showZpl && (
        <div className="zpl-drawer">
          <div
            className="row"
            style={{
              padding: '6px 10px',
              alignItems: 'center',
              borderBottom: '1px solid var(--line)',
              background: 'var(--panel)',
            }}
          >
            <h3 style={{ flex: 1 }}>ZPL output (preview values)</h3>
            <button
              className="shrink"
              onClick={() => {
                navigator.clipboard?.writeText(zplText);
                toast('ZPL copied');
              }}
            >
              <Icon name="copy" /> Copy
            </button>
            <button className="shrink ghost icon" onClick={() => setShowZpl(false)}>
              <Icon name="x" />
            </button>
          </div>
          <pre>{zplText}</pre>
        </div>
      )}
      <aside className="side">
        <div className="tabs">
          {(
            [
              ['props', 'Properties'],
              ['layers', 'Layers'],
              ['data', 'Variables'],
              ['label', 'Label'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} className={side === k ? 'active' : ''} onClick={() => setSide(k)}>
              {l}
              {k === 'data' && t.variables.length ? ` (${t.variables.length})` : ''}
            </button>
          ))}
        </div>
        <div className="side-body">
          {side === 'props' &&
            (single ? (
              <Inspector key={single.id} template={t} el={single} update={update} dpi={t.dpi} />
            ) : sel.length > 1 ? (
              <div className="stack">
                <div className="muted">{sel.length} elements selected.</div>
                <div className="small muted">
                  Use Arrange › Align to line them up, arrow keys to nudge (Shift = 10 dots).
                </div>
              </div>
            ) : (
              <EmptyProps t={t} unit={unit} />
            ))}
          {side === 'layers' && (
            <LayersPanel
              template={t}
              selected={selected}
              onSelect={(ids) => {
                setSelected(ids);
              }}
              update={update}
            />
          )}
          {side === 'data' && <VariablesPanel template={t} update={update} />}
          {side === 'label' && <LabelPanel template={t} update={update} sizeTolerance={tolerance} />}
        </div>
      </aside>
      {dialog === 'print' && <PrintDialog template={t} inline={isDraft} onClose={() => setDialog(null)} />}
      {dialog === 'route' &&
        (isDraft ? (
          <PrintDialog template={t} inline onClose={() => setDialog(null)} />
        ) : (
          <RoutingTester templateId={t.id} onClose={() => setDialog(null)} />
        ))}
      {dialog === 'labelary' && <LabelaryDialog template={t} values={values} onClose={() => setDialog(null)} />}
    </div>
  );
}

function CursorPos({ dpi, unit }: { dpi: number; unit: string }) {
  const p = useSyncExternalStore(cursorStore.subscribe, cursorStore.get);
  if (!p) return <span style={{ minWidth: 170 }}>—</span>;
  const f = (d: number) =>
    unit === 'in' ? `${(dotsToMm(d, dpi) / 25.4).toFixed(3)}″` : `${dotsToMm(d, dpi).toFixed(1)}mm`;
  return (
    <span style={{ minWidth: 170 }}>
      x {Math.round(p.x)} y {Math.round(p.y)} · {f(p.x)}, {f(p.y)}
    </span>
  );
}

function EmptyProps({ t, unit }: { t: Template; unit: 'in' | 'mm' }) {
  const barcodes = t.elements
    .filter((e) => e.type === 'barcode')
    .map((e) => (e.type === 'barcode' ? symbologyInfo(e.symbology).label : ''));
  return (
    <div className="stack">
      <div className="muted">Nothing selected.</div>
      <div className="notice small">
        <div>
          <strong>{t.name}</strong>
        </div>
        <div>
          {fmtSize(t.widthMm, t.heightMm, unit)} · {t.dpi} dpi · {t.elements.length} elements
        </div>
        {barcodes.length > 0 && <div>Barcodes: {[...new Set(barcodes)].join(', ')}</div>}
        <div>Variables: {t.variables.map((v) => v.name).join(', ') || 'none'}</div>
      </div>
      <div className="small muted">
        Drag tools from the left toolbox or the <strong>Insert</strong> ribbon onto the label. Click to select,
        Shift-click to multi-select, drag the blue handles to resize. Arrow keys nudge (Shift ×10).
      </div>
    </div>
  );
}
