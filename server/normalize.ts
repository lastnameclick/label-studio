// Input sanitising for templates and printers coming from the UI or REST API.
import { DPIS, type Dpi, type Printer, type Template, type TransportConfig } from '../shared/types.ts';
import { newId, nowIso } from './db.ts';

export class BadRequest extends Error {
  status = 400;
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const numv = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
const asDpi = (v: unknown): Dpi => {
  const n = numv(v, 203);
  if (!DPIS.includes(n as Dpi)) throw new BadRequest(`dpi must be one of ${DPIS.join(', ')}`);
  return n as Dpi;
};
const arr = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => str(x).trim()).filter(Boolean)
    : typeof v === 'string'
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

export function normalizeTemplate(input: Record<string, unknown>, existing?: Template): Template {
  const name = str(input.name ?? existing?.name).trim();
  if (!name) throw new BadRequest('Template name is required');
  const widthMm = numv(input.widthMm ?? existing?.widthMm, 50.8);
  const heightMm = numv(input.heightMm ?? existing?.heightMm, 25.4);
  if (widthMm <= 0 || widthMm > 240 || heightMm <= 0 || heightMm > 2000)
    throw new BadRequest('Label size out of range');
  const dpi = asDpi(input.dpi ?? existing?.dpi);
  const elements = (input.elements ?? existing?.elements ?? []) as Template['elements'];
  if (!Array.isArray(elements)) throw new BadRequest('elements must be an array');
  for (const el of elements) {
    if (!el || typeof el !== 'object' || !('type' in el)) throw new BadRequest('Invalid element');
    if (!el.id) el.id = newId();
  }
  const variables = (input.variables ?? existing?.variables ?? []) as Template['variables'];
  if (!Array.isArray(variables)) throw new BadRequest('variables must be an array');
  for (const v of variables) {
    if (!/^[A-Za-z_][\w.-]*$/.test(v.name ?? ''))
      throw new BadRequest(`Invalid variable name "${v.name}" (letters, digits, _ . -)`);
    v.type ??= 'text';
    v.defaultValue = str(v.defaultValue);
    v.required = !!v.required;
  }
  const color = input.mediaColor !== undefined ? input.mediaColor : existing?.mediaColor;
  const now = nowIso();
  return {
    id: existing?.id ?? newId(),
    name,
    description: str(input.description ?? existing?.description),
    widthMm,
    heightMm,
    dpi,
    mediaColor: color ? str(color).trim().toLowerCase() : null,
    routeTags: arr(input.routeTags ?? existing?.routeTags),
    variables,
    elements,
    settings: (input.settings ?? existing?.settings ?? {}) as Template['settings'],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

function normalizeTransport(t: unknown): TransportConfig {
  const o = (t ?? {}) as Record<string, unknown>;
  switch (o.type) {
    case 'tcp': {
      const host = str(o.host).trim();
      if (!host) throw new BadRequest('TCP transport needs a host');
      return { type: 'tcp', host, port: numv(o.port, 9100) };
    }
    case 'cups': {
      const queue = str(o.queue).trim();
      if (!/^[\w.@-]+$/.test(queue)) throw new BadRequest('Invalid CUPS queue name');
      return { type: 'cups', queue };
    }
    case 'device': {
      const path = str(o.path).trim();
      if (!path.startsWith('/dev/') || path.includes('..')) throw new BadRequest('Device path must be under /dev/');
      return { type: 'device', path };
    }
    case 'file': {
      // Confined to <DATA_DIR>/spool/<subfolder> so the API can't write arbitrary paths.
      const sub =
        str(o.dir)
          .trim()
          .replace(/^.*spool\/?/, '') || 'default';
      if (!/^[\w-]{1,64}$/.test(sub))
        throw new BadRequest('File transport folder may only contain letters, digits, _ and -');
      return { type: 'file', dir: sub };
    }
  }
  throw new BadRequest('transport.type must be tcp, cups, device or file');
}

export function normalizePrinter(input: Record<string, unknown>, existing?: Printer): Printer {
  const name = str(input.name ?? existing?.name).trim();
  if (!name) throw new BadRequest('Printer name is required');
  const m = (input.media ?? existing?.media ?? {}) as Record<string, unknown>;
  const now = nowIso();
  const model = str(input.model ?? existing?.model)
    .trim()
    .slice(0, 80);
  return {
    id: existing?.id ?? newId(),
    name,
    model,
    dpi: asDpi(input.dpi ?? existing?.dpi),
    transport: normalizeTransport(input.transport ?? existing?.transport),
    media: {
      widthMm: numv(m.widthMm, 50.8),
      heightMm: numv(m.heightMm, 25.4),
      color: str(m.color, 'white').trim().toLowerCase() || 'white',
      tracking: (['gap', 'continuous', 'mark'].includes(str(m.tracking))
        ? m.tracking
        : 'gap') as Printer['media']['tracking'],
      thermal: m.thermal === 'transfer' ? 'transfer' : 'direct',
    },
    tags: arr(input.tags ?? existing?.tags),
    priority: numv(input.priority ?? existing?.priority, 0),
    enabled: input.enabled !== undefined ? !!input.enabled : (existing?.enabled ?? true),
    offsetX: numv(input.offsetX ?? existing?.offsetX, 0),
    offsetY: numv(input.offsetY ?? existing?.offsetY, 0),
    sendMediaSettings:
      input.sendMediaSettings !== undefined ? !!input.sendMediaSettings : (existing?.sendMediaSettings ?? false),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}
