import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { timingSafeEqual } from 'node:crypto';
import type { PrintJob, RouteRequest, Template } from '../shared/types.ts';
import { compileBatch } from '../shared/zpl.ts';
import { resolveValues } from '../shared/vars.ts';
import { nearestDpi } from '../shared/catalog.ts';
import { jobs, printers, templates, newId } from './db.ts';
import { BadRequest, normalizePrinter, normalizeTemplate } from './normalize.ts';
import { checkStatus, createCupsQueue, detectTcp, discover, send } from './transports.ts';
import { route, statusCache, SIZE_TOLERANCE_MM } from './router.ts';
import { events, retry, resumePending, RoutingError, submit } from './queue.ts';
import { importFile, importZpl } from './import/zplImport.ts';
import { mountUi } from './static.ts';

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const API_TOKEN = process.env.API_TOKEN || '';
const MAX_RECORDS = Number(process.env.MAX_RECORDS || 5000);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));
app.use(express.text({ type: ['text/plain', 'application/zpl', 'text/zpl'], limit: '25mb' }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// auth
function tokenOk(given: string) {
  const a = Buffer.from(given),
    b = Buffer.from(API_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
app.use('/api', (req, res, next) => {
  if (!API_TOKEN || req.path === '/health') return next();
  const h = req.get('authorization') ?? '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : (req.get('x-api-key') ?? (req.query.token as string) ?? '');
  if (given && tokenOk(given)) return next();
  res.status(401).json({ error: 'Unauthorized - send Authorization: Bearer <API_TOKEN>' });
});

const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) => {
  try {
    const r = fn(req, res);
    if (r instanceof Promise) r.catch(next);
  } catch (e) {
    next(e);
  }
};

const mustTemplate = (idOrName: string): Template => {
  const t = templates.get(idOrName);
  if (!t) throw Object.assign(new Error(`Template "${idOrName}" not found`), { status: 404 });
  return t;
};

/** Accept {variables:{...}} | {records:[{...},...]} | {data:[...]} and validate against the template. */
function recordsFrom(t: Template, body: Record<string, unknown>): Record<string, string>[] {
  const raw = (body.records ?? body.data ?? (body.variables ? [body.variables] : [{}])) as Record<string, unknown>[];
  if (!Array.isArray(raw) || !raw.length) throw new BadRequest('records must be a non-empty array');
  if (raw.length > MAX_RECORDS) throw new BadRequest(`Too many records (max ${MAX_RECORDS})`);
  const errors: string[] = [];
  const out = raw.map((r, i) => {
    const { values, errors: e } = resolveValues(t.variables, r ?? {});
    errors.push(...e.map((m) => (raw.length > 1 ? `record ${i + 1}: ${m}` : m)));
    return values;
  });
  if (errors.length) throw new BadRequest(errors.join('; '));
  return out;
}

function routeFrom(body: Record<string, unknown>): RouteRequest {
  const r: RouteRequest = {};
  const p = body.printer ?? body.printerId;
  if (p) r.printerId = String(p);
  if (body.color !== undefined) r.color = body.color === null || body.color === 'any' ? null : String(body.color);
  if (body.tags) r.tags = Array.isArray(body.tags) ? body.tags.map(String) : String(body.tags).split(',');
  if (body.widthMm) r.widthMm = Number(body.widthMm);
  if (body.heightMm) r.heightMm = Number(body.heightMm);
  return r;
}

/** Job without the bulky ZPL / record payloads, for lists and live events. */
function jobSummary({ zpl, records, templateSnapshot, ...job }: PrintJob) {
  return { ...job, inline: !!templateSnapshot, zplBytes: zpl.length, recordCount: records?.length ?? null };
}

const copiesFrom = (b: Record<string, unknown>) => Math.min(10000, Math.max(1, Math.floor(Number(b.copies ?? 1)) || 1));

// health / meta
app.get('/api/health', (_req, res) =>
  res.json({
    ok: true,
    version: process.env.APP_VERSION ?? 'dev',
    auth: !!API_TOKEN,
    sizeToleranceMm: SIZE_TOLERANCE_MM,
    labelary: process.env.ENABLE_LABELARY === '1',
  }),
);

// templates
app.get(
  '/api/templates',
  wrap((req, res) => {
    const list = templates.list();
    if (req.query.full) return res.json(list);
    res.json(list.map(({ elements, ...t }) => ({ ...t, elementCount: elements.length })));
  }),
);
app.get(
  '/api/templates/:id',
  wrap((req, res) => res.json(mustTemplate(String(req.params.id)))),
);
app.post(
  '/api/templates',
  wrap((req, res) => {
    const t = normalizeTemplate(req.body ?? {});
    if (templates.nameTaken(t.name)) throw new BadRequest(`A template named "${t.name}" already exists`);
    res.status(201).json(templates.save(t));
  }),
);
app.put(
  '/api/templates/:id',
  wrap((req, res) => {
    const existing = mustTemplate(String(req.params.id));
    const t = normalizeTemplate(req.body ?? {}, existing);
    if (templates.nameTaken(t.name, t.id)) throw new BadRequest(`A template named "${t.name}" already exists`);
    res.json(templates.save(t));
  }),
);
app.delete(
  '/api/templates/:id',
  wrap((req, res) => {
    const t = mustTemplate(String(req.params.id));
    templates.delete(t.id);
    res.status(204).end();
  }),
);
app.post(
  '/api/templates/:id/duplicate',
  wrap((req, res) => {
    const src = mustTemplate(String(req.params.id));
    let name = `${src.name} copy`;
    for (let i = 2; templates.nameTaken(name); i++) name = `${src.name} copy ${i}`;
    const t = normalizeTemplate({ ...structuredClone(src), name });
    t.id = newId();
    res.status(201).json(templates.save(t));
  }),
);

/** Render ZPL without printing. Optional printer -> compiled for that printer's DPI/offsets. */
const renderHandler = wrap((req, res) => {
  const t = mustTemplate(String(req.params.id));
  const body = { ...(req.query as Record<string, unknown>), ...(typeof req.body === 'object' ? req.body : {}) };
  if (req.method === 'GET') {
    const vars: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.query)) if (k.startsWith('var.')) vars[k.slice(4)] = v;
    body.variables = vars;
  }
  const records = recordsFrom(t, body);
  const p = body.printer ? printers.get(String(body.printer)) : null;
  if (body.printer && !p) throw Object.assign(new Error('Printer not found'), { status: 404 });
  res.type('text/plain').send(compileBatch(t, records, { printer: p, copies: copiesFrom(body) }));
});
app.get('/api/templates/:id/zpl', renderHandler);
/** Render any template (stored id/name or inline object) to ZPL without printing. */
app.post(
  '/api/render',
  wrap((req, res) => {
    const b = req.body ?? {};
    const { t } = templateFrom(b.template);
    const p = b.printer ? printers.get(String(b.printer)) : null;
    res.type('text/plain').send(compileBatch(t, recordsFrom(t, b), { printer: p, copies: copiesFrom(b) }));
  }),
);
app.post('/api/templates/:id/render', renderHandler);

// printing
/** A template reference: id/name of a stored template, or a full template object (printed without saving). */
function templateFrom(ref: unknown): { t: Template; inline: boolean } {
  if (ref && typeof ref === 'object') {
    const o = ref as Record<string, unknown>;
    return { t: normalizeTemplate({ ...o, name: String(o.name || 'Quick label') }), inline: true };
  }
  if (!ref) throw new BadRequest('"template" (id, name or template object) is required');
  return { t: mustTemplate(String(ref)), inline: false };
}

function printTemplate(ref: unknown, body: Record<string, unknown>, source: 'ui' | 'api') {
  const { t, inline } = templateFrom(ref);
  return submit({
    template: t,
    records: recordsFrom(t, body),
    copies: copiesFrom(body),
    route: routeFrom(body),
    source,
    inline,
  });
}
const sourceOf = (req: Request) => (req.get('x-client') === 'web-ui' ? 'ui' : 'api');

app.post(
  '/api/templates/:id/print',
  wrap((req, res) => {
    res.status(202).json(printTemplate(String(req.params.id), req.body ?? {}, sourceOf(req)));
  }),
);
app.post(
  '/api/print',
  wrap((req, res) => {
    const b = req.body ?? {};
    res.status(202).json(printTemplate(b.template, b, sourceOf(req)));
  }),
);
/** Raw ZPL passthrough - JSON {zpl, printer?|widthMm/heightMm/color/tags} or text/plain body with query params. */
app.post(
  '/api/print/raw',
  wrap((req, res) => {
    const isText = typeof req.body === 'string';
    const b: Record<string, unknown> = isText ? { ...req.query, zpl: req.body } : { ...req.query, ...(req.body ?? {}) };
    const zpl = String(b.zpl ?? '');
    if (!/\^XA/i.test(zpl)) throw new BadRequest('Body must contain ZPL (^XA … ^XZ)');
    const r = routeFrom(b);
    if (!r.printerId && !r.widthMm)
      throw new BadRequest('Raw jobs need "printer" or a media size (widthMm/heightMm) for routing');
    res
      .status(202)
      .json(submit({ template: null, records: null, rawZpl: zpl, copies: 1, route: r, source: sourceOf(req) }));
  }),
);
/** Dry-run routing: which printer would get this template? */
app.post(
  '/api/route',
  wrap((req, res) => {
    const b = req.body ?? {};
    const t = b.template ? templateFrom(b.template).t : null;
    const r = route(t, routeFrom(b));
    res.json({
      printer: r.printer ? { id: r.printer.id, name: r.printer.name } : null,
      reason: r.reason,
      candidates: r.candidates.map((c) => ({
        id: c.printer.id,
        name: c.printer.name,
        match: c.match,
        reasons: c.reasons,
      })),
    });
  }),
);

// jobs
app.get(
  '/api/jobs',
  wrap((req, res) => {
    const list = jobs.list({
      limit: Number(req.query.limit) || 100,
      status: req.query.status as string,
      printerId: req.query.printer as string,
    });
    res.json(req.query.zpl ? list : list.map(jobSummary));
  }),
);
app.get(
  '/api/jobs/:id',
  wrap((req, res) => {
    const j = jobs.get(String(req.params.id));
    if (!j) return res.status(404).json({ error: 'Job not found' });
    res.json(j);
  }),
);
app.post(
  '/api/jobs/:id/retry',
  wrap((req, res) => res.json(retry(String(req.params.id)))),
);

// printers
app.get(
  '/api/printers',
  wrap((_req, res) => res.json(printers.list().map((p) => ({ ...p, status: statusCache.get(p.id) ?? null })))),
);
app.get(
  '/api/printers/:id',
  wrap((req, res) => {
    const p = printers.get(String(req.params.id));
    if (!p) return res.status(404).json({ error: 'Printer not found' });
    res.json({ ...p, status: statusCache.get(p.id) ?? null });
  }),
);
app.post(
  '/api/printers',
  wrap((req, res) => {
    const p = printers.save(normalizePrinter(req.body ?? {}));
    pollOne(p.id);
    res.status(201).json(p);
  }),
);
app.put(
  '/api/printers/:id',
  wrap((req, res) => {
    const existing = printers.get(String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Printer not found' });
    const p = printers.save(normalizePrinter(req.body ?? {}, existing));
    pollOne(p.id);
    res.json(p);
  }),
);
app.delete(
  '/api/printers/:id',
  wrap((req, res) => {
    printers.delete(String(req.params.id));
    statusCache.delete(String(req.params.id));
    res.status(204).end();
  }),
);
app.post(
  '/api/printers/:id/status',
  wrap(async (req, res) => {
    const s = await pollOne(String(req.params.id));
    if (!s) return res.status(404).json({ error: 'Printer not found' });
    res.json(s);
  }),
);

const CONTROL_COMMANDS: Record<string, string> = {
  calibrate: '~JC',
  feed: '^XA^XZ',
  'print-config': '~WC',
  'cancel-all': '~JA',
  'reset-alerts': '~JR',
  pause: '~PP',
  resume: '~PS',
};
app.post(
  '/api/printers/:id/command',
  wrap(async (req, res) => {
    const p = printers.get(String(req.params.id));
    if (!p) return res.status(404).json({ error: 'Printer not found' });
    const name = String(req.body?.command ?? '');
    const zpl = CONTROL_COMMANDS[name];
    if (!zpl) throw new BadRequest(`Unknown command. Use one of: ${Object.keys(CONTROL_COMMANDS).join(', ')}`);
    await send(p.transport, zpl, `cmd-${name}`);
    res.json({ ok: true, sent: zpl });
  }),
);
app.post(
  '/api/printers/:id/test',
  wrap((req, res) => {
    const p = printers.get(String(req.params.id));
    if (!p) return res.status(404).json({ error: 'Printer not found' });
    const w = Math.round((p.media.widthMm / 25.4) * p.dpi);
    const h = Math.round((p.media.heightMm / 25.4) * p.dpi);
    const zpl = [
      '^XA^CI28',
      `^PW${w}^LL${h}^LH${p.offsetX},${p.offsetY}`,
      `^FO10,10^GB${w - 20},${h - 20},3^FS`,
      `^FO24,24^A0N,${Math.round(p.dpi / 7)}^FH^FD${p.name.replace(/[_^~]/g, '')}^FS`,
      `^FO24,${24 + Math.round(p.dpi / 6)}^A0N,${Math.round(p.dpi / 11)}^FD${p.media.widthMm}x${p.media.heightMm}mm ${p.media.color} / ${p.dpi}dpi^FS`,
      `^FO24,${24 + Math.round(p.dpi / 3.3)}^BY2^BCN,${Math.max(20, Math.round(h / 4))},N^FDTEST-${Date.now() % 100000}^FS`,
      '^XZ',
    ].join('\n');
    res.status(202).json(
      submit({
        template: null,
        records: null,
        rawZpl: zpl,
        copies: 1,
        route: { printerId: p.id },
        source: sourceOf(req),
      }),
    );
  }),
);
app.post(
  '/api/printers/detect',
  wrap(async (req, res) => {
    const host = String(req.body?.host ?? '').trim();
    if (!host) throw new BadRequest('host is required');
    res.json(await detectTcp(host, Number(req.body?.port) || 9100));
  }),
);
app.get(
  '/api/discover',
  wrap(async (_req, res) => res.json(await discover())),
);
app.post(
  '/api/discover/cups-queue',
  wrap(async (req, res) => {
    await createCupsQueue(String(req.body?.name ?? ''), String(req.body?.uri ?? ''));
    res.status(201).json({ ok: true, queue: req.body.name });
  }),
);

const importDpi = (v: unknown) => nearestDpi(Number(v) || 203);

// import
function saveImported(result: ReturnType<typeof importZpl>) {
  let name = result.template.name;
  for (let i = 2; templates.nameTaken(name); i++) name = `${result.template.name} (${i})`;
  const t = normalizeTemplate({ ...result.template, name } as unknown as Record<string, unknown>);
  templates.save(t);
  return { template: t, warnings: result.warnings };
}
app.post(
  '/api/import',
  upload.single('file'),
  wrap((req, res) => {
    if (!req.file) throw new BadRequest('Upload a file in the "file" field');
    const dpi = importDpi(req.body?.dpi);
    try {
      res
        .status(201)
        .json(
          saveImported(importFile(req.file.buffer, req.file.originalname, { dpi, name: req.body?.name || undefined })),
        );
    } catch (e) {
      throw new BadRequest((e as Error).message);
    }
  }),
);
app.post(
  '/api/import/zpl',
  wrap((req, res) => {
    const zpl = typeof req.body === 'string' ? req.body : String(req.body?.zpl ?? '');
    const dpi = importDpi(req.body?.dpi ?? req.query.dpi);
    try {
      res
        .status(201)
        .json(saveImported(importZpl(zpl, { dpi, name: String(req.body?.name ?? req.query.name ?? 'Imported ZPL') })));
    } catch (e) {
      throw new BadRequest((e as Error).message);
    }
  }),
);

// optional high-fidelity preview via Labelary (sends ZPL to api.labelary.com; off unless ENABLE_LABELARY=1)
app.post(
  '/api/preview/labelary',
  wrap(async (req, res) => {
    if (process.env.ENABLE_LABELARY !== '1')
      return res.status(403).json({ error: 'Labelary preview disabled (set ENABLE_LABELARY=1)' });
    const { zpl, dpmm = 8, widthIn = 2, heightIn = 1 } = req.body ?? {};
    const r = await fetch(
      `https://api.labelary.com/v1/printers/${Number(dpmm)}dpmm/labels/${Number(widthIn)}x${Number(heightIn)}/0/`,
      {
        method: 'POST',
        headers: { Accept: 'image/png', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: String(zpl),
      },
    );
    if (!r.ok) return res.status(502).json({ error: `Labelary: ${r.status} ${await r.text()}` });
    res.type('image/png').send(Buffer.from(await r.arrayBuffer()));
  }),
);

// live updates (SSE)
app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(': connected\n\n');
  const onJob = (j: PrintJob) => res.write(`event: job\ndata: ${JSON.stringify(jobSummary(j))}\n\n`);
  const onStatus = (s: unknown) => res.write(`event: status\ndata: ${JSON.stringify(s)}\n\n`);
  events.on('job', onJob);
  events.on('status', onStatus);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    events.off('job', onJob);
    events.off('status', onStatus);
  });
});

// errors
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(
  (err: Error & { status?: number; candidates?: unknown[] }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RoutingError) return res.status(409).json({ error: err.message, candidates: err.candidates });
    const status = err.status ?? (err instanceof SyntaxError ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message });
  },
);

// web UI
const uiSource = mountUi(app);

// status polling
async function pollOne(id: string) {
  const p = printers.get(id);
  if (!p) return null;
  const s = await checkStatus(p);
  statusCache.set(p.id, s);
  events.emit('status', s);
  return s;
}
const POLL_MS = Number(process.env.STATUS_POLL_MS || 30000);
async function pollAll() {
  await Promise.allSettled(
    printers
      .list()
      .filter((p) => p.enabled)
      .map((p) => pollOne(p.id)),
  );
}
setInterval(pollAll, POLL_MS).unref();

app.listen(PORT, HOST, () => {
  console.log(
    `zebra-label ${process.env.APP_VERSION ?? 'dev'} listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${API_TOKEN ? ' (API token required)' : ''}`,
  );
  console.log(
    `data: ${process.env.DATA_DIR || 'data'} · ui: ${uiSource ?? 'not found (run npm run build, or use the Vite dev server)'}`,
  );
  resumePending();
  pollAll();
  jobs.prune();
});
