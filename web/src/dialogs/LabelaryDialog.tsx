import { useEffect, useState } from 'react';
import type { Template } from '@shared/types.ts';
import { compileLabel } from '@shared/zpl.ts';
import { dpmm } from '@shared/catalog.ts';
import { api } from '../api.ts';
import { Modal } from '../ui.tsx';

/** Optional printer-accurate render via the Labelary web service (opt-in on the server). */
export function LabelaryDialog({
  template: t,
  values,
  onClose,
}: {
  template: Template;
  values: Record<string, string>;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api
      .labelary(
        compileLabel(t, { values }),
        dpmm(t.dpi),
        +(t.widthMm / 25.4).toFixed(2),
        +(t.heightMm / 25.4).toFixed(2),
      )
      .then(setUrl)
      .catch((e) => setErr(e.message));
  }, [t, values]);
  return (
    <Modal title="Printer-accurate preview" onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      {err ? (
        <div className="stack">
          <div className="notice warn">{err}</div>
          <div className="small muted">
            This preview sends the label's ZPL to the third-party Labelary service (api.labelary.com), so it is off by
            default. Start the server with <code>ENABLE_LABELARY=1</code> to enable it. The built-in designer preview
            works offline.
          </div>
        </div>
      ) : url ? (
        <img
          src={url}
          alt="Rendered label"
          style={{ maxWidth: '100%', border: '1px solid var(--line)', background: '#fff' }}
        />
      ) : (
        <div className="muted">Rendering…</div>
      )}
    </Modal>
  );
}
