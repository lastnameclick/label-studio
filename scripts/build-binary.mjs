#!/usr/bin/env node
// Builds a self-contained executable (Node.js Single Executable Application) with the web UI embedded.
//
//   node scripts/build-binary.mjs                 # for this machine
//   node scripts/build-binary.mjs linux-x64       # cross-build for a Linux server
//   node scripts/build-binary.mjs linux-arm64 linux-x64 darwin-arm64
//
// Downloads the official Node.js runtime (same version as the one running this script) from nodejs.org for the
// host and each target, verified against the published SHA-256 checksums, and caches them in build/cache.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'build');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const nodeVersion = process.versions.node;
const host = `${process.platform}-${process.arch}`;
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [host];
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });

fs.mkdirSync(path.join(out, 'cache'), { recursive: true });

console.log('› building web UI');
run(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn']);

console.log('› bundling server');
const bundle = path.join(out, 'server.cjs');
await build({
  entryPoints: [path.join(root, 'server/main.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version), 'import.meta.url': 'undefined' },
  logLevel: 'warning',
});

// Embed every file of the built UI as an SEA asset under ui/<path>.
const assets = {};
const walk = (dir) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p);
    else assets[`ui/${path.relative(path.join(root, 'dist'), p).split(path.sep).join('/')}`] = p;
  }
};
walk(path.join(root, 'dist'));
console.log(`› embedding ${Object.keys(assets).length} UI files`);

async function nodeBinaryFor(target) {
  const [platform, arch] = target.split('-');
  if (!['linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch))
    throw new Error(`Unsupported target ${target}`);
  const name = `node-v${nodeVersion}-${platform}-${arch}`;
  const cached = path.join(out, 'cache', name, 'bin', 'node');
  if (fs.existsSync(cached)) return cached;
  const base = `https://nodejs.org/dist/v${nodeVersion}`;
  const file = `${name}.tar.gz`;
  console.log(`› downloading ${base}/${file}`);
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const expected = sums
    .split('\n')
    .find((l) => l.endsWith(`  ${file}`))
    ?.split(' ')[0];
  if (!expected) throw new Error(`No checksum published for ${file}`);
  const buf = Buffer.from(await (await fetch(`${base}/${file}`)).arrayBuffer());
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual !== expected) throw new Error(`Checksum mismatch for ${file}`);
  const tgz = path.join(out, 'cache', file);
  fs.writeFileSync(tgz, buf);
  run('tar', ['-xzf', tgz, '-C', path.join(out, 'cache'), `${name}/bin/node`]);
  fs.rmSync(tgz);
  return cached;
}

// Distro/Homebrew builds of Node often have SEA disabled, so always use official nodejs.org runtimes:
// one for this machine to run --build-sea, and one per target as the executable base.
const builder = await nodeBinaryFor(host);

for (const target of targets) {
  const exe = path.join(out, `zebra-label-${pkg.version}-${target}`);
  const executable = await nodeBinaryFor(target);
  const config = path.join(out, `sea-${target}.json`);
  fs.writeFileSync(
    config,
    JSON.stringify(
      {
        main: bundle,
        output: exe,
        executable,
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false, // code cache is CPU/platform specific; keep binaries portable
        assets,
      },
      null,
      2,
    ),
  );
  console.log(`› building ${path.relative(root, exe)}`);
  run(builder, ['--build-sea', config]);
  if (target.startsWith('darwin') && process.platform === 'darwin')
    run('codesign', ['--sign', '-', '--force', exe], { stdio: 'ignore' });
  fs.chmodSync(exe, 0o755);
  const mb = (fs.statSync(exe).size / 1024 / 1024).toFixed(0);
  console.log(`✓ ${path.relative(root, exe)} (${mb} MB)`);

  // Release bundle: binary + systemd unit + installer + README
  const stage = path.join(out, `zebra-label-${pkg.version}-${target}`) + '.d';
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.join(stage, 'deploy'), { recursive: true });
  fs.copyFileSync(exe, path.join(stage, 'zebra-label'));
  for (const f of fs.readdirSync(path.join(root, 'deploy')))
    fs.copyFileSync(path.join(root, 'deploy', f), path.join(stage, 'deploy', f));
  fs.copyFileSync(path.join(root, 'README.md'), path.join(stage, 'README.md'));
  const tarball = `${exe}.tar.gz`;
  run('tar', ['-czf', tarball, '-C', stage, '.']);
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(`✓ ${path.relative(root, tarball)}  (sudo ./deploy/install.sh ./zebra-label)`);
}
