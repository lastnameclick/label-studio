import { useEffect, useState } from 'react';
import { DPIS, type Dpi, type Printer } from '@shared/types.ts';
import { COMMON_SIZES, MEDIA_COLORS, dpmm, nearestDpi } from '@shared/catalog.ts';
import { api, type Discovered, type PrinterWithStatus } from '../api.ts';
import { ColorChip, Field, Icon, Length, Modal, Num, fmtSize, useToast } from '../ui.tsx';
import { usePublish, type DocBridge } from '../shell/commands.ts';
import { useApp } from '../shell/Shell.tsx';
import { RoutingTester } from '../dialogs/RoutingTester.tsx';

type Draft = Omit<Printer, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };

const blank = (): Draft => ({
  name: '',
  model: '',
  dpi: 203,
  transport: { type: 'cups', queue: '' },
  media: { widthMm: 50.8, heightMm: 25.4, color: 'white', tracking: 'gap', thermal: 'direct' },
  tags: [],
  priority: 0,
  enabled: true,
  offsetX: 0,
  offsetY: 0,
  sendMediaSettings: false,
});

export function PrintersPage({
  active,
  bridge,
  intent,
  nonce,
}: {
  active: boolean;
  bridge: { current: DocBridge | null };
  intent?: string;
  nonce?: number;
}) {
  const toast = useToast();
  const { printers, reloadPrinters, unit } = useApp();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [discover, setDiscover] = useState(false);
  const [routing, setRouting] = useState(false);

  useEffect(() => {
    if (intent === 'add') setEdit(blank());
    if (intent === 'discover') setDiscover(true);
    if (intent === 'routing') setRouting(true);
  }, [intent, nonce]);
  useEffect(() => {
    if (active) reloadPrinters();
  }, [active, reloadPrinters]);

  const refreshAll = async () => {
    await Promise.allSettled(printers.map((p) => api.checkPrinter(p.id)));
    reloadPrinters();
    toast('Status refreshed');
  };

  usePublish(
    bridge,
    active,
    {
      commands: {
        'printers.add': { run: () => setEdit(blank()) },
        'printers.discover': { run: () => setDiscover(true) },
        'printers.routing': { run: () => setRouting(true) },
        'printers.refresh': { run: refreshAll },
      },
      status: (
        <span>
          {printers.length} printer{printers.length === 1 ? '' : 's'} configured ·{' '}
          {printers.filter((p) => p.status?.health === 'online').length} online
        </span>
      ),
    },
    String(printers.length) + printers.map((p) => p.status?.health).join(),
  );

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'ok');
      reloadPrinters();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  // group printers by loaded stock to show the routing pools
  const pools = new Map<string, PrinterWithStatus[]>();
  for (const p of printers) {
    const k = `${fmtSize(p.media.widthMm, p.media.heightMm, unit)} · ${p.media.color}`;
    pools.set(k, [...(pools.get(k) ?? []), p]);
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Printers</h1>
        <div className="grow" />
        <button onClick={() => setRouting(true)}>
          <Icon name="route" /> Test routing
        </button>
        <button onClick={() => setDiscover(true)}>
          <Icon name="search" /> Discover
        </button>
        <button className="primary" onClick={() => setEdit(blank())}>
          <Icon name="plus" /> Add printer
        </button>
      </div>

      {printers.length === 0 && (
        <div className="empty card card-body">
          <h2 style={{ marginBottom: 8 }}>No printers yet</h2>
          <p>
            Any ZPL-compatible printer works. USB printers are reached through a raw CUPS queue on this host, networked
            ones over TCP port 9100.
          </p>
          <button className="primary" onClick={() => setDiscover(true)}>
            <Icon name="search" /> Discover printers
          </button>
        </div>
      )}

      {[...pools.entries()].map(([pool, list]) => (
        <div key={pool} className="card" style={{ marginBottom: 16 }}>
          <div className="card-body" style={{ paddingBottom: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
            <h3 style={{ flex: 1 }}>Stock: {pool}</h3>
            <span className="small muted">
              {list.length > 1 ? `${list.length} printers – jobs are load-balanced` : 'single printer'}
            </span>
          </div>
          <table className="tbl">
            <thead>
              <tr>
                <th>Printer</th>
                <th>Status</th>
                <th>Connection</th>
                <th>Media</th>
                <th>Routing</th>
                <th style={{ width: 1 }} />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} style={{ opacity: p.enabled ? 1 : 0.55 }}>
                  <td>
                    <strong>{p.name}</strong>
                    <div className="small muted">
                      {p.model ? `${p.model} · ` : ''}
                      {p.dpi} dpi
                    </div>
                  </td>
                  <td>
                    <span className={`dot ${p.status?.health ?? ''}`} />{' '}
                    {p.enabled ? (p.status?.health ?? 'unknown') : 'disabled'}
                    <div className="small muted" style={{ maxWidth: 220 }}>
                      {p.status?.message}
                    </div>
                  </td>
                  <td className="small mono">
                    {p.transport.type === 'tcp'
                      ? `tcp://${p.transport.host}:${p.transport.port}`
                      : p.transport.type === 'cups'
                        ? `cups:${p.transport.queue}`
                        : p.transport.type === 'device'
                          ? p.transport.path
                          : `spool/${p.transport.dir}`}
                  </td>
                  <td>
                    <span className="chip">{fmtSize(p.media.widthMm, p.media.heightMm, unit)}</span>{' '}
                    <ColorChip color={p.media.color} />
                    <div className="small muted">
                      {p.media.tracking} · {p.media.thermal} thermal
                    </div>
                  </td>
                  <td className="small">
                    priority {p.priority}
                    {p.tags.length ? (
                      <div>
                        {p.tags.map((t) => (
                          <span key={t} className="chip" style={{ marginRight: 3 }}>
                            #{t}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <div className="row" style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="shrink"
                        onClick={() => act(() => api.testPrinter(p.id), `Test label sent to ${p.name}`)}
                      >
                        <Icon name="play" /> Test
                      </button>
                      <select
                        className="shrink"
                        style={{ width: 120 }}
                        value=""
                        onChange={(e) =>
                          e.target.value && act(() => api.command(p.id, e.target.value), `${e.target.value} sent`)
                        }
                      >
                        <option value="">Commands…</option>
                        <option value="calibrate">Calibrate media (~JC)</option>
                        <option value="feed">Feed label</option>
                        <option value="print-config">Print config label (~WC)</option>
                        <option value="pause">Pause</option>
                        <option value="resume">Resume</option>
                        <option value="cancel-all">Cancel all (~JA)</option>
                        <option value="reset-alerts">Reset alerts</option>
                      </select>
                      <button
                        className="icon shrink"
                        title="Check status"
                        onClick={() => act(() => api.checkPrinter(p.id), 'Status updated')}
                      >
                        <Icon name="refresh" />
                      </button>
                      <button className="icon shrink" title="Edit" onClick={() => setEdit(p)}>
                        <Icon name="edit" />
                      </button>
                      <button
                        className="icon shrink danger"
                        title="Delete"
                        onClick={() =>
                          window.confirm(`Remove ${p.name}?`) && act(() => api.deletePrinter(p.id), 'Printer removed')
                        }
                      >
                        <Icon name="trash" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {edit && (
        <PrinterEditor
          draft={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            reloadPrinters();
          }}
        />
      )}
      {discover && (
        <DiscoverDialog
          onClose={() => setDiscover(false)}
          onPick={(d) => {
            setDiscover(false);
            setEdit(d);
          }}
        />
      )}
      {routing && <RoutingTester onClose={() => setRouting(false)} />}
    </div>
  );
}

function PrinterEditor({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { unit } = useApp();
  const [p, setP] = useState<Draft>(structuredClone(draft));
  const [detecting, setDetecting] = useState(false);
  const setMedia = (m: Partial<Draft['media']>) => setP({ ...p, media: { ...p.media, ...m } });
  const save = async () => {
    try {
      if (p.id) await api.savePrinter(p as Printer);
      else await api.createPrinter(p);
      toast('Printer saved', 'ok');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const detect = async () => {
    if (p.transport.type !== 'tcp') return;
    setDetecting(true);
    try {
      const d = await api.detect(p.transport.host, p.transport.port);
      const dpi = d.dpi ? nearestDpi(Number(d.dpi)) : p.dpi;
      const next: Draft = { ...p, dpi, model: d.model || p.model };
      if (d.printWidth) next.media = { ...next.media, widthMm: +((Number(d.printWidth) / dpi) * 25.4).toFixed(1) };
      if (d.labelLength) next.media = { ...next.media, heightMm: +((Number(d.labelLength) / dpi) * 25.4).toFixed(1) };
      if (!next.name) next.name = `${d.model ?? 'Printer'} ${d.serial ?? ''}`.trim();
      setP(next);
      toast(`Detected ${d.model ?? 'printer'} ${d.serial ?? ''}`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setDetecting(false);
    }
  };
  const tr = p.transport;
  return (
    <Modal
      title={p.id ? `Edit ${draft.name}` : 'Add printer'}
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="grid3">
        <Field label="Name">
          <input
            autoFocus
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
            placeholder="e.g. Pack station 1 – yellow"
          />
        </Field>
        <Field label="Model (optional)" hint="Filled in by Detect on network printers">
          <input
            value={p.model}
            onChange={(e) => setP({ ...p, model: e.target.value })}
            placeholder="any ZPL printer"
          />
        </Field>
        <Field label="Resolution">
          <select value={p.dpi} onChange={(e) => setP({ ...p, dpi: Number(e.target.value) as Dpi })}>
            {DPIS.map((d) => (
              <option key={d} value={d}>
                {d} dpi ({dpmm(d)} dots/mm)
              </option>
            ))}
          </select>
        </Field>
      </div>
      <h3>Connection</h3>
      <div className="grid3">
        <Field label="Type">
          <select
            value={tr.type}
            onChange={(e) => {
              const t = e.target.value;
              setP({
                ...p,
                transport:
                  t === 'tcp'
                    ? { type: 'tcp', host: '', port: 9100 }
                    : t === 'cups'
                      ? { type: 'cups', queue: '' }
                      : t === 'device'
                        ? { type: 'device', path: '/dev/usb/lp0' }
                        : { type: 'file', dir: 'default' },
              });
            }}
          >
            <option value="cups">USB via CUPS queue (raw)</option>
            <option value="tcp">Network (TCP 9100)</option>
            <option value="device">Device node (Linux /dev/usb/lp*)</option>
            <option value="file">File spool (testing)</option>
          </select>
        </Field>
        {tr.type === 'tcp' && (
          <>
            <Field label="Host / IP">
              <input value={tr.host} onChange={(e) => setP({ ...p, transport: { ...tr, host: e.target.value } })} />
            </Field>
            <Field label="Port">
              <div className="row">
                <Num
                  value={tr.port}
                  min={1}
                  max={65535}
                  onChange={(n) => setP({ ...p, transport: { ...tr, port: n } })}
                />
                <button className="shrink" disabled={!tr.host || detecting} onClick={detect}>
                  {detecting ? 'Detecting…' : 'Detect'}
                </button>
              </div>
            </Field>
          </>
        )}
        {tr.type === 'cups' && (
          <Field label="CUPS queue name" hint="See Discover, or `lpstat -v`">
            <input value={tr.queue} onChange={(e) => setP({ ...p, transport: { ...tr, queue: e.target.value } })} />
          </Field>
        )}
        {tr.type === 'device' && (
          <Field label="Device path">
            <input value={tr.path} onChange={(e) => setP({ ...p, transport: { ...tr, path: e.target.value } })} />
          </Field>
        )}
        {tr.type === 'file' && (
          <Field label="Spool sub-folder" hint="Written to data/spool/<folder>">
            <input value={tr.dir} onChange={(e) => setP({ ...p, transport: { ...tr, dir: e.target.value } })} />
          </Field>
        )}
      </div>
      <h3>Loaded media (used for routing)</h3>
      <div className="grid3">
        <Field label="Preset">
          <select
            value=""
            onChange={(e) => {
              const s = COMMON_SIZES.find((x) => x.label === e.target.value);
              if (s) setMedia({ widthMm: +(s.w * 25.4).toFixed(2), heightMm: +(s.h * 25.4).toFixed(2) });
            }}
          >
            <option value="">Common sizes…</option>
            {COMMON_SIZES.map((s) => (
              <option key={s.label}>{s.label}</option>
            ))}
          </select>
        </Field>
        <Field label={`Label width (${unit})`}>
          <Length mm={p.media.widthMm} unit={unit} onChange={(mm) => setMedia({ widthMm: +mm.toFixed(2) })} />
        </Field>
        <Field label={`Label height (${unit})`}>
          <Length mm={p.media.heightMm} unit={unit} onChange={(mm) => setMedia({ heightMm: +mm.toFixed(2) })} />
        </Field>
        <Field label="Label colour">
          <select
            value={MEDIA_COLORS.includes(p.media.color) ? p.media.color : '__custom'}
            onChange={(e) => setMedia({ color: e.target.value === '__custom' ? '' : e.target.value })}
          >
            {MEDIA_COLORS.map((c) => (
              <option key={c}>{c}</option>
            ))}
            <option value="__custom">custom…</option>
          </select>
        </Field>
        {!MEDIA_COLORS.includes(p.media.color) && (
          <Field label="Custom colour name">
            <input value={p.media.color} onChange={(e) => setMedia({ color: e.target.value })} />
          </Field>
        )}
        <Field label="Media type">
          <select
            value={p.media.tracking}
            onChange={(e) => setMedia({ tracking: e.target.value as Draft['media']['tracking'] })}
          >
            <option value="gap">Gap / notch (die-cut)</option>
            <option value="mark">Black mark</option>
            <option value="continuous">Continuous</option>
          </select>
        </Field>
        <Field label="Print method">
          <select value={p.media.thermal} onChange={(e) => setMedia({ thermal: e.target.value as 'direct' })}>
            <option value="direct">Direct thermal</option>
            <option value="transfer">Thermal transfer (ribbon)</option>
          </select>
        </Field>
      </div>
      <h3>Routing &amp; calibration</h3>
      <div className="grid3">
        <Field label="Tags" hint="Templates can require tags">
          <input
            value={p.tags.join(', ')}
            onChange={(e) =>
              setP({
                ...p,
                tags: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </Field>
        <Field label="Priority" hint="Higher wins among matches">
          <Num value={p.priority} onChange={(n) => setP({ ...p, priority: Math.round(n) })} />
        </Field>
        <Field label="Offset X / Y (dots, ^LH)">
          <div className="row">
            <Num value={p.offsetX} onChange={(n) => setP({ ...p, offsetX: Math.round(n) })} />
            <Num value={p.offsetY} onChange={(n) => setP({ ...p, offsetY: Math.round(n) })} />
          </div>
        </Field>
      </div>
      <div className="row" style={{ display: 'flex', gap: 16 }}>
        <label className="check">
          <input type="checkbox" checked={p.enabled} onChange={(e) => setP({ ...p, enabled: e.target.checked })} />{' '}
          Enabled for routing
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={p.sendMediaSettings}
            onChange={(e) => setP({ ...p, sendMediaSettings: e.target.checked })}
          />{' '}
          Send media type with each job (^MN/^MT)
        </label>
      </div>
    </Modal>
  );
}

function DiscoverDialog({ onClose, onPick }: { onClose: () => void; onPick: (d: Draft) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Discovered[] | null>(null);
  const [queueName, setQueueName] = useState<Record<string, string>>({});
  const load = () => {
    setItems(null);
    api
      .discover()
      .then(setItems)
      .catch((e) => {
        toast(e.message, 'err');
        setItems([]);
      });
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (d: Discovered) => {
    const dpiHint = d.uri.match(/(152|203|300|600)\s*dpi/i)?.[1];
    onPick({
      ...blank(),
      name: d.serial ? `${d.name} ${d.serial}` : d.name,
      model: '',
      dpi: dpiHint ? (Number(dpiHint) as Dpi) : 203,
      transport: d.transport!,
    });
  };
  const mkQueue = async (d: Discovered) => {
    const name = queueName[d.uri] || `label_${(d.serial ?? 'usb').replace(/\W/g, '')}`;
    try {
      await api.createQueue(name, d.uri);
      toast(`Created CUPS queue ${name}`, 'ok');
      load();
    } catch (e) {
      toast(`${(e as Error).message} – you may need to run: sudo lpadmin -p ${name} -E -v '${d.uri}' -m raw`, 'err');
    }
  };
  return (
    <Modal
      title="Discover printers on this host"
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={load}>
            <Icon name="refresh" /> Rescan
          </button>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <div className="small muted">
        Lists CUPS queues and USB-attached printers (via <code>lpinfo</code>). USB printers show their serial number, so
        identical models can be told apart. A USB printer needs a raw CUPS queue before it can receive ZPL, and must
        speak ZPL (natively or through emulation).
      </div>
      {!items ? (
        <div className="muted">Scanning…</div>
      ) : !items.length ? (
        <div className="notice">
          Nothing found. Is the printer powered on and connected by USB? On Linux also check <code>/dev/usb/lp*</code>.
        </div>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>Device</th>
              <th>URI</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((d) => (
              <tr key={d.uri + d.name}>
                <td>
                  <strong>{d.name}</strong>
                  {d.zebra && (
                    <span className="chip" style={{ marginLeft: 6 }}>
                      ZPL
                    </span>
                  )}
                  <div className="small muted">
                    {d.kind}
                    {d.serial ? ` · serial ${d.serial}` : ''}
                  </div>
                </td>
                <td className="small mono" style={{ wordBreak: 'break-all' }}>
                  {d.uri}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {d.transport ? (
                    <button onClick={() => pick(d)}>
                      <Icon name="plus" /> Add
                    </button>
                  ) : (
                    <div className="row" style={{ display: 'flex', gap: 4 }}>
                      <input
                        style={{ width: 150 }}
                        placeholder={`label_${(d.serial ?? 'usb').replace(/\W/g, '')}`}
                        value={queueName[d.uri] ?? ''}
                        onChange={(e) => setQueueName({ ...queueName, [d.uri]: e.target.value })}
                      />
                      <button className="shrink" onClick={() => mkQueue(d)}>
                        Create queue
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
