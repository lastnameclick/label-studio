// Print queue: one serial lane per printer, persistent jobs, automatic failover to another matching printer.
import { EventEmitter } from 'node:events';
import type { PrintJob, Printer, RouteRequest, Template } from '../shared/types.ts';
import { compileBatch } from '../shared/zpl.ts';
import { jobs, newId, nowIso, printers, templates } from './db.ts';
import { markUsed, route, setQueueDepth, statusCache } from './router.ts';
import { send } from './transports.ts';

export const events = new EventEmitter();
const lanes = new Map<string, Promise<void>>();
const depth = new Map<string, number>();
const MAX_ATTEMPTS = Number(process.env.MAX_PRINT_ATTEMPTS || 3);

export class RoutingError extends Error {
  constructor(
    message: string,
    public candidates: unknown[] = [],
  ) {
    super(message);
  }
}

function update(job: PrintJob, patch: Partial<PrintJob>): PrintJob {
  Object.assign(job, patch, { updatedAt: nowIso() });
  jobs.save(job);
  events.emit('job', job);
  return job;
}

const templateOf = (job: PrintJob): Template | null =>
  job.templateId ? templates.get(job.templateId) : (job.templateSnapshot ?? null);

function compileFor(job: PrintJob, t: Template | null, p: Printer): string {
  if (!job.records || !t) return job.zpl; // raw job: send as-is
  return compileBatch(t, job.records, { printer: p, copies: job.copies });
}

function enqueue(job: PrintJob, p: Printer) {
  depth.set(p.id, (depth.get(p.id) ?? 0) + 1);
  setQueueDepth(p.id, depth.get(p.id)!);
  const prev = lanes.get(p.id) ?? Promise.resolve();
  const next = prev
    .then(() => run(job.id, p.id))
    .catch(() => undefined)
    .finally(() => {
      depth.set(p.id, Math.max(0, (depth.get(p.id) ?? 1) - 1));
      setQueueDepth(p.id, depth.get(p.id)!);
    });
  lanes.set(p.id, next);
}

async function run(jobId: string, printerId: string) {
  const job = jobs.get(jobId);
  const p = printers.get(printerId);
  if (!job || job.status === 'done' || job.status === 'failed') return;
  if (!p) return fail(job, 'Printer was deleted');
  update(job, { status: 'printing', attempts: job.attempts + 1 });
  try {
    await send(p.transport, job.zpl, job.id);
    markUsed(p.id);
    update(job, { status: 'done', error: null });
  } catch (e) {
    const msg = (e as Error).message;
    statusCache.set(p.id, { printerId: p.id, health: 'offline', checkedAt: nowIso(), message: msg });
    events.emit('status', statusCache.get(p.id));
    const tried = [...new Set([...job.tried, p.id])];
    if (!job.pinned && job.attempts < MAX_ATTEMPTS) {
      const t = templateOf(job);
      const r = route(t, job.route, tried);
      if (r.printer) {
        update(job, {
          status: 'queued',
          tried,
          printerId: r.printer.id,
          printerName: r.printer.name,
          zpl: compileFor(job, t, r.printer),
          error: `${p.name}: ${msg} - failed over`,
          routeReason: r.reason,
        });
        enqueue(job, r.printer);
        return;
      }
    }
    fail(job, `${p.name}: ${msg}`);
  }
}

function fail(job: PrintJob, error: string) {
  update(job, { status: 'failed', error });
}

export interface SubmitInput {
  template: Template | null;
  records: Record<string, string>[] | null; // null -> raw
  rawZpl?: string;
  copies: number;
  route: RouteRequest;
  source: 'ui' | 'api';
  /** Template was supplied in the request and is not stored in the library. */
  inline?: boolean;
}

export function submit(input: SubmitInput): PrintJob {
  const r = route(input.template, input.route);
  if (!r.printer)
    throw new RoutingError(
      r.reason,
      r.candidates.map((c) => ({ printer: c.printer.name, id: c.printer.id, reasons: c.reasons })),
    );
  const p = r.printer;
  const now = nowIso();
  const job: PrintJob = {
    id: newId(),
    templateId: input.inline ? null : (input.template?.id ?? null),
    templateName: input.template ? `${input.template.name}${input.inline ? ' (unsaved)' : ''}` : null,
    templateSnapshot: input.inline ? input.template : null,
    printerId: p.id,
    printerName: p.name,
    status: 'queued',
    error: null,
    labels: input.records?.length ?? (input.rawZpl?.match(/\^XA/gi)?.length || 1),
    copies: input.copies,
    source: input.source,
    routeReason: r.reason,
    pinned: !!input.route.printerId,
    attempts: 0,
    tried: [],
    records: input.records,
    route: input.route,
    zpl: input.rawZpl ?? '',
    createdAt: now,
    updatedAt: now,
  };
  job.zpl = compileFor(job, input.template, p);
  jobs.save(job);
  events.emit('job', job);
  enqueue(job, p);
  return job;
}

export function retry(id: string): PrintJob {
  const job = jobs.get(id);
  if (!job) throw new Error('Job not found');
  const t = templateOf(job);
  const r = route(t, job.route);
  if (!r.printer) throw new RoutingError(r.reason);
  update(job, {
    status: 'queued',
    attempts: 0,
    tried: [],
    error: null,
    printerId: r.printer.id,
    printerName: r.printer.name,
    routeReason: r.reason,
    zpl: compileFor(job, t, r.printer),
  });
  enqueue(job, r.printer);
  return job;
}

/** Resume jobs that were queued when the server stopped. */
export function resumePending() {
  for (const job of jobs.pending()) {
    const p = job.printerId ? printers.get(job.printerId) : null;
    if (p) {
      update(job, { status: 'queued' });
      enqueue(job, p);
    } else fail(job, 'Printer no longer exists');
  }
}
