import { useEffect, useState } from 'react';
import { api, type TemplateSummary } from '../api.ts';

export function ApiPage() {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [auth, setAuth] = useState(false);
  useEffect(() => {
    api
      .templates()
      .then(setTemplates)
      .catch(() => {});
    api
      .health()
      .then((h) => setAuth(h.auth))
      .catch(() => {});
  }, []);
  const base = window.location.origin.replace(':5173', ':8080');
  const H = auth ? ` \\\n  -H "Authorization: Bearer $LABEL_TOKEN"` : '';
  const ex = templates[0];
  const exVars = ex
    ? Object.fromEntries(ex.variables.map((v) => [v.name, v.defaultValue || 'value']))
    : { sku: 'ABC-123' };
  const block = (title: string, desc: string, code: string) => (
    <div className="card card-body stack" style={{ marginBottom: 14 }}>
      <h2>{title}</h2>
      <div className="muted small">{desc}</div>
      <pre>{code}</pre>
    </div>
  );
  return (
    <div className="page">
      <div className="page-head">
        <h1>REST API</h1>
      </div>
      <p className="muted">
        All endpoints are JSON under <code>{base}/api</code>.
        {auth
          ? ' This server requires a token: send Authorization: Bearer <API_TOKEN> (or X-API-Key).'
          : ' No API token is configured. Set API_TOKEN on the server to require one.'}{' '}
        Templates may be referenced by id or by name.
      </p>
      {block(
        'Print a template',
        'Routes automatically to a printer whose loaded stock matches the template size and colour. Returns 202 with the job, or 409 with the reasons when no printer matches.',
        `curl -X POST ${base}/api/print${H} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ template: ex?.name ?? 'Shipping label', variables: exVars, copies: 1 })}'`,
      )}
      {block(
        'Batch print',
        'One label per record. Values are validated against the template variables. Optional: "printer" (id or name) to pin, "color" / "tags" to override routing.',
        `curl -X POST ${base}/api/print${H} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ template: ex?.name ?? 'Shipping label', records: [exVars, exVars], color: ex?.mediaColor ?? 'yellow' })}'`,
      )}
      {block(
        'Render ZPL without printing',
        'POST /api/templates/:id/render with the same body, or GET with var.<name> query parameters. Add printer=<id> to compile for that printer’s DPI and offsets.',
        `curl "${base}/api/templates/${encodeURIComponent(ex?.name ?? 'Shipping label')}/zpl?${Object.keys(exVars)
          .map((k) => `var.${k}=...`)
          .join('&')}"${auth ? ' \\\n  -H "Authorization: Bearer $LABEL_TOKEN"' : ''}`,
      )}
      {block(
        'Send raw ZPL',
        'Passthrough for existing ZPL. Route by printer or by media size/colour.',
        `curl -X POST "${base}/api/print/raw?widthMm=50.8&heightMm=25.4&color=white"${H} \\\n  -H "Content-Type: text/plain" \\\n  --data-binary @label.zpl`,
      )}
      {block(
        'Where would it print?',
        'Dry-run the router and see why each printer was or was not chosen.',
        `curl -X POST ${base}/api/route${H} -H "Content-Type: application/json" -d '{"template":"${ex?.name ?? 'Shipping label'}"}'`,
      )}
      <div className="card card-body stack">
        <h2>Endpoint reference</h2>
        <table className="tbl small">
          <tbody>
            {[
              ['GET', '/api/templates', 'List templates (?full=1 includes elements)'],
              ['GET/PUT/DELETE', '/api/templates/:id', 'Read, replace, delete'],
              ['POST', '/api/templates', 'Create template (JSON)'],
              ['POST', '/api/templates/:id/print', 'Print – {variables | records, copies, printer?, color?, tags?}'],
              ['POST', '/api/templates/:id/render', 'Compile to ZPL text'],
              ['POST', '/api/print', 'Print – {template: id | name | template object, …} (same options)'],
              ['POST', '/api/render', 'Compile any template (id, name or inline object) to ZPL'],
              ['POST', '/api/print/raw', 'Raw ZPL – JSON {zpl, printer | widthMm/heightMm/color} or text/plain'],
              ['POST', '/api/route', 'Routing dry-run'],
              ['GET', '/api/jobs', 'Job history (?status=, ?printer=, ?limit=)'],
              ['GET', '/api/jobs/:id', 'Job incl. ZPL'],
              ['POST', '/api/jobs/:id/retry', 'Re-route and reprint'],
              ['GET/POST', '/api/printers', 'List / add printers'],
              ['PUT/DELETE', '/api/printers/:id', 'Update / remove'],
              ['POST', '/api/printers/:id/status', 'Check status now (~HS over TCP, lpstat for CUPS)'],
              ['POST', '/api/printers/:id/test', 'Print a test label'],
              [
                'POST',
                '/api/printers/:id/command',
                '{command: calibrate | feed | print-config | pause | resume | cancel-all | reset-alerts}',
              ],
              ['POST', '/api/printers/detect', '{host, port} – identify a network printer via SGD'],
              ['GET', '/api/discover', 'CUPS queues + USB printers on the host'],
              ['POST', '/api/import', 'multipart file (.prn/.zpl/.json) → template'],
              ['POST', '/api/import/zpl', '{zpl, name, dpi} → template'],
              ['GET', '/api/events', 'Server-sent events: job + printer status updates'],
            ].map(([m, p, d]) => (
              <tr key={m + p}>
                <td className="mono">{m}</td>
                <td className="mono">{p}</td>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {templates.length > 0 && (
        <div className="card card-body stack" style={{ marginTop: 14 }}>
          <h2>Your templates</h2>
          <table className="tbl small">
            <thead>
              <tr>
                <th>Name</th>
                <th>Id</th>
                <th>Variables</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td className="mono">{t.id}</td>
                  <td className="mono">{t.variables.map((v) => v.name + (v.required ? '*' : '')).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
