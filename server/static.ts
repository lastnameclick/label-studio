// Serves the web UI: from assets embedded in the single-executable binary, or from ./dist during development.
import express, { type Express } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

type SeaModule = { isSea(): boolean; getAsset(key: string): ArrayBuffer; getAssetKeys?: () => string[] };

function seaModule(): SeaModule | null {
  try {
    const req = createRequire(typeof __filename !== 'undefined' ? __filename : import.meta.url);
    const sea = req('node:sea') as SeaModule;
    return sea.isSea() ? sea : null;
  } catch {
    return null;
  }
}

export function mountUi(app: Express) {
  const sea = seaModule();
  if (sea) {
    const cache = new Map<string, Buffer>();
    const get = (p: string): Buffer | null => {
      const key = `ui/${p}`;
      if (cache.has(key)) return cache.get(key)!;
      try {
        const b = Buffer.from(sea.getAsset(key));
        cache.set(key, b);
        return b;
      } catch {
        return null;
      }
    };
    app.get(/^(?!\/api).*/, (req, res) => {
      let p = decodeURIComponent(req.path).replace(/^\/+/, '');
      if (p.includes('..')) return res.status(400).end();
      let body = p ? get(p) : null;
      if (!body) {
        p = 'index.html';
        body = get(p);
      }
      if (!body) return res.status(404).send('UI not embedded in this build');
      res.setHeader('Content-Type', TYPES[path.extname(p)] ?? 'application/octet-stream');
      if (p.startsWith('assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(body);
    });
    return 'embedded';
  }
  const dist = path.resolve(process.env.UI_DIR || 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: 'index.html' }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    return dist;
  }
  return null;
}
