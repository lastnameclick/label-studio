import { useEffect, useState } from 'react';
import type { Template } from '@shared/types.ts';
import { api, parseCsv, type RouteResponse } from '../api.ts';
import { ColorChip, Field, Icon, Modal, Num, fmtSize, useToast } from '../ui.tsx';
import { useApp } from '../shell/Shell.tsx';
import { useShell } from '../shell/commands.ts';

export function PrintDialog({
  template: t,
  onClose,
  inline = false,
}: {
  template: Template;
  onClose: () => void;
  inline?: boolean;
}) {
  const toast = useToast();
  const shell = useShell();
  const { printers, unit } = useApp();
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(t.variables.map((v) => [v.name, v.defaultValue])),
  );
  const [csv, setCsv] = useState(() => t.variables.map((v) => v.name).join(',') + '\n');
  const [copies, setCopies] = useState(1);
  const [printer, setPrinter] = useState('');
  const [route, setRoute] = useState<RouteResponse | null>(null);
  const [zpl, setZpl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const records = mode === 'batch' ? parseCsv(csv) : [values];

  useEffect(() => {
    api
      .route({ template: inline ? t : t.id, printer: printer || undefined })
      .then(setRoute)
      .catch((e) => setRoute({ printer: null, reason: e.message, candidates: [] }));
  }, [t, inline, printer]);

  const body = () => ({ records, copies, printer: printer || undefined });
  const submit = async () => {
    if (!records.length) return toast('No records to print', 'err');
    setBusy(true);
    try {
      const job = inline ? await api.printInline(t, body()) : await api.print(t.id, body());
      toast(`Queued ${job.labels} label${job.labels > 1 ? 's' : ''} × ${copies} on ${job.printerName}`, 'ok');
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const preview = async () => {
    try {
      const b = { ...body(), printer: route?.printer?.id };
      setZpl(inline ? await api.renderInline(t, b) : await api.render(t.id, b));
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <Modal
      title={`Print “${t.name}”`}
      onClose={onClose}
      wide
      footer={
        <>
          <button
            onClick={() => {
              onClose();
              shell.openTab({ kind: 'jobs' });
            }}
          >
            View jobs
          </button>
          <div style={{ flex: 1 }} />
          <button onClick={preview}>
            <Icon name="code" /> Preview ZPL
          </button>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !route?.printer} onClick={submit}>
            <Icon name="printer" /> Print
          </button>
        </>
      }
    >
      <div className="row" style={{ alignItems: 'center' }}>
        <span className="chip">{fmtSize(t.widthMm, t.heightMm, unit)}</span>
        <ColorChip color={t.mediaColor} />
        {t.routeTags.map((tag) => (
          <span key={tag} className="chip">
            #{tag}
          </span>
        ))}
        <div style={{ flex: 1 }} />
        {t.variables.length > 0 && (
          <div className="seg shrink">
            <button className={mode === 'single' ? 'on' : ''} onClick={() => setMode('single')}>
              Single
            </button>
            <button className={mode === 'batch' ? 'on' : ''} onClick={() => setMode('batch')}>
              Batch (CSV)
            </button>
          </div>
        )}
      </div>

      {mode === 'single' && t.variables.length > 0 && (
        <div className="grid2">
          {t.variables.map((v) => (
            <Field key={v.name} label={`${v.label || v.name}${v.required ? ' *' : ''}`}>
              {v.type === 'select' ? (
                <select
                  value={values[v.name] ?? ''}
                  onChange={(e) => setValues({ ...values, [v.name]: e.target.value })}
                >
                  {(v.options ?? []).map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={v.type === 'number' ? 'number' : v.type === 'date' ? 'date' : 'text'}
                  value={values[v.name] ?? ''}
                  maxLength={v.maxLength}
                  onChange={(e) => setValues({ ...values, [v.name]: e.target.value })}
                />
              )}
            </Field>
          ))}
        </div>
      )}
      {mode === 'batch' && (
        <Field
          label={`CSV / TSV with a header row – one label per row (${records.length} record${records.length === 1 ? '' : 's'})`}
          hint="Paste straight from a spreadsheet. Use {{$index}} on the label for numbering."
        >
          <textarea rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} />
        </Field>
      )}

      <div className="grid2">
        <Field label="Copies of each label">
          <Num value={copies} min={1} max={10000} onChange={(n) => setCopies(Math.round(n))} />
        </Field>
        <Field label="Printer">
          <select value={printer} onChange={(e) => setPrinter(e.target.value)}>
            <option value="">Automatic (route by size{t.mediaColor ? ' + colour' : ''})</option>
            {printers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.enabled}>
                {p.name} — {fmtSize(p.media.widthMm, p.media.heightMm, unit)} {p.media.color}
                {p.status ? ` · ${p.status.health}` : ''}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className={`notice ${route?.printer ? 'ok' : 'err'}`}>
        <Icon name="route" size={14} /> {route ? route.reason : 'Checking route…'}
        {!route?.printer && route?.candidates?.length ? (
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {route.candidates.map((c) => (
              <li key={c.id}>
                {c.name}: {c.reasons.join('; ')}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {zpl !== null && <pre style={{ maxHeight: 220, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{zpl}</pre>}
    </Modal>
  );
}
