import { useState } from 'react';
import { DPIS, type Template } from '@shared/types.ts';
import { dpmm } from '@shared/catalog.ts';
import { api } from '../api.ts';
import { Field, Icon, Modal, useToast } from '../ui.tsx';

export function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (t: Template) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [zpl, setZpl] = useState('');
  const [name, setName] = useState('Imported label');
  const [dpi, setDpi] = useState(203);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ template: Template; warnings: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = mode === 'file' ? await api.importFile(file!, dpi) : await api.importZpl(zpl, name, dpi);
      if (r.warnings.length) setResult(r);
      else {
        toast(`Imported "${r.template.name}"`, 'ok');
        onImported(r.template);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (result)
    return (
      <Modal
        title="Imported with notes"
        onClose={() => onImported(result.template)}
        footer={
          <button className="primary" onClick={() => onImported(result.template)}>
            Open in designer
          </button>
        }
      >
        <div className="notice ok">
          Created “{result.template.name}” with {result.template.elements.length} elements and{' '}
          {result.template.variables.length} variables.
        </div>
        {result.warnings.map((w) => (
          <div key={w} className="notice warn small">
            {w}
          </div>
        ))}
      </Modal>
    );

  return (
    <Modal
      title="Import label"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || (mode === 'file' ? !file : !zpl.trim())} onClick={run}>
            <Icon name="upload" /> Import
          </button>
        </>
      }
    >
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        <button className={mode === 'file' ? 'on' : ''} onClick={() => setMode('file')}>
          From file
        </button>
        <button className={mode === 'paste' ? 'on' : ''} onClick={() => setMode('paste')}>
          Paste ZPL
        </button>
      </div>
      {mode === 'file' ? (
        <Field label="ZebraDesigner output (.prn), ZPL (.zpl/.txt) or template export (.json)">
          <input
            type="file"
            accept=".prn,.zpl,.txt,.json,.nlbl,.lbl"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      ) : (
        <>
          <Field label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="ZPL">
            <textarea rows={10} value={zpl} onChange={(e) => setZpl(e.target.value)} placeholder="^XA ... ^XZ" />
          </Field>
        </>
      )}
      <Field label="Printer resolution the file was made for">
        <select value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
          {DPIS.map((d) => (
            <option key={d} value={d}>
              {d} dpi ({dpmm(d)} dots/mm)
            </option>
          ))}
        </select>
      </Field>
      <div className="notice small">
        <strong>From ZebraDesigner:</strong> open the label, choose <em>File › Print</em>, tick <em>Print to file</em>{' '}
        and save the <code>.prn</code>. In ZebraDesigner for Developers use{' '}
        <em>File › Export › Export to printer template</em> to keep variable prompts – they become template variables
        here. Native <code>.nlbl</code>/<code>.lbl</code> files are proprietary and encrypted, so they must be exported
        first.
      </div>
      {err && <div className="notice err">{err}</div>}
    </Modal>
  );
}
