import { useEffect, useState } from 'react';
import type { Template } from '@shared/types.ts';
import { compileLabel } from '@shared/zpl.ts';
import { api, download } from '../api.ts';
import { ColorChip, Icon, fmtSize, useToast } from '../ui.tsx';
import { usePublish, useShell, type DocBridge } from '../shell/commands.ts';
import { useApp } from '../shell/Shell.tsx';
import { StaticLabel } from '../designer/Canvas.tsx';
import { PrintDialog } from '../dialogs/PrintDialog.tsx';

export function LibraryPage({ active, bridge }: { active: boolean; bridge: { current: DocBridge | null } }) {
  const toast = useToast();
  const shell = useShell();
  const { unit } = useApp();
  const [list, setList] = useState<Template[] | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [printing, setPrinting] = useState<Template | null>(null);

  const load = () =>
    api
      .templatesFull()
      .then(setList)
      .catch((e) => toast(e.message, 'err'));
  useEffect(() => {
    if (active) load(); /* refresh whenever the tab is shown */
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = (list ?? []).filter(
    (t) =>
      !q ||
      `${t.name} ${t.description} ${t.mediaColor ?? ''} ${t.routeTags.join(' ')}`
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  const selected = list?.find((t) => t.id === sel) ?? null;
  const open = (t: Template) => shell.openTab({ kind: 'design', id: t.id, title: t.name });

  usePublish(
    bridge,
    active,
    {
      commands: {
        'file.print': { run: () => selected && setPrinting(selected), enabled: !!selected },
        'file.exportZpl': {
          run: () =>
            selected &&
            download(
              `${selected.name}.zpl`,
              compileLabel(selected, {
                values: Object.fromEntries(selected.variables.map((v) => [v.name, v.defaultValue])),
              }),
            ),
          enabled: !!selected,
        },
        'edit.delete': { run: () => selected && remove(selected), enabled: !!selected },
        'edit.duplicate': { run: () => selected && duplicate(selected), enabled: !!selected },
      },
      status: (
        <span>
          {list ? `${list.length} label template${list.length === 1 ? '' : 's'}` : 'Loading…'}
          {selected ? ` · selected: ${selected.name}` : ''}
        </span>
      ),
    },
    `${list?.length}|${sel}`,
  );

  const remove = async (t: Template) => {
    if (!window.confirm(`Delete template "${t.name}"? This cannot be undone.`)) return;
    await api.deleteTemplate(t.id).catch((e) => toast(e.message, 'err'));
    shell.closeTab(`design:${t.id}`);
    setSel(null);
    load();
  };
  const duplicate = async (t: Template) => {
    await api.duplicateTemplate(t.id).catch((e) => toast(e.message, 'err'));
    load();
  };

  return (
    <div className="page" onClick={() => setSel(null)}>
      <div className="page-head">
        <h1>Label Library</h1>
        <div className="grow" />
        <div style={{ position: 'relative', width: 260 }}>
          <input
            placeholder="Search name, colour, tag…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            shell.run('file.import');
          }}
        >
          <Icon name="upload" /> Import
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            shell.run('file.quick');
          }}
        >
          <Icon name="bolt" /> Quick label
        </button>
        <button
          className="primary"
          onClick={(e) => {
            e.stopPropagation();
            shell.run('file.new');
          }}
        >
          <Icon name="plus" /> New label
        </button>
      </div>
      {list && !list.length && (
        <div className="empty card card-body">
          <h2 style={{ marginBottom: 8 }}>No labels yet</h2>
          <p>
            Create a label from scratch, or import a ZebraDesigner <code>.prn</code> / ZPL file.
          </p>
          <div className="row" style={{ justifyContent: 'center', display: 'flex', gap: 8 }}>
            <button className="primary shrink" onClick={() => shell.run('file.quick')}>
              <Icon name="bolt" /> Quick label
            </button>
            <button className="shrink" onClick={() => shell.run('file.new')}>
              <Icon name="plus" /> New label
            </button>
            <button className="shrink" onClick={() => shell.run('file.import')}>
              <Icon name="upload" /> Import
            </button>
          </div>
        </div>
      )}
      <div className="cards">
        {filtered.map((t) => (
          <div
            key={t.id}
            className={`card tcard ${sel === t.id ? 'picked' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setSel(t.id);
            }}
            onDoubleClick={() => open(t)}
          >
            <div className="thumb">
              <StaticLabel template={t} maxW={230} maxH={110} />
            </div>
            <div className="meta">
              <strong>{t.name}</strong>
              {t.description && <span className="small muted">{t.description}</span>}
              <div className="row" style={{ flexWrap: 'wrap', gap: 4, display: 'flex' }}>
                <span className="chip">{fmtSize(t.widthMm, t.heightMm, unit)}</span>
                <ColorChip color={t.mediaColor} />
                {t.variables.length > 0 && (
                  <span className="chip">
                    {t.variables.length} var{t.variables.length > 1 ? 's' : ''}
                  </span>
                )}
                {t.routeTags.map((tag) => (
                  <span key={tag} className="chip">
                    #{tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="actions">
              <button onClick={() => open(t)}>
                <Icon name="edit" /> Design
              </button>
              <button onClick={() => setPrinting(t)}>
                <Icon name="printer" /> Print
              </button>
              <button className="icon" title="Duplicate" onClick={() => duplicate(t)}>
                <Icon name="copy" />
              </button>
              <button className="icon danger" title="Delete" onClick={() => remove(t)}>
                <Icon name="trash" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {printing && <PrintDialog template={printing} onClose={() => setPrinting(null)} />}
    </div>
  );
}
