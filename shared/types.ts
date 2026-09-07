// Shared domain model for templates, printers and jobs.
// All element coordinates and sizes are in printer dots at the template's DPI.

export type Orientation = 'N' | 'R' | 'I' | 'B'; // normal, 90° cw, 180°, 270°
export type Justify = 'L' | 'C' | 'R' | 'J';
export type FieldColor = 'B' | 'W';

/** Printhead resolutions used by ZPL printers (6, 8, 12 and 24 dots/mm). */
export type Dpi = 152 | 203 | 300 | 600;
export const DPIS: Dpi[] = [152, 203, 300, 600];

/** ZPL resident fonts. '0' is the scalable CG Triumvirate Bold Condensed. '@' = font by path. */
export type ZebraFont = '0' | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | '@';

export type Symbology =
  | 'code128'
  | 'code39'
  | 'code93'
  | 'ean13'
  | 'ean8'
  | 'upca'
  | 'upce'
  | 'i2of5'
  | 'qrcode'
  | 'datamatrix'
  | 'pdf417'
  | 'aztec';

interface BaseElement {
  id: string;
  name?: string;
  x: number;
  y: number;
  locked?: boolean;
  hidden?: boolean;
}

export interface TextBlock {
  width: number; // dots
  maxLines: number;
  lineSpacing: number; // extra dots between lines
  justify: Justify;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string; // may contain {{variables}}
  font: ZebraFont;
  fontPath?: string; // only for font '@', e.g. E:TT0003M_.TTF
  fontHeight: number;
  fontWidth: number; // 0 = proportional to height
  orientation: Orientation;
  block?: TextBlock | null;
  reverse?: boolean; // ^FR
}

export interface BarcodeElement extends BaseElement {
  type: 'barcode';
  symbology: Symbology;
  data: string; // may contain {{variables}}
  orientation: Orientation;
  height: number; // bar height (linear) or row height (pdf417)
  moduleWidth: number; // ^BY w (linear/pdf417), magnification / module size for 2D
  ratio: number; // ^BY r (2.0-3.0), only for code39/i2of5
  showText: boolean;
  textAbove: boolean;
  checkDigit: boolean;
  qrErrorCorrection?: 'L' | 'M' | 'Q' | 'H';
  code128Mode?: 'N' | 'A' | 'U' | 'D';
  pdf417Columns?: number;
  pdf417Security?: number;
}

export interface BoxElement extends BaseElement {
  type: 'box';
  width: number;
  height: number;
  thickness: number;
  rounding: number; // 0-8
  color: FieldColor;
  reverse?: boolean;
}

export interface LineElement extends BaseElement {
  type: 'line';
  direction: 'horizontal' | 'vertical' | 'diag-down' | 'diag-up';
  width: number; // horizontal extent (ignored for vertical)
  height: number; // vertical extent (ignored for horizontal)
  thickness: number;
  color: FieldColor;
}

export interface EllipseElement extends BaseElement {
  type: 'ellipse';
  width: number;
  height: number;
  thickness: number;
  color: FieldColor;
}

export interface MonoBitmap {
  width: number; // dots
  height: number; // dots
  bytesPerRow: number;
  hex: string; // uncompressed hex, bytesPerRow*height bytes, 1 = black
}

export interface ImageElement extends BaseElement {
  type: 'image';
  width: number;
  height: number;
  source?: string; // original image as data URL (for re-dithering in the designer)
  threshold: number; // 0-255
  dither: boolean;
  invert: boolean;
  bitmap: MonoBitmap; // what actually prints
}

export interface RawZplElement extends BaseElement {
  type: 'raw';
  zpl: string; // emitted verbatim (variables substituted). For advanced users / unsupported imports.
}

export type LabelElement =
  TextElement | BarcodeElement | BoxElement | LineElement | EllipseElement | ImageElement | RawZplElement;

export type ElementType = LabelElement['type'];

export type VariableType = 'text' | 'number' | 'date' | 'select';

export interface TemplateVariable {
  name: string; // used as {{name}}
  label?: string;
  type: VariableType;
  defaultValue: string;
  required: boolean;
  options?: string[]; // for select
  maxLength?: number;
}

export interface TemplateSettings {
  darkness?: number | null; // ^MD relative adjustment -30..30
  speed?: number | null; // ^PR inches/sec (1-14; supported range depends on the printer)
  labelTop?: number | null; // ^LT
  mirror?: boolean;
  invertLabel?: boolean; // ^PO I
}

export interface Template {
  id: string;
  name: string;
  description: string;
  widthMm: number;
  heightMm: number;
  dpi: Dpi;
  /** Required media (label stock) colour for routing; null = any colour. */
  mediaColor: string | null;
  /** Printer must carry all of these tags to be routed to. */
  routeTags: string[];
  variables: TemplateVariable[];
  elements: LabelElement[];
  settings: TemplateSettings;
  createdAt: string;
  updatedAt: string;
}

export type TransportConfig =
  | { type: 'tcp'; host: string; port: number }
  | { type: 'cups'; queue: string }
  | { type: 'device'; path: string }
  | { type: 'file'; dir: string }; // writes .zpl files - useful for testing

export interface PrinterMedia {
  widthMm: number;
  heightMm: number; // ignored for continuous media
  color: string; // e.g. white, yellow, red, blue, green, orange, pink, clear
  tracking: 'gap' | 'continuous' | 'mark';
  thermal: 'direct' | 'transfer';
}

export interface Printer {
  id: string;
  name: string;
  model: string; // free text, e.g. detected product name
  dpi: Dpi;
  transport: TransportConfig;
  media: PrinterMedia;
  tags: string[];
  priority: number; // higher wins when several printers match
  enabled: boolean;
  offsetX: number; // dots, applied via ^LH
  offsetY: number;
  sendMediaSettings: boolean; // emit ^MN / ^MT from the media config
  createdAt: string;
  updatedAt: string;
}

export type PrinterHealth = 'online' | 'offline' | 'error' | 'unknown';

export interface PrinterStatus {
  printerId: string;
  health: PrinterHealth;
  checkedAt: string;
  message?: string;
  paperOut?: boolean;
  paused?: boolean;
  headOpen?: boolean;
  ribbonOut?: boolean;
  details?: Record<string, string>;
}

export type JobStatus = 'queued' | 'printing' | 'done' | 'failed';

export interface PrintJob {
  id: string;
  templateId: string | null;
  templateName: string | null;
  printerId: string | null;
  printerName: string | null;
  status: JobStatus;
  error: string | null;
  labels: number; // number of ^XA..^XZ formats
  copies: number;
  source: 'ui' | 'api';
  routeReason: string;
  pinned: boolean; // explicit printer requested -> no failover
  attempts: number;
  /** Printers already tried (for failover). */
  tried: string[];
  /** Resolved variable records (one label format per record); null for raw ZPL jobs. */
  records: Record<string, string>[] | null;
  route: RouteRequest;
  /** Copy of an unsaved (inline / quick-label) template, so failover and reprint can recompile it. */
  templateSnapshot?: Template | null;
  zpl: string;
  createdAt: string;
  updatedAt: string;
}

/** Routing request: everything optional; template provides defaults. */
export interface RouteRequest {
  printerId?: string;
  widthMm?: number;
  heightMm?: number;
  color?: string | null;
  tags?: string[];
  dpi?: number;
}

export interface ImportResult {
  template: Omit<Template, 'id' | 'createdAt' | 'updatedAt'>;
  warnings: string[];
}
