import { describe, expect, it } from 'vitest';
import type { Template } from '../shared/types.ts';
import { compileLabel, compileBatch, escapeFieldData } from '../shared/zpl.ts';
import { compressHex, decompressHex, scaleBitmap } from '../shared/gfa.ts';
import { substitute, resolveValues } from '../shared/vars.ts';
import { importZpl, importFile } from '../server/import/zplImport.ts';

const base = (over: Partial<Template> = {}): Template => ({
  id: 't',
  name: 'T',
  description: '',
  widthMm: 50.8,
  heightMm: 25.4,
  dpi: 203,
  mediaColor: null,
  routeTags: [],
  variables: [{ name: 'sku', type: 'text', defaultValue: 'X', required: false }],
  elements: [
    {
      id: '1',
      type: 'text',
      x: 10,
      y: 20,
      text: 'SKU {{sku|upper}}',
      font: '0',
      fontHeight: 30,
      fontWidth: 0,
      orientation: 'N',
    },
    {
      id: '2',
      type: 'barcode',
      x: 10,
      y: 60,
      symbology: 'code128',
      data: '{{sku}}',
      orientation: 'N',
      height: 50,
      moduleWidth: 2,
      ratio: 3,
      showText: true,
      textAbove: false,
      checkDigit: false,
    },
    { id: '3', type: 'box', x: 0, y: 0, width: 406, height: 203, thickness: 3, rounding: 0, color: 'B' },
    {
      id: '4',
      type: 'barcode',
      x: 300,
      y: 20,
      symbology: 'qrcode',
      data: 'https://x.io/{{sku}}',
      orientation: 'N',
      height: 0,
      moduleWidth: 3,
      ratio: 3,
      showText: false,
      textAbove: false,
      checkDigit: false,
    },
  ],
  settings: {},
  createdAt: '',
  updatedAt: '',
  ...over,
});

describe('compiler', () => {
  it('emits ZPL with substituted variables', () => {
    const z = compileLabel(base(), { values: { sku: 'ab-1' } });
    expect(z).toMatch(/^\^XA/);
    expect(z).toContain('^PW406');
    expect(z).toContain('^LL203');
    expect(z).toContain('^FO10,20^A0N,30^FH^FDSKU AB-1^FS');
    expect(z).toContain('^BY2,3.0,50^BCN,50,Y,N,N,N^FH^FDab-1^FS');
    expect(z).toContain('^BQN,2,3^FH^FDMA,https://x.io/ab-1^FS');
    expect(z.trim().endsWith('^XZ')).toBe(true);
  });
  it('scales to a 300 dpi printer', () => {
    const z = compileLabel(base(), {
      values: { sku: 'a' },
      printer: {
        dpi: 300,
        offsetX: 0,
        offsetY: 0,
        media: { widthMm: 50.8, heightMm: 25.4, color: 'white', tracking: 'gap', thermal: 'direct' },
        sendMediaSettings: true,
      },
    });
    expect(z).toContain('^PW600');
    expect(z).toContain('^MNY');
    expect(z).toContain('^FO15,30^A0N,44');
  });
  it('batches and numbers labels', () => {
    const t = base({
      elements: [
        {
          id: '1',
          type: 'text',
          x: 0,
          y: 0,
          text: '{{$index}}/{{$count}} {{$index|pad:3}}',
          font: 'A',
          fontHeight: 18,
          fontWidth: 0,
          orientation: 'N',
        },
      ],
    });
    const z = compileBatch(t, [{}, {}]);
    expect(z.match(/\^XA/g)?.length).toBe(2);
    expect(z).toContain('^FD2/2 002^FS');
  });
  it('escapes control characters', () => {
    expect(escapeFieldData('a^b~c_d')).toBe('a_5Eb_7Ec_5Fd');
  });
  it('validates variables', () => {
    const r = resolveValues([{ name: 'n', type: 'number', defaultValue: '', required: true }], {});
    expect(r.errors.length).toBe(1);
    expect(substitute('{{x|default:none}}', {})).toBe('none');
  });
});

describe('graphics compression', () => {
  it('round-trips', () => {
    const hex = 'FFFFFF00' + '00000000' + '00000000' + '0F0F0F0F';
    const c = compressHex(hex, 4);
    expect(decompressHex(c, 4)).toBe(hex);
  });
  it('scales bitmaps', () => {
    const b = scaleBitmap({ width: 8, height: 1, bytesPerRow: 1, hex: 'F0' }, 16, 2);
    expect(b.hex).toBe('FF00FF00');
  });
});

describe('ZPL import', () => {
  it('round-trips the compiler output', () => {
    const z = compileLabel(base(), { values: { sku: 'ab-1' } });
    const r = importZpl(z);
    const types = r.template.elements.map((e) => e.type).sort();
    expect(types).toEqual(['barcode', 'barcode', 'box', 'text']);
    expect(r.template.widthMm).toBeCloseTo(50.8, 0);
    const qr = r.template.elements.find((e) => e.type === 'barcode' && e.symbology === 'qrcode');
    expect(qr && 'data' in qr && qr.data).toBe('https://x.io/ab-1');
  });
  it('turns ZebraDesigner ^DF/^FN prompts into variables', () => {
    const prn = `CT~~CD,~CC^~CT~
^XA~TA000~JSN^LT0^MNW^MTD^PON^PMN^LH0,0^JMA^PR4,4~SD15^JUS^LRN^CI27^XZ
^XA^DFR:SSFMT000.ZPL^FS
^PW406^LL0203^LS0
^FT20,60^A0N,34,33^FH\\^FN1"Product name"^FS
^BY2,3,50^FT20,150^BCN,,Y,N^FH\\^FN2"Barcode"^FS
^FO5,5^GB396,193,2^FS
^XZ
^XA^XFR:SSFMT000.ZPL^FS
^FN1^FH\\^FDWidget^FS
^FN2^FH\\^FD12345^FS
^PQ1,0,1,Y^XZ`;
    const r = importZpl(prn);
    expect(r.template.variables.map((v) => [v.name, v.defaultValue])).toEqual([
      ['product_name', 'Widget'],
      ['barcode', '12345'],
    ]);
    const text = r.template.elements.find((e) => e.type === 'text');
    expect(text && 'text' in text && text.text).toBe('{{product_name}}');
    expect(text?.y).toBe(26);
    expect(r.template.heightMm).toBeGreaterThan(0);
  });
  it('rejects proprietary designer files with instructions', () => {
    expect(() => importFile(Buffer.from('PK\x03\x04xxxx'), 'a.nlbl')).toThrow(/Print to file/);
  });
});
