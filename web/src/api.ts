import type { PrintJob, Printer, PrinterStatus, Template } from '@shared/types.ts';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown, raw = false): Promise<T> {
  const headers: Record<string, string> = { 'X-Client': 'web-ui' };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(url, { method, headers, body: payload });
  if (!r.ok) {
    let j: Record<string, unknown> = {};
    try {
      j = await r.json();
    } catch {
      /* non-json */
    }
    throw new ApiError(String(j.error ?? `${r.status} ${r.statusText}`), r.status, j);
  }
  if (r.status === 204) return undefined as T;
  if (raw) return (await r.text()) as T;
  return r.json();
}

export type PrinterWithStatus = Printer & { status: PrinterStatus | null };
export type TemplateSummary = Omit<Template, 'elements'> & { elementCount: number };
export type JobSummary = Omit<PrintJob, 'zpl' | 'records'> & { zplBytes: number; recordCount: number | null };
export interface RouteCandidate {
  id: string;
  name: string;
  match: boolean;
  reasons: string[];
}
export interface RouteResponse {
  printer: { id: string; name: string } | null;
  reason: string;
  candidates: RouteCandidate[];
}
export interface Discovered {
  kind: string;
  name: string;
  uri: string;
  zebra: boolean;
  serial?: string;
  transport: Printer['transport'] | null;
}

export const api = {
  health: () => req<{ ok: boolean; auth: boolean; sizeToleranceMm: number; labelary: boolean }>('GET', '/api/health'),
  templates: () => req<TemplateSummary[]>('GET', '/api/templates'),
  templatesFull: () => req<Template[]>('GET', '/api/templates?full=1'),
  template: (id: string) => req<Template>('GET', `/api/templates/${encodeURIComponent(id)}`),
  createTemplate: (t: Partial<Template>) => req<Template>('POST', '/api/templates', t),
  saveTemplate: (t: Template) => req<Template>('PUT', `/api/templates/${t.id}`, t),
  deleteTemplate: (id: string) => req<void>('DELETE', `/api/templates/${id}`),
  duplicateTemplate: (id: string) => req<Template>('POST', `/api/templates/${id}/duplicate`),
  render: (id: string, body: Record<string, unknown>) => req<string>('POST', `/api/templates/${id}/render`, body, true),
  print: (id: string, body: Record<string, unknown>) => req<PrintJob>('POST', `/api/templates/${id}/print`, body),
  /** Print/render an unsaved template by sending it inline. */
  printInline: (template: Template, body: Record<string, unknown>) =>
    req<PrintJob>('POST', '/api/print', { ...body, template }),
  renderInline: (template: Template, body: Record<string, unknown>) =>
    req<string>('POST', '/api/render', { ...body, template }, true),
  printRaw: (body: Record<string, unknown>) => req<PrintJob>('POST', '/api/print/raw', body),
  route: (body: Record<string, unknown>) => req<RouteResponse>('POST', '/api/route', body),
  printers: () => req<PrinterWithStatus[]>('GET', '/api/printers'),
  createPrinter: (p: Partial<Printer>) => req<Printer>('POST', '/api/printers', p),
  savePrinter: (p: Partial<Printer> & { id: string }) => req<Printer>('PUT', `/api/printers/${p.id}`, p),
  deletePrinter: (id: string) => req<void>('DELETE', `/api/printers/${id}`),
  checkPrinter: (id: string) => req<PrinterStatus>('POST', `/api/printers/${id}/status`),
  testPrinter: (id: string) => req<PrintJob>('POST', `/api/printers/${id}/test`),
  command: (id: string, command: string) => req<{ ok: boolean }>('POST', `/api/printers/${id}/command`, { command }),
  detect: (host: string, port: number) => req<Record<string, string>>('POST', '/api/printers/detect', { host, port }),
  discover: () => req<Discovered[]>('GET', '/api/discover'),
  createQueue: (name: string, uri: string) => req<{ ok: boolean }>('POST', '/api/discover/cups-queue', { name, uri }),
  jobs: (q = '') => req<JobSummary[]>('GET', `/api/jobs${q}`),
  job: (id: string) => req<PrintJob>('GET', `/api/jobs/${id}`),
  retryJob: (id: string) => req<PrintJob>('POST', `/api/jobs/${id}/retry`),
  importFile: (file: File, dpi: number) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('dpi', String(dpi));
    return req<{ template: Template; warnings: string[] }>('POST', '/api/import', fd);
  },
  importZpl: (zpl: string, name: string, dpi: number) =>
    req<{ template: Template; warnings: string[] }>('POST', '/api/import/zpl', { zpl, name, dpi }),
  labelary: async (zpl: string, dpmm: number, widthIn: number, heightIn: number) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const r = await fetch('/api/preview/labelary', {
      method: 'POST',
      headers,
      body: JSON.stringify({ zpl, dpmm, widthIn, heightIn }),
    });
    if (!r.ok) throw new ApiError((await r.json()).error, r.status);
    return URL.createObjectURL(await r.blob());
  },
};

export function subscribe(handlers: { job?: (j: JobSummary) => void; status?: (s: PrinterStatus) => void }) {
  const es = new EventSource('/api/events');
  if (handlers.job) es.addEventListener('job', (e) => handlers.job!(JSON.parse((e as MessageEvent).data)));
  if (handlers.status) es.addEventListener('status', (e) => handlers.status!(JSON.parse((e as MessageEvent).data)));
  return () => es.close();
}

export function download(name: string, content: string, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Minimal CSV parser (quotes, commas, newlines) -> records keyed by header row. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    q = false;
  const sep = text.split('\n')[0].includes('\t') ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
