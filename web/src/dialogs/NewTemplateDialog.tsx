import { useState } from 'react';
import { DPIS, type Dpi, type Template } from '@shared/types.ts';
import { COMMON_SIZES, MEDIA_COLORS, dpmm } from '@shared/catalog.ts';
import { api } from '../api.ts';
import { blankTemplate } from '../lib/defaults.ts';
import { Field, Length, Modal, useToast } from '../ui.tsx';
import { useApp } from '../shell/Shell.tsx';

export function NewTemplateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (t: Template) => void }) {
  const toast = useToast();
  const { unit, printers } = useApp();
  const [t, setT] = useState(() => ({ ...blankTemplate(), name: 'New label' }));
  const loaded = [
    ...new Map(printers.map((p) => [`${p.media.widthMm}x${p.media.heightMm}x${p.media.color}`, p])).values(),
  ];
  const create = async () => {
    try {
      onCreated(await api.createTemplate(t));
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title="New label"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={create}>
            Create
          </button>
        </>
      }
    >
      <Field label="Name">
        <input
          autoFocus
          value={t.name}
          onChange={(e) => setT({ ...t, name: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && create()}
        />
      </Field>
      {loaded.length > 0 && (
        <Field label="Match stock loaded in a printer">
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {loaded.map((p) => (
              <button
                key={p.id}
                className="shrink"
                onClick={() =>
                  setT({
                    ...t,
                    widthMm: p.media.widthMm,
                    heightMm: p.media.heightMm,
                    mediaColor: p.media.color,
                    dpi: p.dpi,
                  })
                }
              >
                {p.name}:{' '}
                {unit === 'in'
                  ? `${+(p.media.widthMm / 25.4).toFixed(2)}×${+(p.media.heightMm / 25.4).toFixed(2)}″`
                  : `${p.media.widthMm}×${p.media.heightMm}mm`}{' '}
                {p.media.color}
              </button>
            ))}
          </div>
        </Field>
      )}
      <Field label="Common sizes">
        <select
          value=""
          onChange={(e) => {
            const s = COMMON_SIZES.find((x) => x.label === e.target.value);
            if (s) setT({ ...t, widthMm: +(s.w * 25.4).toFixed(2), heightMm: +(s.h * 25.4).toFixed(2) });
          }}
        >
          <option value="">Choose…</option>
          {COMMON_SIZES.map((s) => (
            <option key={s.label}>{s.label}</option>
          ))}
        </select>
      </Field>
      <div className="grid2">
        <Field label={`Width (${unit})`}>
          <Length mm={t.widthMm} unit={unit} onChange={(mm) => setT({ ...t, widthMm: mm })} />
        </Field>
        <Field label={`Height (${unit})`}>
          <Length mm={t.heightMm} unit={unit} onChange={(mm) => setT({ ...t, heightMm: mm })} />
        </Field>
        <Field label="Resolution">
          <select value={t.dpi} onChange={(e) => setT({ ...t, dpi: Number(e.target.value) as Dpi })}>
            {DPIS.map((d) => (
              <option key={d} value={d}>
                {d} dpi ({dpmm(d)} dots/mm)
              </option>
            ))}
          </select>
        </Field>
        <Field label="Label colour (routing)">
          <select value={t.mediaColor ?? ''} onChange={(e) => setT({ ...t, mediaColor: e.target.value || null })}>
            <option value="">Any colour</option>
            {MEDIA_COLORS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}
