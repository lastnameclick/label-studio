import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

// toasts
type Toast = { id: number; msg: string; kind: 'info' | 'ok' | 'err' };
const ToastCtx = createContext<(msg: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'err' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// modal
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// inputs
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && (
        <span className="small muted" style={{ fontWeight: 400 }}>
          {hint}
        </span>
      )}
    </label>
  );
}

export function Num({
  value,
  onChange,
  min,
  max,
  step = 1,
  ...rest
}: {
  value: number | null | undefined;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  title?: string;
}) {
  const [draft, setDraft] = useState<string>(value == null ? '' : String(value));
  useEffect(() => {
    setDraft(value == null ? '' : String(value));
  }, [value]);
  return (
    <input
      type="number"
      value={draft}
      min={min}
      max={max}
      step={step}
      {...rest}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n)) onChange(min !== undefined && n < min ? min : max !== undefined && n > max ? max : n);
      }}
      onBlur={() => setDraft(value == null ? '' : String(value))}
    />
  );
}

export type Unit = 'mm' | 'in';
export const useUnit = (): [Unit, (u: Unit) => void] => {
  const [u, setU] = useState<Unit>(() => {
    try {
      return (localStorage.getItem('zwl.unit') as Unit) || 'in';
    } catch {
      return 'in';
    }
  });
  return [
    u,
    (x) => {
      setU(x);
      try {
        localStorage.setItem('zwl.unit', x);
      } catch {
        /* ignore */
      }
    },
  ];
};

/** Length input stored in mm, shown in the chosen unit. */
export function Length({ mm, onChange, unit }: { mm: number; onChange: (mm: number) => void; unit: Unit }) {
  const shown = unit === 'in' ? Math.round((mm / 25.4) * 1000) / 1000 : Math.round(mm * 10) / 10;
  return (
    <Num
      value={shown}
      step={unit === 'in' ? 0.05 : 0.5}
      min={0}
      onChange={(n) => onChange(unit === 'in' ? n * 25.4 : n)}
    />
  );
}

export const fmtSize = (wMm: number, hMm: number, unit: Unit) =>
  unit === 'in'
    ? `${+(wMm / 25.4).toFixed(2)}″ × ${+(hMm / 25.4).toFixed(2)}″`
    : `${+wMm.toFixed(1)} × ${+hMm.toFixed(1)} mm`;

const COLOR_CSS: Record<string, string> = {
  white: '#ffffff',
  yellow: '#fde74c',
  red: '#ef4444',
  orange: '#fb923c',
  pink: '#f9a8d4',
  green: '#86efac',
  blue: '#93c5fd',
  clear: 'transparent',
  black: '#222',
};
export const colorCss = (c: string | null | undefined) => (c ? (COLOR_CSS[c.toLowerCase()] ?? c) : 'transparent');
export function ColorChip({ color }: { color: string | null }) {
  return (
    <span className="chip">
      <span
        className="swatch"
        style={{ background: color ? colorCss(color) : 'conic-gradient(#ef4444,#fde74c,#86efac,#93c5fd,#ef4444)' }}
      />
      {color ?? 'any colour'}
    </span>
  );
}

// icons
const PATHS: Record<string, string> = {
  template: 'M4 5h16v14H4z M4 9h16 M9 9v10',
  printer: 'M7 8V3h10v5 M5 8h14a2 2 0 0 1 2 2v6h-4v4H7v-4H3v-6a2 2 0 0 1 2-2z M7 14h10',
  list: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  code: 'M9 8l-5 4 5 4 M15 8l5 4-5 4',
  x: 'M6 6l12 12 M18 6L6 18',
  text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
  barcode: 'M4 5v14 M7 5v14 M9 5v14 M12 5v14 M16 5v14 M18 5v14 M20 5v14',
  qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2v2h-2z M18 18h2v2h-2z M14 18h2 M18 14h2',
  box: 'M4 6h16v12H4z',
  line: 'M4 12h16',
  ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01',
  raw: 'M8 4H6v16h2 M16 4h2v16h-2 M10 9h4 M10 15h4',
  plus: 'M12 5v14 M5 12h14',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  copy: 'M8 8h12v12H8z M4 16V4h12',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  play: 'M7 4l12 8-12 8z',
  undo: 'M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5 M20 9H9a5 5 0 0 0 0 10h3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeoff:
    'M3 3l18 18 M10.6 6.1A10 10 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.3 3.8 M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4-.9',
  lock: 'M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6z M8 11V8a4 4 0 0 1 7.5-2',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  back: 'M15 6l-6 6 6 6',
  save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 5v6h-6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4',
  route:
    'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M6 15V9a4 4 0 0 1 4-4h6 M18 9v6a4 4 0 0 1-4 4H8',
  zoomin: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4 M8 11h6 M11 8v6',
  zoomout: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4 M8 11h6',
  grid: 'M4 4h16v16H4z M4 10h16 M4 15h16 M10 4v16 M15 4v16',
  rotate: 'M20 12a8 8 0 1 1-3-6.2 M20 4v5h-5',
  'al-left': 'M4 3v18 M8 7h10v4H8z M8 14h6v4H8z',
  'al-center': 'M12 3v18 M6 7h12v4H6z M8 14h8v4H8z',
  'al-right': 'M20 3v18 M6 7h10v4H6z M10 14h6v4h-6z',
  'al-top': 'M3 4h18 M7 8h4v10H7z M14 8h4v6h-4z',
  'al-middle': 'M3 12h18 M7 6h4v12H7z M14 8h4v8h-4z',
  'al-bottom': 'M3 20h18 M7 6h4v10H7z M14 10h4v6h-4z',
  chevron: 'M9 6l6 6-6 6',
  check: 'M5 12l5 5 9-10',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
};
export function Icon({ name, size = 16 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {(PATHS[name] ?? '').split(' M').map((d, i) => (
        <path key={i} d={i ? 'M' + d : d} />
      ))}
    </svg>
  );
}
