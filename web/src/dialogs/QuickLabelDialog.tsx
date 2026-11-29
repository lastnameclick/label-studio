import type { Dpi, Template } from '@shared/types.ts';
import { COMMON_SIZES } from '@shared/catalog.ts';
import { Modal, colorCss, fmtSize } from '../ui.tsx';
import { useApp } from '../shell/Shell.tsx';
import { quickTemplate, type Stock } from '../lib/quick.ts';

interface Pool extends Stock {
  printers: number;
  online: number;
}

/** Pick a loaded label stock -> open an unsaved label with a centred text box. */
export function QuickLabelDialog({ onClose, onPick }: { onClose: () => void; onPick: (t: Template) => void }) {
  const { printers, unit } = useApp();
  const pools = new Map<string, Pool>();
  for (const p of printers.filter((x) => x.enabled)) {
    const key = `${p.media.widthMm}|${p.media.tracking === 'continuous' ? 'cont' : p.media.heightMm}|${p.media.color}`;
    const cur = pools.get(key) ?? {
      widthMm: p.media.widthMm,
      heightMm: p.media.heightMm,
      color: p.media.color,
      dpi: p.dpi,
      printers: 0,
      online: 0,
    };
    cur.printers++;
    if (p.status?.health === 'online') cur.online++;
    cur.dpi = Math.max(cur.dpi, p.dpi) as Dpi; // design at the finest resolution in the pool
    pools.set(key, cur);
  }
  const list = [...pools.values()].sort(
    (a, b) => b.online - a.online || a.widthMm - b.widthMm || a.heightMm - b.heightMm,
  );
  const pick = (s: Stock) => onPick(quickTemplate(s));

  const card = (s: Stock, sub: string, key: string, dim = false) => {
    const k = 92 / Math.max(s.widthMm, s.heightMm);
    return (
      <button
        key={key}
        className={`stock ${dim ? 'dim' : ''}`}
        onClick={() => pick(s)}
        title="Open a quick label on this stock"
      >
        <div
          className="stock-swatch"
          style={{
            width: Math.max(14, s.widthMm * k),
            height: Math.max(14, s.heightMm * k),
            background: s.color ? colorCss(s.color) : '#fff',
          }}
        />
        <strong>{fmtSize(s.widthMm, s.heightMm, unit)}</strong>
        <span className="small muted">
          {s.color ?? 'any colour'} · {sub}
        </span>
      </button>
    );
  };

  return (
    <Modal title="Quick label" onClose={onClose} wide footer={<button onClick={onClose}>Cancel</button>}>
      <div className="small muted">
        Choose the label stock. You'll get a blank label with a centred text box; type, then print. Nothing is added to
        the library unless you save it.
      </div>
      {list.length ? (
        <div className="stock-grid">
          {list.map((p, i) =>
            card(p, `${p.online}/${p.printers} printer${p.printers > 1 ? 's' : ''} online`, `p${i}`, p.online === 0),
          )}
        </div>
      ) : (
        <div className="notice warn small">
          No printers are configured yet, so there's no loaded stock to choose from. Pick a standard size below, and add
          printers under Printers to get routing.
        </div>
      )}
      <details open={!list.length}>
        <summary className="small muted" style={{ cursor: 'pointer', marginBottom: 10 }}>
          Other sizes (not loaded in any printer)
        </summary>
        <div className="stock-grid">
          {COMMON_SIZES.map((s) =>
            card(
              { widthMm: +(s.w * 25.4).toFixed(2), heightMm: +(s.h * 25.4).toFixed(2), color: null, dpi: 203 },
              'not loaded',
              s.label,
              true,
            ),
          )}
        </div>
      </details>
    </Modal>
  );
}
