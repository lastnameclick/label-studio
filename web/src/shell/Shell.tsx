// Desktop-style application window: menu bar, ribbon action strip, document tabs, status bar.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SYMBOLOGIES } from '@shared/catalog.ts';
import { api, subscribe, type PrinterWithStatus } from '../api.ts';
import { Icon, useToast, useUnit, type Unit } from '../ui.tsx';
import {
  DRAG_MIME,
  dragPayloadFor,
  COMMANDS,
  ShellCtx,
  matchShortcut,
  shortcutText,
  tabKey,
  type CommandMap,
  type DocBridge,
  type ShellApi,
  type TabSpec,
} from './commands.ts';
import { LibraryPage } from '../pages/LibraryPage.tsx';
import { DesignerPage } from '../pages/DesignerPage.tsx';
import { PrintersPage } from '../pages/PrintersPage.tsx';
import { JobsPage } from '../pages/JobsPage.tsx';
import { ApiPage } from '../pages/ApiPage.tsx';
import { NewTemplateDialog } from '../dialogs/NewTemplateDialog.tsx';
import { ImportDialog } from '../dialogs/ImportDialog.tsx';
import { ShortcutsDialog, AboutDialog } from '../dialogs/HelpDialogs.tsx';
import { QuickLabelDialog } from '../dialogs/QuickLabelDialog.tsx';

// shared app state
interface AppState {
  unit: Unit;
  setUnit: (u: Unit) => void;
  printers: PrinterWithStatus[];
  reloadPrinters: () => void;
}
const AppCtx = createContext<AppState>(null as unknown as AppState);
export const useApp = () => useContext(AppCtx);

type MenuEntry = string | '-' | { label: string; items: MenuEntry[] };
const linear = SYMBOLOGIES.filter((s) => !s.twoD).map((s) => `insert.barcode.${s.id}`);
const twoD = SYMBOLOGIES.filter((s) => s.twoD).map((s) => `insert.barcode.${s.id}`);

const MENUS: [string, MenuEntry[]][] = [
  [
    'File',
    [
      'file.quick',
      'file.new',
      'file.open',
      'file.import',
      '-',
      'file.save',
      'file.saveCopy',
      '-',
      'file.exportZpl',
      'file.exportJson',
      '-',
      'file.print',
      '-',
      'file.close',
    ],
  ],
  [
    'Edit',
    ['edit.undo', 'edit.redo', '-', 'edit.copy', 'edit.paste', 'edit.duplicate', 'edit.delete', '-', 'edit.selectAll'],
  ],
  [
    'View',
    [
      'view.zoomIn',
      'view.zoomOut',
      'view.zoomFit',
      'view.zoom100',
      '-',
      'view.grid',
      'view.snap',
      '-',
      'view.zpl',
      'view.labelary',
      '-',
      'view.unitsIn',
      'view.unitsMm',
    ],
  ],
  [
    'Insert',
    [
      'insert.text',
      'insert.var',
      { label: 'Barcode', items: linear },
      { label: '2D code', items: twoD },
      '-',
      'insert.box',
      'insert.line',
      'insert.ellipse',
      '-',
      'insert.image',
      'insert.raw',
    ],
  ],
  [
    'Arrange',
    [
      'arrange.alignLeft',
      'arrange.alignCenter',
      'arrange.alignRight',
      '-',
      'arrange.alignTop',
      'arrange.alignMiddle',
      'arrange.alignBottom',
      '-',
      'arrange.rotate',
      '-',
      'arrange.front',
      'arrange.forward',
      'arrange.backward',
      'arrange.back',
    ],
  ],
  ['Label', ['label.properties', 'label.variables', '-', 'print.route', 'file.print']],
  ['Printers', ['printers.manage', 'printers.add', 'printers.discover', 'printers.routing', '-', 'printers.jobs']],
  ['Help', ['help.api', 'help.shortcuts', '-', 'help.about']],
];

type RibbonItem =
  { cmd: string; big?: boolean } | { menu: string; label: string; icon: string; items: string[] } | { custom: 'zoom' };
type RibbonGroup = { title: string; items: RibbonItem[]; compact?: boolean };

function ribbonFor(kind: TabSpec['kind']): RibbonGroup[] {
  const file: RibbonGroup = {
    title: 'Label',
    items: [
      { cmd: 'file.quick', big: true },
      { cmd: 'file.new', big: true },
      { cmd: 'file.import', big: true },
      { cmd: 'file.open', big: true },
    ],
  };
  if (kind === 'design')
    return [
      {
        title: 'Label',
        items: [
          { cmd: 'file.quick', big: true },
          { cmd: 'file.save', big: true },
        ],
      },
      {
        title: 'Edit',
        compact: true,
        items: [{ cmd: 'edit.undo' }, { cmd: 'edit.redo' }, { cmd: 'edit.duplicate' }, { cmd: 'edit.delete' }],
      },
      {
        title: 'Insert  ·  drag onto label',
        items: [
          { cmd: 'insert.text', big: true },
          { cmd: 'insert.var', big: true },
          { menu: 'barcode', label: 'Barcode', icon: 'barcode', items: linear },
          { menu: '2d', label: '2D Code', icon: 'qr', items: twoD },
          { cmd: 'insert.box', big: true },
          { cmd: 'insert.line', big: true },
          { cmd: 'insert.ellipse', big: true },
          { cmd: 'insert.image', big: true },
        ],
      },
      {
        title: 'Arrange',
        compact: true,
        items: [
          { cmd: 'arrange.alignLeft' },
          { cmd: 'arrange.alignCenter' },
          { cmd: 'arrange.alignRight' },
          { cmd: 'arrange.rotate' },
          { cmd: 'arrange.alignTop' },
          { cmd: 'arrange.alignMiddle' },
          { cmd: 'arrange.alignBottom' },
          { cmd: 'arrange.front' },
        ],
      },
      {
        title: 'View',
        items: [
          { cmd: 'view.zoomOut' },
          { custom: 'zoom' },
          { cmd: 'view.zoomIn' },
          { cmd: 'view.grid', big: true },
          { cmd: 'view.zpl', big: true },
        ],
      },
      {
        title: 'Output',
        items: [
          { cmd: 'label.properties', big: true },
          { cmd: 'label.variables', big: true },
          { cmd: 'print.route', big: true },
          { cmd: 'file.print', big: true },
        ],
      },
    ];
  if (kind === 'printers')
    return [
      file,
      {
        title: 'Printers',
        items: [
          { cmd: 'printers.add', big: true },
          { cmd: 'printers.discover', big: true },
          { cmd: 'printers.refresh', big: true },
          { cmd: 'printers.routing', big: true },
        ],
      },
      { title: 'Queue', items: [{ cmd: 'printers.jobs', big: true }] },
    ];
  if (kind === 'jobs')
    return [
      file,
      {
        title: 'Queue',
        items: [
          { cmd: 'printers.refresh', big: true },
          { cmd: 'printers.manage', big: true },
        ],
      },
    ];
  return [
    file,
    {
      title: 'Printing',
      items: [
        { cmd: 'printers.manage', big: true },
        { cmd: 'printers.jobs', big: true },
        { cmd: 'printers.routing', big: true },
      ],
    },
    { title: 'Integrate', items: [{ cmd: 'help.api', big: true }] },
  ];
}

const TAB_TITLES: Record<string, string> = {
  library: 'Label Library',
  printers: 'Printers',
  jobs: 'Print Jobs',
  api: 'REST API',
};
const TAB_ICONS: Record<string, string> = {
  library: 'template',
  printers: 'printer',
  jobs: 'list',
  api: 'code',
  design: 'barcode',
};

function loadTabs(): { tabs: (TabSpec & { title?: string })[]; active: string } {
  try {
    const j = JSON.parse(localStorage.getItem('zwl.tabs') || 'null');
    if (j?.tabs?.length) return j;
  } catch {
    /* ignore */
  }
  return { tabs: [{ kind: 'library' }], active: 'library' };
}

export function Shell() {
  const toast = useToast();
  const [unit, setUnit] = useUnit();
  const initial = useMemo(loadTabs, []);
  const [tabs, setTabs] = useState<(TabSpec & { title?: string })[]>(initial.tabs);
  const [active, setActive] = useState(initial.active);
  const [, setTick] = useState(0);
  const bridges = useRef<Record<string, { current: DocBridge | null }>>({});
  const [dialog, setDialog] = useState<null | 'quick' | 'new' | 'import' | 'shortcuts' | 'about'>(null);
  const [printers, setPrinters] = useState<PrinterWithStatus[]>([]);
  const [online, setOnline] = useState(true);

  const bridgeFor = (key: string) => (bridges.current[key] ??= { current: null });

  useEffect(() => {
    try {
      localStorage.setItem('zwl.tabs', JSON.stringify({ tabs, active }));
    } catch {
      /* ignore */
    }
  }, [tabs, active]);

  const reloadPrinters = useCallback(() => {
    api
      .printers()
      .then((p) => {
        setPrinters(p);
        setOnline(true);
      })
      .catch(() => setOnline(false));
  }, []);
  useEffect(() => {
    reloadPrinters();
    const off = subscribe({
      status: (s) => setPrinters((ps) => ps.map((p) => (p.id === s.printerId ? { ...p, status: s } : p))),
    });
    const t = setInterval(reloadPrinters, 60000);
    return () => {
      off();
      clearInterval(t);
    };
  }, [reloadPrinters]);

  const openTab = useCallback((t: TabSpec) => {
    const key = tabKey(t);
    setTabs((ts) => {
      const i = ts.findIndex((x) => tabKey(x) === key);
      if (i >= 0) {
        const copy = [...ts];
        copy[i] = { ...copy[i], ...t };
        return copy;
      }
      return [...ts, t];
    });
    setActive(key);
  }, []);
  const closeTab = useCallback((key: string, force = false) => {
    if (key === 'library') return;
    if (
      !force &&
      bridges.current[key]?.current?.dirty &&
      !window.confirm('This label has unsaved changes. Close anyway?')
    )
      return;
    setTabs((ts) => {
      const i = ts.findIndex((x) => tabKey(x) === key);
      const next = ts.filter((x) => tabKey(x) !== key);
      setActive((a) => (a === key ? tabKey(next[Math.max(0, i - 1)] ?? { kind: 'library' }) : a));
      return next;
    });
    delete bridges.current[key];
  }, []);
  const renameTab = useCallback(
    (key: string, title: string) => setTabs((ts) => ts.map((t) => (tabKey(t) === key ? { ...t, title } : t))),
    [],
  );

  const activeTab = tabs.find((t) => tabKey(t) === active) ?? tabs[0];
  const activeKind = activeTab?.kind ?? 'library';
  const doc = bridges.current[active]?.current;

  const globalCommands: CommandMap = {
    'file.quick': { run: () => setDialog('quick') },
    'file.new': { run: () => setDialog('new') },
    'file.open': { run: () => openTab({ kind: 'library' }) },
    'file.import': { run: () => setDialog('import') },
    'file.close': { run: () => closeTab(active), enabled: active !== 'library' },
    'view.unitsIn': { run: () => setUnit('in'), checked: unit === 'in' },
    'view.unitsMm': { run: () => setUnit('mm'), checked: unit === 'mm' },
    'printers.manage': { run: () => openTab({ kind: 'printers' }) },
    'printers.add': { run: () => openTab({ kind: 'printers', intent: 'add', nonce: Date.now() }) },
    'printers.discover': { run: () => openTab({ kind: 'printers', intent: 'discover', nonce: Date.now() }) },
    'printers.routing': { run: () => openTab({ kind: 'printers', intent: 'routing', nonce: Date.now() }) },
    'printers.refresh': { run: reloadPrinters },
    'printers.jobs': { run: () => openTab({ kind: 'jobs' }) },
    'help.api': { run: () => openTab({ kind: 'api' }) },
    'help.shortcuts': { run: () => setDialog('shortcuts') },
    'help.about': { run: () => setDialog('about') },
  };
  const commands: CommandMap = { ...globalCommands, ...(doc?.commands ?? {}) };
  const cmdRef = useRef(commands);
  cmdRef.current = commands;

  const run = useCallback((id: string) => {
    const c = cmdRef.current[id];
    if (c && c.enabled !== false) c.run();
  }, []);

  const shell: ShellApi = useMemo(
    () => ({ openTab, closeTab, renameTab, run, notify: () => setTick((t) => t + 1) }),
    [openTab, closeTab, renameTab, run],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-back')) return;
      const el = e.target as HTMLElement;
      const typing =
        el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      for (const [id, def] of Object.entries(COMMANDS)) {
        if (!def.shortcut || !matchShortcut(e, def.shortcut)) continue;
        if (typing && !['file.save', 'file.print', 'file.new', 'file.import'].includes(id)) return;
        const c = cmdRef.current[id];
        if (!c) return;
        e.preventDefault();
        if (c.enabled !== false) c.run();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onlineCount = printers.filter((p) => p.enabled && p.status?.health === 'online').length;

  return (
    <AppCtx.Provider value={{ unit, setUnit, printers, reloadPrinters }}>
      <ShellCtx.Provider value={shell}>
        <div className="win">
          <MenuBar commands={commands} run={run} />
          <Ribbon groups={ribbonFor(activeKind)} commands={commands} run={run} />
          <div className="doctabs" role="tablist">
            {tabs.map((t) => {
              const key = tabKey(t);
              const dirty = bridges.current[key]?.current?.dirty;
              const title = t.kind === 'design' ? t.title || 'Label' : TAB_TITLES[t.kind];
              return (
                <div
                  key={key}
                  role="tab"
                  aria-selected={key === active}
                  className={`doctab ${key === active ? 'active' : ''}`}
                  onClick={() => setActive(key)}
                  onAuxClick={(e) => e.button === 1 && closeTab(key)}
                  title={title}
                >
                  <Icon name={t.kind === 'design' && t.draft ? 'bolt' : TAB_ICONS[t.kind]} size={14} />
                  <span className="t">
                    {title}
                    {dirty ? ' •' : ''}
                  </span>
                  {key !== 'library' && (
                    <button
                      className="x"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(key);
                      }}
                      aria-label="Close tab"
                    >
                      <Icon name="x" size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="workspace">
            {tabs.map((t) => {
              const key = tabKey(t);
              const isActive = key === active;
              const b = bridgeFor(key);
              return (
                <div key={key} className="tabpanel" style={{ display: isActive ? undefined : 'none' }}>
                  {t.kind === 'library' && <LibraryPage active={isActive} bridge={b} />}
                  {t.kind === 'printers' && (
                    <PrintersPage active={isActive} bridge={b} intent={t.intent} nonce={t.nonce} />
                  )}
                  {t.kind === 'jobs' && <JobsPage active={isActive} bridge={b} />}
                  {t.kind === 'api' && <ApiPage />}
                  {t.kind === 'design' && (
                    <DesignerPage id={t.id} draft={t.draft} tabKey={key} active={isActive} bridge={b} />
                  )}
                </div>
              );
            })}
          </div>
          <div className="statusbar">
            <div className="st-doc">{doc?.status ?? <span>Ready</span>}</div>
            <button className="st-btn" onClick={() => openTab({ kind: 'printers' })} title="Printers">
              <span className={`dot ${online ? (onlineCount ? 'online' : 'queued') : 'offline'}`} />
              {online
                ? `${onlineCount}/${printers.filter((p) => p.enabled).length} printers online`
                : 'Server unreachable'}
            </button>
            <div className="seg st-units">
              <button className={unit === 'in' ? 'on' : ''} onClick={() => setUnit('in')}>
                in
              </button>
              <button className={unit === 'mm' ? 'on' : ''} onClick={() => setUnit('mm')}>
                mm
              </button>
            </div>
          </div>
        </div>
        {dialog === 'quick' && (
          <QuickLabelDialog
            onClose={() => setDialog(null)}
            onPick={(t) => {
              setDialog(null);
              openTab({ kind: 'design', id: t.id, title: t.name, draft: t });
            }}
          />
        )}
        {dialog === 'new' && (
          <NewTemplateDialog
            onClose={() => setDialog(null)}
            onCreated={(t) => {
              setDialog(null);
              openTab({ kind: 'design', id: t.id, title: t.name });
              toast(`Created "${t.name}"`, 'ok');
            }}
          />
        )}
        {dialog === 'import' && (
          <ImportDialog
            onClose={() => setDialog(null)}
            onImported={(t) => {
              setDialog(null);
              openTab({ kind: 'design', id: t.id, title: t.name });
            }}
          />
        )}
        {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
        {dialog === 'about' && <AboutDialog onClose={() => setDialog(null)} />}
      </ShellCtx.Provider>
    </AppCtx.Provider>
  );
}

// menu bar
function MenuBar({ commands, run }: { commands: CommandMap; run: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const pick = (id: string) => {
    setOpen(null);
    run(id);
  };
  return (
    <div className="menubar" ref={ref}>
      <div className="app-title">
        <div className="brand-mark" />
        Label Studio
      </div>
      {MENUS.map(([name, items]) => (
        <div key={name} className="menu-root">
          <button
            className={`menu-btn ${open === name ? 'open' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen(open === name ? null : name);
            }}
            onMouseEnter={() => open && setOpen(name)}
          >
            {name}
          </button>
          {open === name && <MenuList items={items} commands={commands} pick={pick} />}
        </div>
      ))}
      <div className="grow" />
      <span className="menubar-hint">ZPL</span>
    </div>
  );
}

function MenuList({ items, commands, pick }: { items: MenuEntry[]; commands: CommandMap; pick: (id: string) => void }) {
  const [sub, setSub] = useState<string | null>(null);
  return (
    <div className="menu-pop" role="menu">
      {items.map((it, i) => {
        if (it === '-') return <div key={i} className="menu-sep" />;
        if (typeof it === 'object') {
          return (
            <div
              key={it.label}
              className="menu-item has-sub"
              onMouseEnter={() => setSub(it.label)}
              onMouseLeave={() => setSub(null)}
            >
              <span className="mi-check" />
              <span className="mi-label">{it.label}</span>
              <Icon name="chevron" size={12} />
              {sub === it.label && (
                <div className="menu-sub">
                  <MenuList items={it.items} commands={commands} pick={pick} />
                </div>
              )}
            </div>
          );
        }
        const def = COMMANDS[it];
        const c = commands[it];
        const disabled = !c || c.enabled === false;
        return (
          <button
            key={it}
            role="menuitem"
            className="menu-item"
            disabled={disabled}
            onMouseEnter={() => setSub(null)}
            onClick={() => pick(it)}
          >
            <span className="mi-check">{c?.checked ? <Icon name="check" size={13} /> : null}</span>
            <span className="mi-label">{c?.label ?? def?.label ?? it}</span>
            <span className="mi-key">{shortcutText(def?.shortcut)}</span>
          </button>
        );
      })}
    </div>
  );
}

// ribbon
function Ribbon({ groups, commands, run }: { groups: RibbonGroup[]; commands: CommandMap; run: (id: string) => void }) {
  const [menu, setMenu] = useState<string | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const t = setTimeout(() => window.addEventListener('click', close), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('click', close);
    };
  }, [menu]);
  const btn = (cmd: string, big?: boolean): ReactNode => {
    const def = COMMANDS[cmd];
    const c = commands[cmd];
    const disabled = !c || c.enabled === false;
    const drag = dragPayloadFor(cmd);
    return (
      <button
        key={cmd}
        className={`rb ${big ? 'big' : 'small'} ${c?.checked ? 'on' : ''}`}
        disabled={disabled}
        onClick={() => run(cmd)}
        title={`${def?.label ?? cmd}${def?.shortcut ? `  (${shortcutText(def.shortcut)})` : ''}`}
        draggable={!!drag && !disabled}
        onDragStart={(e) => {
          if (drag) {
            e.dataTransfer.setData(DRAG_MIME, drag);
            e.dataTransfer.effectAllowed = 'copy';
          }
        }}
      >
        <Icon name={def?.icon ?? 'plus'} size={big ? 22 : 16} />
        {(big || !def?.icon) && <span>{def?.ribbonLabel ?? c?.label ?? def?.label}</span>}
      </button>
    );
  };
  return (
    <div className="ribbon">
      {groups.map((g) => (
        <div key={g.title} className="rgroup">
          <div className={`ritems ${g.compact ? 'compact' : ''}`}>
            {g.items.map((it, i) => {
              if ('cmd' in it) return btn(it.cmd, it.big);
              if ('custom' in it)
                return (
                  <span key={i} className="rb-zoom">
                    {commands['view.zoom100']?.label ?? '100%'}
                  </span>
                );
              const anyEnabled = it.items.some((x) => commands[x] && commands[x].enabled !== false);
              return (
                <div key={it.menu} className="rb-dd">
                  <button
                    className="rb big"
                    disabled={!anyEnabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenu(menu === it.menu ? null : it.menu);
                    }}
                  >
                    <Icon name={it.icon} size={22} />
                    <span>{it.label} ▾</span>
                  </button>
                  {menu === it.menu && (
                    <div className="menu-pop" style={{ top: '100%', left: 0 }}>
                      {it.items.map((x) => {
                        const drag = dragPayloadFor(x);
                        return (
                          <button
                            key={x}
                            className="menu-item"
                            onClick={() => {
                              setMenu(null);
                              run(x);
                            }}
                            draggable={!!drag}
                            onDragStart={(e) => {
                              if (drag) e.dataTransfer.setData(DRAG_MIME, drag);
                            }}
                          >
                            <span className="mi-check" />
                            <span className="mi-label">{COMMANDS[x]?.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="rtitle">{g.title}</div>
        </div>
      ))}
    </div>
  );
}
