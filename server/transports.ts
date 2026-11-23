// Delivery of ZPL to printers, plus status/discovery helpers.
//  tcp    - raw socket (port 9100) for networked printers
//  cups   - `lp -o raw` to a CUPS queue; the usual way to drive USB-attached printers on macOS/Linux
//  device - write to a device node, e.g. /dev/usb/lp0 on Linux
//  file   - drop .zpl files into a directory (testing / hand-off)
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { Printer, PrinterStatus, TransportConfig } from '../shared/types.ts';

const execFileP = promisify(execFile);
export const spoolDir = (sub: string) =>
  path.join(process.env.DATA_DIR || path.resolve('data'), 'spool', path.basename(sub || 'default'));
const TCP_TIMEOUT = Number(process.env.PRINTER_TIMEOUT_MS || 8000);

function tcpSend(host: string, port: number, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    sock.setTimeout(TCP_TIMEOUT);
    sock.on('connect', () => sock.end(Buffer.from(data, 'utf8')));
    sock.on('timeout', () => {
      sock.destroy();
      reject(new Error(`Timed out connecting to ${host}:${port}`));
    });
    sock.on('error', (e) => reject(new Error(`${host}:${port} - ${e.message}`)));
    sock.on('close', (hadErr) => {
      if (!hadErr) resolve();
    });
  });
}

/** Send a command and collect the reply until the socket goes quiet. */
export function tcpQuery(host: string, port: number, data: string, quietMs = 600): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let timer: NodeJS.Timeout | undefined;
    const sock = net.createConnection({ host, port });
    sock.setTimeout(TCP_TIMEOUT);
    const finish = () => {
      sock.destroy();
      resolve(Buffer.concat(chunks).toString('latin1'));
    };
    sock.on('connect', () => {
      sock.write(data);
      timer = setTimeout(finish, quietMs * 3);
    });
    sock.on('data', (d) => {
      chunks.push(Buffer.from(d));
      clearTimeout(timer);
      timer = setTimeout(finish, quietMs);
    });
    sock.on('timeout', () => {
      sock.destroy();
      chunks.length ? finish() : reject(new Error(`Timed out querying ${host}:${port}`));
    });
    sock.on('error', (e) => reject(new Error(`${host}:${port} - ${e.message}`)));
  });
}

function lpSend(queue: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn('lp', ['-d', queue, '-o', 'raw', '-t', 'zebra-web-label'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => reject(new Error(`lp: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`lp exited ${code}: ${err.trim()}`))));
    p.stdin.end(data, 'utf8');
  });
}

export async function send(t: TransportConfig, zpl: string, jobId = 'job'): Promise<void> {
  switch (t.type) {
    case 'tcp':
      return tcpSend(t.host, t.port || 9100, zpl);
    case 'cups':
      return lpSend(t.queue, zpl);
    case 'device':
      try {
        return await fs.writeFile(t.path, zpl, { flag: 'a' });
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'EACCES')
          throw new Error(
            `${t.path}: permission denied - the service user needs write access (usually group "lp"; see deploy/99-label-printers.rules)`,
          );
        if (code === 'ENOENT')
          throw new Error(
            `${t.path}: device not found - printer unplugged/off, or kernel renumbered it (use a udev symlink, see deploy/99-label-printers.rules)`,
          );
        throw e;
      }
    case 'file': {
      const dir = spoolDir(t.dir);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}_${jobId.slice(0, 8)}.zpl`),
        zpl,
      );
      return;
    }
  }
}

/** Parse the reply to ~HS (host status return) - three framed strings. */
export function parseHostStatus(raw: string) {
  const lines = raw
    .split(/[\x02\x03\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const a = lines[0].split(',');
  const b = lines[1].split(',');
  return {
    paperOut: a[1] === '1',
    paused: a[2] === '1',
    headOpen: b[2] === '1',
    ribbonOut: b[3] === '1',
    formatsInBuffer: Number(a[4] || 0),
  };
}

const SGD_KEYS = {
  model: 'device.product_name',
  serial: 'device.unique_id',
  firmware: 'appl.name',
  dpi: 'head.resolution.in_dpi',
  printWidth: 'ezpl.print_width',
  labelLength: 'zpl.label_length',
  mediaType: 'ezpl.media_type',
  sensorType: 'media.sense_mode',
};

/** Query identity/config over TCP using SGD getvar (Link-OS). */
export async function detectTcp(host: string, port = 9100): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [k, key] of Object.entries(SGD_KEYS)) {
    try {
      const r = await tcpQuery(host, port, `! U1 getvar "${key}"\r\n`, 300);
      const v = r.replace(/["\r\n]/g, '').trim();
      if (v && v !== '?') out[k] = v;
    } catch (e) {
      if (k === 'model') throw e;
    }
  }
  return out;
}

export async function checkStatus(p: Printer): Promise<PrinterStatus> {
  const base = { printerId: p.id, checkedAt: new Date().toISOString() };
  const t = p.transport;
  try {
    switch (t.type) {
      case 'tcp': {
        const raw = await tcpQuery(t.host, t.port || 9100, '~HS');
        const hs = parseHostStatus(raw);
        if (!hs) return { ...base, health: 'unknown', message: 'Connected, but no ~HS reply' };
        const problems = [
          hs.paperOut && 'paper out',
          hs.headOpen && 'head open',
          hs.ribbonOut && 'ribbon out',
          hs.paused && 'paused',
        ].filter(Boolean);
        return {
          ...base,
          health: problems.length ? 'error' : 'online',
          message: problems.join(', ') || 'Ready',
          ...hs,
        };
      }
      case 'cups': {
        const { stdout } = await execFileP('lpstat', ['-p', t.queue]);
        const disabled = /disabled/i.test(stdout);
        return { ...base, health: disabled ? 'error' : 'online', message: stdout.trim().split('\n')[0] };
      }
      case 'device': {
        await fs.access(t.path, fs.constants.W_OK);
        return { ...base, health: 'online', message: `${t.path} writable` };
      }
      case 'file': {
        await fs.mkdir(spoolDir(t.dir), { recursive: true });
        return { ...base, health: 'online', message: `Writing to ${spoolDir(t.dir)}` };
      }
    }
  } catch (e) {
    return { ...base, health: 'offline', message: (e as Error).message };
  }
}

export interface Discovered {
  kind: 'cups-queue' | 'usb-device' | 'device-node';
  name: string;
  uri: string;
  zebra: boolean;
  serial?: string;
  transport: TransportConfig | null;
}

/** Find CUPS queues and attached USB printers (lpinfo), plus Linux /dev/usb/lp* nodes. */
export async function discover(): Promise<Discovered[]> {
  const out: Discovered[] = [];
  try {
    const { stdout } = await execFileP('lpstat', ['-v']);
    for (const line of stdout.split('\n')) {
      const m = line.match(/^device for (\S+):\s*(\S+)/);
      if (!m) continue;
      const zebra = /zebra|ztc|zpl/i.test(line);
      out.push({
        kind: 'cups-queue',
        name: m[1],
        uri: m[2],
        zebra,
        serial: m[2].match(/serial=([^&]+)/)?.[1],
        transport: { type: 'cups', queue: m[1] },
      });
    }
  } catch {
    /* no CUPS */
  }
  try {
    const { stdout } = await execFileP('lpinfo', ['-v'], { timeout: 15000 });
    for (const line of stdout.split('\n')) {
      const m = line.match(/^direct\s+(usb:\/\/\S+)/);
      if (!m) continue; // any USB printer - ZPL support is up to the device
      if (out.some((d) => d.uri === m[1])) continue;
      out.push({
        kind: 'usb-device',
        name: decodeURIComponent(m[1].replace(/^usb:\/\//, '').split('?')[0]).replace('/', ' '),
        uri: m[1],
        zebra: /zebra|ztc|zpl/i.test(m[1]),
        serial: m[1].match(/serial=([^&]+)/)?.[1],
        transport: null,
      });
    }
  } catch {
    /* lpinfo unavailable or not permitted */
  }
  try {
    for (const f of await fs.readdir('/dev/usb')) {
      if (f.startsWith('lp'))
        out.push({
          kind: 'device-node',
          name: f,
          uri: `/dev/usb/${f}`,
          zebra: false,
          transport: { type: 'device', path: `/dev/usb/${f}` },
        });
    }
  } catch {
    /* not linux */
  }
  return out;
}

/** Create a raw CUPS queue for a discovered USB device (requires lpadmin rights). */
export async function createCupsQueue(name: string, uri: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error('Queue name may only contain letters, digits, _ and -');
  if (!/^usb:\/\//.test(uri)) throw new Error('Only usb:// device URIs are supported');
  await execFileP('lpadmin', ['-p', name, '-E', '-v', uri, '-m', 'raw']).catch(async (e) => {
    // Newer CUPS removed the "raw" model; fall back to no model (still accepts -o raw jobs).
    if (/raw/i.test(String(e.stderr || e.message))) await execFileP('lpadmin', ['-p', name, '-E', '-v', uri]);
    else throw e;
  });
}
