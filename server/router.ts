// Automatic printer selection by media size, media colour, tags and health.
import type { Printer, PrinterStatus, RouteRequest, Template } from '../shared/types.ts';
import { printers } from './db.ts';

export const DEFAULT_COLOR = (process.env.DEFAULT_MEDIA_COLOR || 'white').toLowerCase();
export const SIZE_TOLERANCE_MM = Number(process.env.SIZE_TOLERANCE_MM || 1.5);

/** Latest known status per printer (populated by the status poller and by send failures). */
export const statusCache = new Map<string, PrinterStatus>();
const lastUsed = new Map<string, number>();
const queueDepth = new Map<string, number>();

export const markUsed = (id: string) => lastUsed.set(id, Date.now());
export const setQueueDepth = (id: string, n: number) => queueDepth.set(id, n);

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

export interface Candidate {
  printer: Printer;
  match: boolean;
  reasons: string[]; // why it did NOT match
}

export function effectiveRequest(
  t: Template | null,
  req: RouteRequest = {},
): Required<Omit<RouteRequest, 'printerId'>> & { printerId?: string } {
  return {
    printerId: req.printerId,
    widthMm: req.widthMm ?? t?.widthMm ?? 0,
    heightMm: req.heightMm ?? t?.heightMm ?? 0,
    color: req.color !== undefined ? req.color : (t?.mediaColor ?? null),
    tags: req.tags ?? t?.routeTags ?? [],
    dpi: req.dpi ?? 0,
  };
}

export function evaluate(p: Printer, r: ReturnType<typeof effectiveRequest>): Candidate {
  const reasons: string[] = [];
  if (!p.enabled) reasons.push('disabled');
  if (r.widthMm && Math.abs(p.media.widthMm - r.widthMm) > SIZE_TOLERANCE_MM)
    reasons.push(`width ${p.media.widthMm}mm ≠ ${r.widthMm.toFixed(1)}mm`);
  if (r.heightMm && p.media.tracking !== 'continuous' && Math.abs(p.media.heightMm - r.heightMm) > SIZE_TOLERANCE_MM)
    reasons.push(`height ${p.media.heightMm}mm ≠ ${r.heightMm.toFixed(1)}mm`);
  if (r.color && norm(p.media.color) !== norm(r.color)) reasons.push(`colour ${p.media.color} ≠ ${r.color}`);
  const missing = r.tags.filter((tag) => !p.tags.map(norm).includes(norm(tag)));
  if (missing.length) reasons.push(`missing tags: ${missing.join(', ')}`);
  if (r.dpi && p.dpi !== r.dpi) reasons.push(`dpi ${p.dpi} ≠ ${r.dpi}`);
  const st = statusCache.get(p.id);
  if (st && (st.health === 'offline' || st.health === 'error'))
    reasons.push(`${st.health}: ${st.message ?? ''}`.trim());
  return { printer: p, match: reasons.length === 0, reasons };
}

export interface RouteResult {
  printer: Printer | null;
  reason: string;
  candidates: Candidate[];
}

/**
 * Pick a printer. Explicit printerId wins (only enabled check). Otherwise all enabled printers whose loaded media
 * matches the size (+/- tolerance), colour and tags are candidates; choose highest priority, then shortest queue,
 * then least recently used (round-robin across identical printers).
 */
export function route(t: Template | null, req: RouteRequest = {}, exclude: string[] = []): RouteResult {
  const r = effectiveRequest(t, req);
  const all = printers.list();
  if (r.printerId) {
    const p = all.find((x) => x.id === r.printerId || norm(x.name) === norm(r.printerId));
    if (!p) return { printer: null, reason: `Printer "${r.printerId}" not found`, candidates: [] };
    if (!p.enabled) return { printer: null, reason: `Printer "${p.name}" is disabled`, candidates: [] };
    return { printer: p, reason: `explicitly requested "${p.name}"`, candidates: [] };
  }
  const candidates = all.map((p) => evaluate(p, r));
  const ok = candidates.filter((c) => c.match && !exclude.includes(c.printer.id)).map((c) => c.printer);
  if (!ok.length) {
    const want = `${r.widthMm.toFixed(1)}×${r.heightMm.toFixed(1)}mm${r.color ? `, ${r.color}` : ''}${r.tags.length ? `, tags [${r.tags.join(', ')}]` : ''}`;
    return { printer: null, reason: `No available printer has matching media (${want})`, candidates };
  }
  // Without a colour requirement, keep jobs on plain (white) stock so coloured rolls stay reserved for templates
  // that ask for them; coloured printers are only a fallback.
  const plain = (p: Printer) => (r.color || norm(p.media.color) === DEFAULT_COLOR ? 0 : 1);
  ok.sort(
    (a, b) =>
      plain(a) - plain(b) ||
      b.priority - a.priority ||
      (queueDepth.get(a.id) ?? 0) - (queueDepth.get(b.id) ?? 0) ||
      (lastUsed.get(a.id) ?? 0) - (lastUsed.get(b.id) ?? 0),
  );
  const p = ok[0];
  return {
    printer: p,
    reason: `auto-routed to "${p.name}" (${p.media.widthMm}×${p.media.heightMm}mm ${p.media.color}; ${ok.length} match${ok.length > 1 ? 'es' : ''})`,
    candidates,
  };
}
