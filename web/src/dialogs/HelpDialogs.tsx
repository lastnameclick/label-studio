import { COMMANDS, shortcutText } from '../shell/commands.ts';
import { Modal } from '../ui.tsx';

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const rows = Object.entries(COMMANDS).filter(([, d]) => d.shortcut);
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      <table className="tbl">
        <tbody>
          {rows.map(([id, d]) => (
            <tr key={id}>
              <td>{d.label}</td>
              <td style={{ textAlign: 'right' }}>
                <span className="kbd">{shortcutText(d.shortcut)}</span>
              </td>
            </tr>
          ))}
          <tr>
            <td>Nudge selection (×10 with Shift)</td>
            <td style={{ textAlign: 'right' }}>
              <span className="kbd">← ↑ → ↓</span>
            </td>
          </tr>
          <tr>
            <td>Add to selection</td>
            <td style={{ textAlign: 'right' }}>
              <span className="kbd">Shift</span> + click
            </td>
          </tr>
          <tr>
            <td>Keep proportions while resizing</td>
            <td style={{ textAlign: 'right' }}>
              <span className="kbd">Shift</span> + drag
            </td>
          </tr>
        </tbody>
      </table>
    </Modal>
  );
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="About Label Studio" onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      <p style={{ margin: 0 }}>
        Self-hosted label designer and print server for any ZPL-compatible label printer. Everything is generated as
        native ZPL II and sent raw over TCP 9100, CUPS (USB) or a device node.
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        ZPL and ZebraDesigner are trademarks of Zebra Technologies. This project is not affiliated with Zebra.
      </p>
    </Modal>
  );
}
