// ZPL -> editable template. Handles ZebraDesigner 2/3 "Print to file" (.prn) output, stored-format templates
// (^DF ... ^FN prompts ... ^XF recall) and stored graphics (~DG / ^XG).
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import type {
  BarcodeElement,
  Dpi,
  ImageElement,
  ImportResult,
  LabelElement,
  MonoBitmap,
  Orientation,
  Symbology,
  TemplateVariable,
  TextElement,
  ZebraFont,
} from '../../shared/types.ts';
import { decompressHex, bytesToHex } from '../../shared/gfa.ts';
import { dotsToMm } from '../../shared/catalog.ts';

const RESIDENT_FONTS = new Set(['0', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
const id = () => randomUUID();
const num = (s: string | undefined, d: number) => {
  const n = parseFloat(s ?? '');
  return Number.isFinite(n) ? n : d;
};
const orient = (s: string | undefined, d: Orientation): Orientation =>
  s && 'NRIB'.includes(s[0]) ? (s[0] as Orientation) : d;

interface Token {
  prefix: string;
  cmd: string;
  args: string;
}

export function tokenize(zpl: string): Token[] {
  const out: Token[] = [];
  const re = /([\^~])([^\^~]*)/g;
  for (const m of zpl.matchAll(re)) {
    const body = m[2];
    if (!body.length) continue;
    let cmd: string;
    let args: string;
    if (m[1] === '^' && body[0] === 'A' && body.length > 1 && /[0-9A-Z@]/.test(body[1])) {
      cmd = 'A';
      args = body.slice(1); // ^A{font}{orient},h,w
    } else {
      cmd = body.slice(0, 2).toUpperCase();
      args = body.slice(2);
    }
    out.push({ prefix: m[1], cmd, args });
  }
  return out;
}

function decodeGraphicData(data: string, bytesPerRow: number, total: number, warnings: string[]): string | null {
  data = data.trim();
  const z = data.match(/^:(Z64|B64):([^:]+)(?::([0-9a-fA-F]+))?/);
  if (z) {
    try {
      let buf = Buffer.from(z[2], 'base64');
      if (z[1] === 'Z64') buf = zlib.inflateSync(buf);
      return bytesToHex(new Uint8Array(buf));
    } catch (e) {
      warnings.push(`Could not decode ${z[1]} graphic: ${(e as Error).message}`);
      return null;
    }
  }
  const hex = decompressHex(data, bytesPerRow);
  return hex.slice(0, total * 2).padEnd(total * 2, '0');
}

interface Field {
  x: number;
  y: number;
  mode: 'FO' | 'FT' | null;
  font: ZebraFont | null;
  fontH: number | null;
  fontW: number | null;
  fontO: Orientation | null;
  fontAlias?: string;
  fb: { width: number; maxLines: number; lineSpacing: number; justify: 'L' | 'C' | 'R' | 'J' } | null;
  fr: boolean;
  fh: string | null;
  fn: { n: string; prompt: string } | null;
  data: string | null;
  barcode: { cmd: string; p: string[] } | null;
  shape: { cmd: string; p: string[] } | null;
  graphic: MonoBitmap | null;
}

const emptyField = (): Field => ({
  x: 0,
  y: 0,
  mode: null,
  font: null,
  fontH: null,
  fontW: null,
  fontO: null,
  fb: null,
  fr: false,
  fh: null,
  fn: null,
  data: null,
  barcode: null,
  shape: null,
  graphic: null,
});

const BARCODE_MAP: Record<string, Symbology> = {
  BC: 'code128',
  B3: 'code39',
  BA: 'code93',
  BE: 'ean13',
  B8: 'ean8',
  BU: 'upca',
  B9: 'upce',
  B2: 'i2of5',
  BQ: 'qrcode',
  BX: 'datamatrix',
  B7: 'pdf417',
  BO: 'aztec',
};

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'field';

export interface ZplImportOptions {
  dpi?: Dpi;
  name?: string;
}

export function importZpl(zpl: string, opts: ZplImportOptions = {}): ImportResult {
  const dpi = opts.dpi ?? 203;
  const warnings: string[] = [];
  const unsupported = new Set<string>();
  const nonResidentFonts = new Set<string>();
  const stored = new Map<string, MonoBitmap>();
  const fontAliases = new Map<string, string>();

  // Per-format state
  type Format = { elements: LabelElement[]; fnValues: Map<string, string>; isRecall: boolean; isStored: boolean };
  const formats: Format[] = [];
  let fmt: Format | null = null;
  let lh = [0, 0];
  let pw = 0,
    ll = 0;
  let cf = { font: '0' as ZebraFont, h: 30, w: 0 };
  let fw: Orientation = 'N';
  let by = { w: 2, r: 3, h: 10 };
  let lr = false;
  const settings: { speed?: number; darkness?: number; labelTop?: number; invertLabel?: boolean } = {};
  let f = emptyField();
  const variables = new Map<string, TemplateVariable>();
  const fnNames = new Map<string, string>(); // FN number -> variable name

  const decodeFH = (s: string, ind: string) =>
    s.replace(new RegExp(`\\${ind}([0-9A-Fa-f]{2})`, 'g'), (_m, h) => String.fromCharCode(parseInt(h, 16)));

  // UTF-8 bytes produced by ^FH escapes -> proper string
  const fixUtf8 = (s: string) => {
    if (!/[\x80-\xff]/.test(s)) return s;
    try {
      return Buffer.from(s, 'latin1').toString('utf8');
    } catch {
      return s;
    }
  };

  const resolveFont = (fld: Field): { font: ZebraFont; h: number; w: number } => {
    let font = (fld.font ?? cf.font) as string;
    if (fld.fontAlias && fontAliases.has(fld.fontAlias)) {
      nonResidentFonts.add(fontAliases.get(fld.fontAlias)!);
      font = '0';
    }
    if (!RESIDENT_FONTS.has(font)) {
      nonResidentFonts.add(font === '@' ? 'font-by-path' : `^A${font}`);
      font = '0';
    }
    return { font: font as ZebraFont, h: fld.fontH ?? cf.h, w: fld.fontW ?? cf.w };
  };

  const finishField = () => {
    if (!fmt) fmt = { elements: [], fnValues: new Map(), isRecall: false, isStored: false };
    const fld = f;
    f = emptyField();
    const ft = fld.mode === 'FT';
    let data = fld.data ?? '';
    if (fld.fh) data = decodeFH(data, fld.fh);
    data = fixUtf8(data);

    // Recall-format FN values (^XF ... ^FN1^FDvalue^FS)
    if (fld.fn && !fld.barcode && !fld.shape && !fld.graphic && fld.mode === null) {
      fmt.fnValues.set(fld.fn.n, data);
      return;
    }
    if (fld.fn) {
      const name =
        fnNames.get(fld.fn.n) ??
        (() => {
          let base = slug(fld.fn!.prompt || `field${fld.fn!.n}`);
          while ([...variables.keys()].includes(base)) base += '_' + fld.fn!.n;
          fnNames.set(fld.fn!.n, base);
          return base;
        })();
      if (!variables.has(name))
        variables.set(name, {
          name,
          label: fld.fn.prompt || undefined,
          type: 'text',
          defaultValue: data,
          required: false,
        });
      data = `{{${name}}}`;
    }

    if (fld.barcode) {
      const sym = BARCODE_MAP[fld.barcode.cmd];
      const p = fld.barcode.p;
      const o = orient(p[0], fw);
      let el: BarcodeElement = {
        id: id(),
        type: 'barcode',
        symbology: sym,
        data,
        orientation: o,
        x: fld.x,
        y: fld.y,
        height: by.h,
        moduleWidth: by.w,
        ratio: by.r,
        showText: true,
        textAbove: false,
        checkDigit: false,
      };
      const yn = (s: string | undefined, d: boolean) => (s ? s.toUpperCase() === 'Y' : d);
      switch (fld.barcode.cmd) {
        case 'BC':
          el = {
            ...el,
            height: num(p[1], by.h),
            showText: yn(p[2], true),
            textAbove: yn(p[3], false),
            code128Mode: (['N', 'U', 'A', 'D'].includes(p[5]) ? p[5] : 'N') as 'N',
          };
          break;
        case 'B3':
          el = {
            ...el,
            checkDigit: yn(p[1], false),
            height: num(p[2], by.h),
            showText: yn(p[3], true),
            textAbove: yn(p[4], false),
          };
          break;
        case 'BA':
        case 'BU':
        case 'B9':
        case 'B2':
          el = {
            ...el,
            height: num(p[1], by.h),
            showText: yn(p[2], true),
            textAbove: yn(p[3], false),
            checkDigit: yn(p[4], fld.barcode.cmd === 'BU' || fld.barcode.cmd === 'B9'),
          };
          break;
        case 'BE':
        case 'B8':
          el = { ...el, height: num(p[1], by.h), showText: yn(p[2], true), textAbove: yn(p[3], false) };
          break;
        case 'BQ': {
          const m = data.match(/^([HQML])([AM]),([\s\S]*)$/);
          el = {
            ...el,
            orientation: 'N',
            moduleWidth: num(p[2], 3),
            showText: false,
            qrErrorCorrection: (m?.[1] as 'M') ?? (['H', 'Q', 'M', 'L'].includes(p[3]) ? (p[3] as 'M') : 'Q'),
            data: m ? m[3] : data,
          };
          if (m?.[2] === 'M')
            warnings.push('QR code used manual input mode - data imported verbatim, check the content.');
          break;
        }
        case 'BX':
          el = { ...el, moduleWidth: num(p[1], 4), showText: false };
          break;
        case 'B7':
          el = {
            ...el,
            height: num(p[1], 10),
            pdf417Security: num(p[2], 0),
            pdf417Columns: p[3] ? num(p[3], 0) : undefined,
            showText: false,
          };
          break;
        case 'BO':
          el = { ...el, moduleWidth: num(p[1], 4), showText: false };
          break;
      }
      if (ft)
        el.y = Math.max(
          0,
          el.y - (sym === 'qrcode' || sym === 'datamatrix' || sym === 'aztec' ? el.moduleWidth * 25 : el.height),
        );
      fmt.elements.push(el);
      return;
    }

    if (fld.graphic) {
      const g = fld.graphic;
      const el: ImageElement = {
        id: id(),
        type: 'image',
        x: fld.x,
        y: ft ? Math.max(0, fld.y - g.height) : fld.y,
        width: g.width,
        height: g.height,
        threshold: 128,
        dither: false,
        invert: false,
        bitmap: g,
      };
      fmt.elements.push(el);
      return;
    }

    if (fld.shape) {
      const p = fld.shape.p;
      const color = (p[3]?.toUpperCase() === 'W' ? 'W' : 'B') as 'B' | 'W';
      const x = fld.x,
        y = fld.y;
      switch (fld.shape.cmd) {
        case 'GB': {
          const t = num(p[2], 1);
          const w = Math.max(num(p[0], t), t),
            h = Math.max(num(p[1], t), t);
          const rounding = num(p[4], 0);
          if (h <= t && w > t)
            fmt.elements.push({
              id: id(),
              type: 'line',
              direction: 'horizontal',
              x,
              y,
              width: w,
              height: h,
              thickness: h,
              color,
            });
          else if (w <= t && h > t)
            fmt.elements.push({
              id: id(),
              type: 'line',
              direction: 'vertical',
              x,
              y,
              width: w,
              height: h,
              thickness: w,
              color,
            });
          else
            fmt.elements.push({
              id: id(),
              type: 'box',
              x,
              y,
              width: w,
              height: h,
              thickness: t,
              rounding,
              color,
              reverse: fld.fr || undefined,
            });
          break;
        }
        case 'GC': {
          const d = num(p[0], 3);
          fmt.elements.push({
            id: id(),
            type: 'ellipse',
            x,
            y,
            width: d,
            height: d,
            thickness: num(p[1], 1),
            color: p[2]?.toUpperCase() === 'W' ? 'W' : 'B',
          });
          break;
        }
        case 'GE':
          fmt.elements.push({
            id: id(),
            type: 'ellipse',
            x,
            y,
            width: num(p[0], 3),
            height: num(p[1], 3),
            thickness: num(p[2], 1),
            color,
          });
          break;
        case 'GD': {
          const lean = (p[4] ?? 'R').toUpperCase();
          fmt.elements.push({
            id: id(),
            type: 'line',
            direction: lean === 'L' || lean === '\\' ? 'diag-down' : 'diag-up',
            x,
            y,
            width: num(p[0], 3),
            height: num(p[1], 3),
            thickness: num(p[2], 1),
            color: p[3]?.toUpperCase() === 'W' ? 'W' : 'B',
          });
          break;
        }
      }
      return;
    }

    if (fld.data !== null || fld.fn) {
      const fnt = resolveFont(fld);
      const o = fld.fontO ?? fw;
      const el: TextElement = {
        id: id(),
        type: 'text',
        x: fld.x,
        y: fld.y,
        text: fld.fb ? data.replace(/\\&/g, '\n') : data,
        font: fnt.font,
        fontHeight: fnt.h,
        fontWidth: fnt.w,
        orientation: o,
        block: fld.fb,
        reverse: fld.fr || lr || undefined,
      };
      if (ft) {
        // ^FT origin is the text baseline (approximation; exact metrics depend on the font)
        const lines = fld.fb ? fld.fb.maxLines : 1;
        const h = fnt.h * lines;
        if (o === 'N') el.y = Math.max(0, el.y - h);
        else if (o === 'R') el.x = Math.max(0, el.x - fnt.h);
        else if (o === 'I') el.x = Math.max(0, el.x - Math.round(data.length * (fnt.w || fnt.h) * 0.55));
        else if (o === 'B') el.y = Math.max(0, el.y - Math.round(data.length * (fnt.w || fnt.h) * 0.55));
      }
      fmt.elements.push(el);
    }
  };

  for (const tk of tokenize(zpl)) {
    const p = tk.args.split(',');
    if (tk.prefix === '~') {
      if (tk.cmd === 'DG') {
        // ~DGname,total,bytesPerRow,data
        const m = tk.args.match(/^([^,]+),(\d+),(\d+),([\s\S]*)$/);
        if (m) {
          const total = Number(m[2]),
            bpr = Number(m[3]);
          const hex = decodeGraphicData(m[4], bpr, total, warnings);
          if (hex)
            stored.set(
              m[1]
                .trim()
                .toUpperCase()
                .replace(/^[REBA]:/, ''),
              { width: bpr * 8, height: Math.round(total / bpr), bytesPerRow: bpr, hex },
            );
        }
      } else if (tk.cmd === 'SD')
        settings.darkness = undefined; // absolute darkness: printer setting, ignore
      else if (!['JA', 'TA', 'JS', 'CC', 'CT', 'CD', 'JC', 'JR', 'DY', 'DU', 'DB', 'JD', 'JE'].includes(tk.cmd))
        unsupported.add('~' + tk.cmd);
      if (['DY', 'DU', 'DB'].includes(tk.cmd))
        warnings.push('Label downloads a font (~' + tk.cmd + ') - text will use resident font 0 instead.');
      continue;
    }
    switch (tk.cmd) {
      case 'XA':
        fmt = { elements: [], fnValues: new Map(), isRecall: false, isStored: false };
        formats.push(fmt);
        lr = false;
        break;
      case 'XZ':
        if (f.data !== null || f.barcode || f.shape || f.graphic) finishField();
        fmt = null;
        break;
      case 'DF':
        if (fmt) fmt.isStored = true;
        break;
      case 'XF':
        if (fmt) fmt.isRecall = true;
        break;
      case 'LH':
        lh = [num(p[0], 0), num(p[1], 0)];
        break;
      case 'PW':
        pw = num(p[0], 0);
        break;
      case 'LL':
        ll = num(p[0], 0);
        break;
      case 'LT':
        settings.labelTop = num(p[0], 0) || undefined;
        break;
      case 'PR':
        settings.speed = num(p[0], 0) || undefined;
        break;
      case 'MD':
        settings.darkness = num(p[0], 0) || undefined;
        break;
      case 'PO':
        settings.invertLabel = p[0]?.toUpperCase() === 'I' || undefined;
        break;
      case 'LR':
        lr = p[0]?.toUpperCase() === 'Y';
        break;
      case 'CF':
        cf = { font: (tk.args[0] || '0') as ZebraFont, h: num(p[1], cf.h), w: num(p[2], 0) };
        break;
      case 'FW':
        fw = orient(p[0], 'N');
        break;
      case 'BY':
        by = { w: num(p[0], by.w), r: num(p[1], by.r), h: num(p[2], by.h) };
        break;
      case 'CW':
        fontAliases.set(tk.args[0], tk.args.slice(2));
        break;
      case 'FO':
      case 'FT':
        f.x = num(p[0], 0) + lh[0];
        f.y = num(p[1], 0) + lh[1];
        f.mode = tk.cmd as 'FO';
        break;
      case 'A': {
        const fontCh = tk.args[0];
        const o = tk.args[1] && /[NRIB]/.test(tk.args[1]) ? (tk.args[1] as Orientation) : null;
        const rest = tk.args
          .slice(o ? 2 : 1)
          .replace(/^,/, '')
          .split(',');
        if (fontCh === '@') {
          f.font = '@';
          nonResidentFonts.add(rest[2] || 'font-by-path');
        } else if (fontAliases.has(fontCh)) {
          f.fontAlias = fontCh;
          f.font = '0';
        } else f.font = fontCh as ZebraFont;
        f.fontO = o;
        f.fontH = num(rest[0], cf.h);
        f.fontW = num(rest[1], 0);
        break;
      }
      case 'FB':
        f.fb = {
          width: num(p[0], 0),
          maxLines: num(p[1], 1),
          lineSpacing: num(p[2], 0),
          justify: (['L', 'C', 'R', 'J'].includes(p[3]) ? p[3] : 'L') as 'L',
        };
        break;
      case 'FR':
        f.fr = true;
        break;
      case 'FH':
        f.fh = tk.args[0] || '_';
        break;
      case 'FN': {
        const m = tk.args.match(/^(\d+)(?:"([^"]*)")?/);
        if (m) f.fn = { n: m[1], prompt: m[2] ?? '' };
        break;
      }
      case 'FD':
      case 'FV':
        f.data = tk.args;
        break;
      case 'SN':
        f.data = p[0] ?? '';
        warnings.push('Serialized field (^SN) imported as static text - use {{$index}} for numbering.');
        break;
      case 'FS':
        finishField();
        break;
      case 'GB':
      case 'GC':
      case 'GE':
      case 'GD':
        f.shape = { cmd: tk.cmd, p };
        break;
      case 'GF': {
        const m = tk.args.match(/^([ABC]),(\d+),(\d+),(\d+),([\s\S]*)$/);
        if (!m) break;
        if (m[1] !== 'A') {
          warnings.push(`^GF${m[1]} (binary) graphics are not supported; skipped.`);
          break;
        }
        const total = Number(m[3]),
          bpr = Number(m[4]);
        const hex = decodeGraphicData(m[5], bpr, total, warnings);
        if (hex) f.graphic = { width: bpr * 8, height: Math.round(total / bpr), bytesPerRow: bpr, hex };
        break;
      }
      case 'XG': {
        const name = (p[0] || '')
          .trim()
          .toUpperCase()
          .replace(/^[REBA]:/, '');
        const g = stored.get(name);
        if (g) f.graphic = g;
        else warnings.push(`Stored graphic ${p[0]} not found in file; skipped.`);
        break;
      }
      default:
        if (BARCODE_MAP[tk.cmd]) f.barcode = { cmd: tk.cmd, p };
        else if (
          ![
            'CI',
            'MM',
            'MN',
            'MT',
            'PM',
            'JM',
            'PQ',
            'JU',
            'LS',
            'MF',
            'CC',
            'CT',
            'PF',
            'JZ',
            'ID',
            'IS',
            'MU',
            'FX',
            'SZ',
            'PA',
            'FP',
          ].includes(tk.cmd)
        )
          unsupported.add('^' + tk.cmd);
    }
  }

  // Choose the design format: stored (^DF) format, else first format with elements.
  const design = formats.find((x) => x.isStored && x.elements.length) ?? formats.find((x) => x.elements.length);
  if (!design) throw new Error('No printable fields found in this ZPL file.');
  const recall = formats.find((x) => x.isRecall && x.fnValues.size);
  if (recall)
    for (const [n, v] of recall.fnValues) {
      const name = fnNames.get(n);
      if (name && variables.has(name)) variables.get(name)!.defaultValue = v;
    }

  // Size
  let maxX = 0,
    maxY = 0;
  for (const el of design.elements) {
    const w = 'width' in el ? el.width : 0,
      h = 'height' in el ? el.height : 0;
    maxX = Math.max(maxX, el.x + w);
    maxY = Math.max(maxY, el.y + h);
  }
  if (!pw) {
    pw = Math.max(maxX + 8, Math.round(2 * dpi));
    warnings.push('No ^PW (print width) in file - width estimated; check label size.');
  }
  if (!ll) {
    ll = Math.max(maxY + 8, Math.round(1 * dpi));
    warnings.push('No ^LL (label length) in file - height estimated; check label size.');
  }
  if (nonResidentFonts.size)
    warnings.push(`Non-resident fonts (${[...nonResidentFonts].join(', ')}) mapped to Zebra font 0.`);
  if (unsupported.size) warnings.push(`Ignored commands: ${[...unsupported].join(' ')}`);

  return {
    template: {
      name: opts.name || 'Imported label',
      description: 'Imported from ZPL',
      widthMm: Math.round(dotsToMm(pw, dpi) * 10) / 10,
      heightMm: Math.round(dotsToMm(ll, dpi) * 10) / 10,
      dpi,
      mediaColor: null,
      routeTags: [],
      variables: [...variables.values()],
      elements: design.elements,
      settings,
    },
    warnings,
  };
}

/** Entry point for uploaded files: dispatches by content. */
export function importFile(buf: Buffer, filename: string, opts: ZplImportOptions = {}): ImportResult {
  const name = opts.name || filename.replace(/\.[^.]+$/, '');
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const isOle = buf.subarray(0, 4).toString('hex') === 'd0cf11e0';
  if (ext === 'nlbl' || ext === 'lbl' || isZip || isOle) {
    throw new Error(
      `${ext === 'lbl' || isOle ? 'ZebraDesigner 2 (.lbl)' : 'ZebraDesigner 3 (.nlbl)'} files use a proprietary, encrypted format. ` +
        'Open the label in ZebraDesigner and choose File › Print › "Print to file" (or "Export to printer template" in ZebraDesigner for Developers) ' +
        'to produce a .prn file, then import that - fields, barcodes, graphics and variable prompts are all preserved.',
    );
  }
  if (ext === 'json') {
    const doc = JSON.parse(buf.toString('utf8'));
    if (!doc.elements) throw new Error('JSON file is not a template export');
    return { template: { ...doc, name: doc.name || name }, warnings: [] };
  }
  const text = buf.toString('latin1');
  if (!/\^XA/i.test(text)) throw new Error('File does not contain ZPL (^XA … ^XZ).');
  return importZpl(text, { ...opts, name });
}
