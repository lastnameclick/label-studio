// Command registry shared by the menu bar, ribbon, and keyboard shortcuts.
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { SYMBOLOGIES } from '@shared/catalog.ts';
import type { Template } from '@shared/types.ts';

export interface Command {
  run: () => void;
  enabled?: boolean; // default true
  checked?: boolean;
  label?: string; // dynamic label override (e.g. zoom %)
}
export type CommandMap = Record<string, Command>;

/** What the active tab exposes to the shell. */
export interface DocBridge {
  commands: CommandMap;
  status?: ReactNode;
  dirty?: boolean;
}

export interface CommandDef {
  label: string;
  icon?: string;
  shortcut?: string;
  ribbonLabel?: string;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl+';

export const COMMANDS: Record<string, CommandDef> = {
  'file.quick': { label: 'Quick label…', icon: 'bolt', shortcut: 'mod+alt+l', ribbonLabel: 'Quick' },
  'file.new': { label: 'New label…', icon: 'plus', shortcut: 'mod+alt+n', ribbonLabel: 'New' },
  'file.open': { label: 'Open label library', icon: 'template', shortcut: 'mod+o', ribbonLabel: 'Library' },
  'file.import': { label: 'Import ZebraDesigner / ZPL…', icon: 'upload', shortcut: 'mod+i', ribbonLabel: 'Import' },
  'file.save': { label: 'Save', icon: 'save', shortcut: 'mod+s', ribbonLabel: 'Save' },
  'file.saveCopy': { label: 'Save as copy', icon: 'copy' },
  'file.exportZpl': { label: 'Export ZPL (.zpl)…', icon: 'download' },
  'file.exportJson': { label: 'Export template (.json)…', icon: 'download' },
  'file.close': { label: 'Close tab', shortcut: 'mod+alt+w' },
  'file.print': { label: 'Print…', icon: 'printer', shortcut: 'mod+p', ribbonLabel: 'Print' },

  'edit.undo': { label: 'Undo', icon: 'undo', shortcut: 'mod+z' },
  'edit.redo': { label: 'Redo', icon: 'redo', shortcut: 'mod+shift+z' },
  'edit.copy': { label: 'Copy', icon: 'copy', shortcut: 'mod+c' },
  'edit.paste': { label: 'Paste', icon: 'copy', shortcut: 'mod+v' },
  'edit.duplicate': { label: 'Duplicate', icon: 'copy', shortcut: 'mod+d' },
  'edit.delete': { label: 'Delete', icon: 'trash', shortcut: 'delete' },
  'edit.selectAll': { label: 'Select all', shortcut: 'mod+a' },

  'view.zoomIn': { label: 'Zoom in', icon: 'zoomin', shortcut: 'mod+=' },
  'view.zoomOut': { label: 'Zoom out', icon: 'zoomout', shortcut: 'mod+-' },
  'view.zoomFit': { label: 'Fit label to window', shortcut: 'mod+0' },
  'view.zoom100': { label: 'Actual size (1 dot = 1 px)' },
  'view.grid': { label: 'Show grid', icon: 'grid', ribbonLabel: 'Grid' },
  'view.snap': { label: 'Snap to grid' },
  'view.zpl': { label: 'Show ZPL output', icon: 'code', shortcut: 'mod+shift+e', ribbonLabel: 'ZPL' },
  'view.labelary': { label: 'Printer-accurate preview (Labelary)…', icon: 'eye' },
  'view.unitsIn': { label: 'Units: inches' },
  'view.unitsMm': { label: 'Units: millimetres' },

  'insert.text': { label: 'Text', icon: 'text' },
  'insert.var': { label: 'Variable text field', icon: 'text', ribbonLabel: 'Variable' },
  ...Object.fromEntries(
    SYMBOLOGIES.map((s) => [`insert.barcode.${s.id}`, { label: s.label, icon: s.twoD ? 'qr' : 'barcode' }]),
  ),
  'insert.box': { label: 'Rectangle', icon: 'box', ribbonLabel: 'Box' },
  'insert.line': { label: 'Line', icon: 'line' },
  'insert.ellipse': { label: 'Ellipse / circle', icon: 'ellipse', ribbonLabel: 'Ellipse' },
  'insert.image': { label: 'Image…', icon: 'image', ribbonLabel: 'Image' },
  'insert.raw': { label: 'Raw ZPL block', icon: 'raw', ribbonLabel: 'ZPL' },

  'arrange.alignLeft': { label: 'Align left', icon: 'al-left' },
  'arrange.alignCenter': { label: 'Align centre', icon: 'al-center' },
  'arrange.alignRight': { label: 'Align right', icon: 'al-right' },
  'arrange.alignTop': { label: 'Align top', icon: 'al-top' },
  'arrange.alignMiddle': { label: 'Align middle', icon: 'al-middle' },
  'arrange.alignBottom': { label: 'Align bottom', icon: 'al-bottom' },
  'arrange.rotate': { label: 'Rotate 90°', icon: 'rotate', shortcut: 'mod+alt+r' },
  'arrange.front': { label: 'Bring to front', icon: 'up', shortcut: 'mod+shift+]' },
  'arrange.forward': { label: 'Bring forward', shortcut: 'mod+]' },
  'arrange.backward': { label: 'Send backward', shortcut: 'mod+[' },
  'arrange.back': { label: 'Send to back', icon: 'down', shortcut: 'mod+shift+[' },

  'label.properties': { label: 'Label setup…', icon: 'template', ribbonLabel: 'Setup' },
  'label.variables': { label: 'Variables…', icon: 'list', ribbonLabel: 'Data' },
  'print.route': { label: 'Show printer routing', icon: 'route', ribbonLabel: 'Route' },

  'printers.manage': { label: 'Manage printers', icon: 'printer', ribbonLabel: 'Printers' },
  'printers.add': { label: 'Add printer…', icon: 'plus', ribbonLabel: 'Add' },
  'printers.discover': { label: 'Discover USB / CUPS printers…', icon: 'search', ribbonLabel: 'Discover' },
  'printers.refresh': { label: 'Refresh status', icon: 'refresh', ribbonLabel: 'Refresh' },
  'printers.jobs': { label: 'Print jobs', icon: 'list', shortcut: 'mod+j', ribbonLabel: 'Jobs' },
  'printers.routing': { label: 'Routing tester…', icon: 'route', ribbonLabel: 'Test route' },

  'help.api': { label: 'REST API reference', icon: 'code', ribbonLabel: 'API' },
  'help.shortcuts': { label: 'Keyboard shortcuts', shortcut: 'mod+/' },
  'help.about': { label: 'About Label Studio' },
};

export function shortcutText(s?: string) {
  if (!s) return '';
  return s
    .split('+')
    .map((k) =>
      k === 'mod'
        ? isMac
          ? '⌘'
          : 'Ctrl'
        : k === 'shift'
          ? isMac
            ? '⇧'
            : 'Shift'
          : k === 'alt'
            ? isMac
              ? '⌥'
              : 'Alt'
            : k === 'delete'
              ? 'Del'
              : k.toUpperCase(),
    )
    .join(isMac ? '' : '+');
}

export function matchShortcut(e: KeyboardEvent, s: string): boolean {
  const parts = s.split('+');
  const key = parts[parts.length - 1];
  const mod = parts.includes('mod'),
    shift = parts.includes('shift'),
    alt = parts.includes('alt');
  if ((isMac ? e.metaKey : e.ctrlKey) !== mod) return false;
  if (e.altKey !== alt) return false;
  if (key === 'delete') return !mod && (e.key === 'Delete' || e.key === 'Backspace');
  const k = e.key.toLowerCase();
  // shifted punctuation: ] -> } etc.
  const shiftedMap: Record<string, string> = { '}': ']', '{': '[', '+': '=', _: '-', '?': '/' };
  const norm = shiftedMap[k] ?? k;
  if (e.shiftKey !== shift && !(key === '=' && k === '+')) return false;
  return norm === key || (e.code === `Key${key.toUpperCase()}` && key.length === 1);
}

// bridge plumbing
export interface ShellApi {
  openTab: (tab: TabSpec) => void;
  closeTab: (key: string, force?: boolean) => void;
  renameTab: (key: string, title: string) => void;
  run: (cmd: string) => void;
  notify: () => void;
}
export type TabSpec =
  | { kind: 'library' }
  | { kind: 'printers'; intent?: 'add' | 'discover' | 'routing'; nonce?: number }
  | { kind: 'jobs' }
  | { kind: 'api' }
  | { kind: 'design'; id: string; title?: string; draft?: Template };
export const tabKey = (t: TabSpec) => (t.kind === 'design' ? `design:${t.id}` : t.kind);

export const ShellCtx = createContext<ShellApi>(null as unknown as ShellApi);
export const useShell = () => useContext(ShellCtx);

/**
 * Called by a tab component on every render to publish its commands. The shell is only re-rendered when the
 * visible state of those commands (enabled/checked/label) or the status changes.
 */
export function usePublish(bridge: { current: DocBridge | null }, active: boolean, doc: DocBridge, statusKey: string) {
  const shell = useShell();
  bridge.current = doc;
  const sig = active
    ? Object.entries(doc.commands)
        .map(([k, c]) => `${k}:${c.enabled === false ? 0 : 1}${c.checked ? 1 : 0}${c.label ?? ''}`)
        .join('|') + `#${statusKey}#${doc.dirty ? 1 : 0}`
    : 'inactive';
  const last = useRef('');
  useEffect(() => {
    if (sig !== last.current) {
      last.current = sig;
      shell.notify();
    }
  });
}

/** Insert commands double as drag sources for the canvas. */
export function dragPayloadFor(cmd: string): string | null {
  if (cmd.startsWith('insert.barcode.')) return JSON.stringify({ type: 'barcode', symbology: cmd.slice(15) });
  const m: Record<string, string> = {
    'insert.text': 'text',
    'insert.var': 'var',
    'insert.box': 'box',
    'insert.line': 'line',
    'insert.ellipse': 'ellipse',
    'insert.image': 'image',
    'insert.raw': 'raw',
  };
  return m[cmd] ? JSON.stringify({ type: m[cmd] }) : null;
}
export const DRAG_MIME = 'application/x-zwl-element';
