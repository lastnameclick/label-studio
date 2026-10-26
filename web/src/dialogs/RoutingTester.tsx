import { useEffect, useState } from 'react';
import { MEDIA_COLORS } from '@shared/catalog.ts';
import { api, type RouteResponse, type TemplateSummary } from '../api.ts';
import { Field, Icon, Length, Modal } from '../ui.tsx';
import { useApp } from '../shell/Shell.tsx';

/** Explains which printer a job would go to and why the others were rejected. */
export function RoutingTester({ templateId, onClose }: { templateId?: string; onClose: () => void }) {
  const { unit } = useApp();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [tpl, setTpl] = useState(templateId ?? '');
  const [w, setW] = useState(50.8);
  const [h, setH] = useState(25.4);
  const [color, setColor] = useState('');
  const [tags, setTags] = useState('');
  const [res, setRes] = useState<RouteResponse | null>(null);

  useEffect(() => {
    api
      .templates()
      .then(setTemplates)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const body: Record<string, unknown> = tpl
      ? { template: tpl }
      : { widthMm: w, heightMm: h, color: color || null, tags: tags || undefined };
    if (tpl && color) body.color = color;
    api
      .route(body)
      .then(setRes)
      .catch((e) => setRes({ printer: null, reason: e.message, candidates: [] }));
  }, [tpl, w, h, color, tags]);

  return (
    <Modal title="Printer routing" onClose={onClose} wide footer={<button onClick={onClose}>Close</button>}>
      <div className="grid2">
        <Field label="Template">
          <select value={tpl} onChange={(e) => setTpl(e.target.value)}>
            <option value="">— custom size —</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tpl ? 'Colour override' : 'Label colour'}>
          <select value={color} onChange={(e) => setColor(e.target.value)}>
            <option value="">{tpl ? 'Use template colour' : 'Any'}</option>
            {MEDIA_COLORS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        {!tpl && (
          <Field label={`Width (${unit})`}>
            <Length mm={w} unit={unit} onChange={setW} />
          </Field>
        )}
        {!tpl && (
          <Field label={`Height (${unit})`}>
            <Length mm={h} unit={unit} onChange={setH} />
          </Field>
        )}
        {!tpl && (
          <Field label="Tags">
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="comma separated" />
          </Field>
        )}
      </div>
      {res && (
        <>
          <div className={`notice ${res.printer ? 'ok' : 'err'}`}>
            <Icon name="route" size={14} /> {res.reason}
          </div>
          {res.candidates.length > 0 && (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Printer</th>
                  <th>Match</th>
                  <th>Why not</th>
                </tr>
              </thead>
              <tbody>
                {res.candidates.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.name}
                      {res.printer?.id === c.id ? ' ★' : ''}
                    </td>
                    <td>{c.match ? '✓' : '✗'}</td>
                    <td className="small">{c.reasons.join('; ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="small muted">
            Among matching printers the highest priority wins, then the shortest queue, then the least recently used
            (round-robin). Offline printers are skipped; failed jobs fail over to the next match.
          </div>
        </>
      )}
    </Modal>
  );
}
