// Persistence on Node's built-in SQLite (node:sqlite). Documents are stored as JSON.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PrintJob, Printer, Template } from '../shared/types.ts';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'zebra.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, doc TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS templates_name ON templates(name);
  CREATE TABLE IF NOT EXISTS printers (id TEXT PRIMARY KEY, name TEXT NOT NULL, doc TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, printer_id TEXT, created_at TEXT NOT NULL, doc TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created_at);
  CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);
`);

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

type Row = { doc: string };
const parse = <T>(r: unknown): T => JSON.parse((r as Row).doc) as T;

export const templates = {
  list(): Template[] {
    return db
      .prepare('SELECT doc FROM templates ORDER BY name COLLATE NOCASE')
      .all()
      .map((r) => parse<Template>(r));
  },
  get(idOrName: string): Template | null {
    const r = db.prepare('SELECT doc FROM templates WHERE id = ? OR name = ? COLLATE NOCASE').get(idOrName, idOrName);
    return r ? parse<Template>(r) : null;
  },
  save(t: Template): Template {
    db.prepare(
      'INSERT INTO templates (id, name, doc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, doc = excluded.doc, updated_at = excluded.updated_at',
    ).run(t.id, t.name, JSON.stringify(t), t.updatedAt);
    return t;
  },
  nameTaken(name: string, exceptId?: string): boolean {
    const r = db.prepare('SELECT id FROM templates WHERE name = ? COLLATE NOCASE').get(name) as
      { id: string } | undefined;
    return !!r && r.id !== exceptId;
  },
  delete(id: string): boolean {
    return db.prepare('DELETE FROM templates WHERE id = ?').run(id).changes > 0;
  },
};

export const printers = {
  list(): Printer[] {
    return db
      .prepare('SELECT doc FROM printers ORDER BY name COLLATE NOCASE')
      .all()
      .map((r) => parse<Printer>(r));
  },
  get(idOrName: string): Printer | null {
    const r = db.prepare('SELECT doc FROM printers WHERE id = ? OR name = ? COLLATE NOCASE').get(idOrName, idOrName);
    return r ? parse<Printer>(r) : null;
  },
  save(p: Printer): Printer {
    db.prepare(
      'INSERT INTO printers (id, name, doc) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, doc = excluded.doc',
    ).run(p.id, p.name, JSON.stringify(p));
    return p;
  },
  delete(id: string): boolean {
    return db.prepare('DELETE FROM printers WHERE id = ?').run(id).changes > 0;
  },
};

export const jobs = {
  list(opts: { limit?: number; status?: string; printerId?: string } = {}): PrintJob[] {
    const where: string[] = [];
    const args: string[] = [];
    if (opts.status) {
      where.push('status = ?');
      args.push(opts.status);
    }
    if (opts.printerId) {
      where.push('printer_id = ?');
      args.push(opts.printerId);
    }
    const sql = `SELECT doc FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${Math.min(1000, opts.limit ?? 100)}`;
    return db
      .prepare(sql)
      .all(...args)
      .map((r) => parse<PrintJob>(r));
  },
  get(id: string): PrintJob | null {
    const r = db.prepare('SELECT doc FROM jobs WHERE id = ?').get(id);
    return r ? parse<PrintJob>(r) : null;
  },
  save(j: PrintJob): PrintJob {
    db.prepare(
      'INSERT INTO jobs (id, status, printer_id, created_at, doc) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, printer_id = excluded.printer_id, doc = excluded.doc',
    ).run(j.id, j.status, j.printerId, j.createdAt, JSON.stringify(j));
    return j;
  },
  pending(): PrintJob[] {
    return db
      .prepare("SELECT doc FROM jobs WHERE status IN ('queued','printing') ORDER BY created_at")
      .all()
      .map((r) => parse<PrintJob>(r));
  },
  prune(keep = 5000) {
    db.prepare(
      `DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs ORDER BY created_at DESC LIMIT ${keep}) AND status IN ('done','failed')`,
    ).run();
  },
};
