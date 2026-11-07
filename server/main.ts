// CLI entry point (also the entry of the single-file binary). Flags override environment variables.
import { parseArgs } from 'node:util';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';

const HELP = `zebra-label ${VERSION} - ZPL label designer, print server and REST API

Usage: zebra-label [options]

Options:
  -p, --port <n>          HTTP port                         (env PORT, default 8080)
  -H, --host <addr>       Bind address                      (env HOST, default 0.0.0.0)
  -d, --data-dir <path>   Database + spool directory        (env DATA_DIR, default ./data)
      --token <secret>    Require this API token            (env API_TOKEN; prefer the env var)
  -v, --version           Print version
  -h, --help              Show this help

Other environment variables:
  SIZE_TOLERANCE_MM      Media size match tolerance (default 1.5)
  DEFAULT_MEDIA_COLOR    Stock preferred for jobs without a colour (default white)
  STATUS_POLL_MS         Printer status poll interval (default 30000)
  PRINTER_TIMEOUT_MS     TCP connect/send timeout (default 8000)
  MAX_PRINT_ATTEMPTS     Attempts incl. failover (default 3)
  ENABLE_LABELARY=1      Allow the optional Labelary preview (sends ZPL to api.labelary.com)
`;

const { values } = parseArgs({
  options: {
    port: { type: 'string', short: 'p' },
    host: { type: 'string', short: 'H' },
    'data-dir': { type: 'string', short: 'd' },
    token: { type: 'string' },
    version: { type: 'boolean', short: 'v' },
    help: { type: 'boolean', short: 'h' },
  },
  allowPositionals: false,
});

if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
if (values.version) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}
if (values.port) process.env.PORT = values.port;
if (values.host) process.env.HOST = values.host;
if (values['data-dir']) process.env.DATA_DIR = values['data-dir'];
if (values.token) process.env.API_TOKEN = values.token;
process.env.APP_VERSION = VERSION;

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    console.log(`received ${sig}, shutting down`);
    process.exit(0);
  });
}

void import('./index.ts');
