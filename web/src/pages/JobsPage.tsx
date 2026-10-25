import { useEffect, useState } from 'react';
import { api, subscribe, type JobSummary } from '../api.ts';
import { Icon, Modal, useToast } from '../ui.tsx';
import { usePublish, type DocBridge } from '../shell/commands.ts';

export function JobsPage({ active, bridge }: { active: boolean; bridge: { current: DocBridge | null } }) {
  const toast = useToast();
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [filter, setFilter] = useState('');
  const [zpl, setZpl] = useState<{ title: string; zpl: string } | null>(null);
  const load = () =>
    api
      .jobs(`?limit=300${filter ? `&status=${filter}` : ''}`)
      .then(setJobs)
      .catch((e) => toast(e.message, 'err'));
  useEffect(() => {
    if (active) load();
  }, [active, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () =>
      subscribe({
        job: (j) =>
          setJobs((list) => {
            const i = list.findIndex((x) => x.id === j.id);
            if (i < 0) return [j, ...list];
            const copy = [...list];
            copy[i] = { ...copy[i], ...j };
            return copy;
          }),
      }),
    [],
  );

  usePublish(
    bridge,
    active,
    {
      commands: { 'printers.refresh': { run: load } },
      status: (
        <span>
          {jobs.filter((j) => j.status === 'queued' || j.status === 'printing').length} in queue ·{' '}
          {jobs.filter((j) => j.status === 'failed').length} failed (last {jobs.length})
        </span>
      ),
    },
    jobs.map((j) => j.status[0]).join(''),
  );

  const retry = async (id: string) => {
    try {
      await api.retryJob(id);
      toast('Job re-queued', 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const showZpl = async (j: JobSummary) => {
    const full = await api.job(j.id);
    setZpl({ title: `${full.templateName ?? 'Raw ZPL'} → ${full.printerName}`, zpl: full.zpl });
  };

  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <div className="page-head">
        <h1>Print Jobs</h1>
        <div className="grow" />
        <div className="seg">
          {['', 'queued', 'printing', 'done', 'failed'].map((s) => (
            <button key={s} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>
              {s || 'All'}
            </button>
          ))}
        </div>
        <button onClick={load}>
          <Icon name="refresh" /> Refresh
        </button>
      </div>
      <div className="card">
        {!jobs.length ? (
          <div className="empty">No jobs yet.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>When</th>
                <th>Status</th>
                <th>Template</th>
                <th>Printer</th>
                <th>Labels</th>
                <th>Routing</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>
                    {new Date(j.createdAt).toLocaleString()}
                    <div className="muted">{j.source}</div>
                  </td>
                  <td>
                    <span className={`dot ${j.status}`} /> {j.status}
                    {j.attempts > 1 && <span className="small muted"> ({j.attempts} tries)</span>}
                    {j.error && (
                      <div
                        className="small"
                        style={{ color: j.status === 'failed' ? 'var(--err)' : 'var(--warn)', maxWidth: 280 }}
                      >
                        {j.error}
                      </div>
                    )}
                  </td>
                  <td>{j.templateName ?? <span className="muted">raw ZPL</span>}</td>
                  <td>{j.printerName}</td>
                  <td>
                    {j.labels}
                    {j.copies > 1 ? ` × ${j.copies}` : ''}
                  </td>
                  <td className="small muted" style={{ maxWidth: 320 }}>
                    {j.routeReason}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="icon" title="View ZPL" onClick={() => showZpl(j)}>
                      <Icon name="code" />
                    </button>{' '}
                    {(j.status === 'failed' || j.status === 'done') && (
                      <button className="icon" title="Reprint" onClick={() => retry(j.id)}>
                        <Icon name="refresh" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {zpl && (
        <Modal
          title={zpl.title}
          wide
          onClose={() => setZpl(null)}
          footer={
            <>
              <button onClick={() => navigator.clipboard?.writeText(zpl.zpl)}>
                <Icon name="copy" /> Copy
              </button>
              <button onClick={() => setZpl(null)}>Close</button>
            </>
          }
        >
          <pre style={{ maxHeight: '60vh', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{zpl.zpl}</pre>
        </Modal>
      )}
    </div>
  );
}
