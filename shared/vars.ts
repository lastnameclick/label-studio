import type { LabelElement, Template, TemplateVariable } from './types.ts';

/**
 * Variable syntax:  {{name}}  {{name|upper}}  {{name|pad:6}}  {{name|default:N/A}}
 * Built-ins: {{$date}} {{$time}} {{$datetime}} {{$iso}} {{$index}} (1-based label number in a batch)
 *            {{$count}} (labels in batch) {{$date:YYYY/MM/DD}} custom format tokens YYYY YY MM DD HH mm ss
 */
const VAR_RE = /\{\{\s*([$\w.-]+)(?::([^|}]*))?((?:\|[^}]*)?)\s*\}\}/g;

export interface VarContext {
  index?: number;
  count?: number;
  now?: Date;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatDate(d: Date, fmt: string): string {
  return fmt.replace(/YYYY|YY|MM|DD|HH|mm|ss/g, (t) => {
    switch (t) {
      case 'YYYY':
        return String(d.getFullYear());
      case 'YY':
        return String(d.getFullYear()).slice(-2);
      case 'MM':
        return pad2(d.getMonth() + 1);
      case 'DD':
        return pad2(d.getDate());
      case 'HH':
        return pad2(d.getHours());
      case 'mm':
        return pad2(d.getMinutes());
      case 'ss':
        return pad2(d.getSeconds());
    }
    return t;
  });
}

function builtin(name: string, arg: string | undefined, ctx: VarContext): string | undefined {
  const now = ctx.now ?? new Date();
  switch (name) {
    case '$date':
      return formatDate(now, arg || 'YYYY-MM-DD');
    case '$time':
      return formatDate(now, arg || 'HH:mm');
    case '$datetime':
      return formatDate(now, arg || 'YYYY-MM-DD HH:mm');
    case '$iso':
      return now.toISOString();
    case '$index':
      return String(ctx.index ?? 1);
    case '$count':
      return String(ctx.count ?? 1);
  }
  return undefined;
}

function applyFilters(value: string, filters: string): string {
  if (!filters) return value;
  for (const raw of filters.split('|').slice(1)) {
    const [fname, ...rest] = raw.split(':');
    const arg = rest.join(':');
    switch (fname.trim()) {
      case 'upper':
        value = value.toUpperCase();
        break;
      case 'lower':
        value = value.toLowerCase();
        break;
      case 'trim':
        value = value.trim();
        break;
      case 'pad':
        value = value.padStart(Number(arg) || 0, '0');
        break;
      case 'padr':
        value = value.padEnd(Number(arg) || 0, ' ');
        break;
      case 'truncate':
        value = value.slice(0, Number(arg) || value.length);
        break;
      case 'default':
        if (!value) value = arg;
        break;
      case 'prefix':
        if (value) value = arg + value;
        break;
      case 'suffix':
        if (value) value = value + arg;
        break;
    }
  }
  return value;
}

export function substitute(text: string, values: Record<string, unknown>, ctx: VarContext = {}): string {
  return text.replace(VAR_RE, (_m, name: string, arg: string | undefined, filters: string) => {
    let v: string | undefined;
    if (name.startsWith('$')) v = builtin(name, arg, ctx);
    else if (values[name] !== undefined && values[name] !== null) v = String(values[name]);
    return applyFilters(v ?? '', filters);
  });
}

export function referencedVariables(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(VAR_RE)) if (!m[1].startsWith('$')) out.push(m[1]);
  return out;
}

export function elementText(el: LabelElement): string | null {
  if (el.type === 'text') return el.text;
  if (el.type === 'barcode') return el.data;
  if (el.type === 'raw') return el.zpl;
  return null;
}

export function templateReferencedVariables(t: Template): string[] {
  const set = new Set<string>();
  for (const el of t.elements) {
    const s = elementText(el);
    if (s) referencedVariables(s).forEach((v) => set.add(v));
  }
  return [...set];
}

/** Merge defaults and validate. Returns resolved values or a list of problems. */
export function resolveValues(
  variables: TemplateVariable[],
  input: Record<string, unknown> = {},
): { values: Record<string, string>; errors: string[] } {
  const values: Record<string, string> = {};
  const errors: string[] = [];
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null) values[k] = String(v);
  for (const v of variables) {
    let val = values[v.name];
    if (val === undefined || val === '') val = v.defaultValue ?? '';
    if (v.required && val === '') errors.push(`Variable "${v.name}" is required`);
    if (v.type === 'number' && val !== '' && Number.isNaN(Number(val)))
      errors.push(`Variable "${v.name}" must be a number`);
    if (v.type === 'select' && val !== '' && v.options?.length && !v.options.includes(val))
      errors.push(`Variable "${v.name}" must be one of: ${v.options.join(', ')}`);
    if (v.maxLength && val.length > v.maxLength) errors.push(`Variable "${v.name}" exceeds ${v.maxLength} characters`);
    values[v.name] = val;
  }
  return { values, errors };
}
