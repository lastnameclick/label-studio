# zebra-label

Label designer and print server for ZPL printers. I wrote it because I have a handful of USB label printers on
one box, each loaded with a different size/colour of stock, and I wanted to stop thinking about which one to
send things to.

What it does:

- Drag-and-drop label designer in the browser (menu bar, toolbar, tabs, undo, snapping, layers). Layout is in
  printer dots so the preview lines up with what comes out.
- Resident ZPL fonts (0 and A-H), the usual barcodes (Code 128/39/93, EAN, UPC, I2of5, QR, Data Matrix,
  PDF417, Aztec) and images (dithered to 1-bit, sent as `^GFA`).
- Templates with `{{variables}}`, a few filters (`|upper`, `|pad:6`, `|default:x`) and built-ins like
  `{{$date}}` and `{{$index}}`. CSV paste for batches.
- Quick label: pick a stock that's loaded, type some text, print. Doesn't get saved unless you want it to.
- REST API for printing templates from other systems.
- Routing: each printer is configured with the stock it has loaded. A job goes to an online printer with
  matching size and colour, round-robin if there are several, and fails over if a send fails.
- Import of ZPL / ZebraDesigner `.prn` files.

Printers are reached through a raw CUPS queue (USB), TCP 9100 (network), a `/dev/usb/lp*` device, or a file
spool for testing. Anything that understands ZPL should work.

## Development

```sh
npm install
npm run dev     # API on :8080, Vite on :5173
npm test
npm run lint
```

Needs Node 22.13+. Storage is the built-in `node:sqlite`, no native modules.

## Building

```sh
npm run binary          # current platform
npm run binary:linux    # linux-x64 + linux-arm64
```

This bundles the server and UI into a single executable (Node SEA) at `build/zebra-label-<version>-<target>`,
plus a tarball with the systemd unit and install script. Homebrew/distro Node builds usually have SEA turned
off, so the script downloads the official Node binary from nodejs.org (checksum verified, cached in
`build/cache`).

## Running as a service

```sh
mkdir zebra-label && tar xzf zebra-label-0.1.0-linux-x64.tar.gz -C zebra-label && cd zebra-label
sudo ./deploy/install.sh ./zebra-label
```

Installs to `/usr/local/bin`, creates a `zebralabel` user in the `lp` group, puts config in
`/etc/zebra-label/zebra-label.env` and data in `/var/lib/zebra-label`. Listens on port 8080. Re-running the
installer upgrades the binary and leaves config/data alone.

```sh
systemctl status zebra-label
journalctl -u zebra-label -f
```

## Printer setup

Each USB printer gets a raw CUPS queue. Use the serial number to tell identical printers apart:

```sh
lpinfo -v | grep usb
sudo lpadmin -p label_yellow -E -v 'usb://Vendor/Model?serial=ABC123456' -m raw
```

Printers > Discover in the UI lists the same thing and can create the queue if the service is allowed to run
`lpadmin`.

If you use `/dev/usb/lp*` directly instead: the kernel numbers those in detection order, so they can swap
around after a reboot. `deploy/99-label-printers.rules` has a udev example that gives them stable names by
serial (and fixes permissions if you're getting `EACCES`).

### Routing

A template has a size, and optionally a required colour and tags. Candidates are enabled printers whose stock
is within `SIZE_TOLERANCE_MM` of that size, with the same colour and all the tags, that aren't currently
reporting an error. If the template doesn't specify a colour, white stock is preferred so coloured rolls only
get used when asked for. Ties go by priority, then queue length, then least recently used.

`POST /api/route` (or Printers > Test routing) shows which printer would be picked and why the others weren't.

## API

No auth by default; it's meant for an internal network.

```sh
# print a template by name or id
curl -X POST http://host:8080/api/print -H 'Content-Type: application/json' \
  -d '{"template":"Bin label","variables":{"bin":"A-01"},"copies":2}'

# batch
  -d '{"template":"Bin label","records":[{"bin":"A-01"},{"bin":"A-02"}]}'

# pin to a printer
  -d '{"template":"Bin label","variables":{"bin":"A-01"},"printer":"label_yellow"}'

# template that isn't saved: send the whole object
  -d '{"template":{"widthMm":50.8,"heightMm":25.4,"elements":[...]}}'

# just render the ZPL
curl "http://host:8080/api/templates/Bin%20label/zpl?var.bin=A-01"

# raw ZPL, routed by media size
curl -X POST "http://host:8080/api/print/raw?widthMm=50.8&heightMm=25.4" \
  -H 'Content-Type: text/plain' --data-binary @label.zpl
```

The full list is in the app under Help > REST API reference. `GET /api/events` is an SSE stream of job and
printer status updates.

## ZebraDesigner files

`.nlbl` and `.lbl` files are proprietary/encrypted, so they can't be read directly. In ZebraDesigner, print to
file to get a `.prn` and import that. If you use "Export to printer template" (ZebraDesigner for Developers) the
`^FN` prompts come through as template variables.

Downloaded TrueType fonts get mapped to font 0. Anything the importer doesn't understand is listed after import.

## Configuration

Environment variables (or flags, see `zebra-label --help`):

| Variable              | Default   |                                                            |
| --------------------- | --------- | ---------------------------------------------------------- |
| `PORT`                | `8080`    |                                                            |
| `HOST`                | `0.0.0.0` |                                                            |
| `DATA_DIR`            | `./data`  | database and file spool                                    |
| `SIZE_TOLERANCE_MM`   | `1.5`     | media size matching                                        |
| `DEFAULT_MEDIA_COLOR` | `white`   | stock preferred when a template has no colour              |
| `STATUS_POLL_MS`      | `30000`   |                                                            |
| `PRINTER_TIMEOUT_MS`  | `8000`    | TCP timeout                                                |
| `MAX_PRINT_ATTEMPTS`  | `3`       | including failover                                         |
| `API_TOKEN`           |           | require a bearer token on `/api` (the UI doesn't send one) |
| `ENABLE_LABELARY`     |           | set to `1` for the Labelary preview (sends ZPL to them)    |

## Known limitations

- Over USB/CUPS the only status available is the queue state. Network printers report paper out, head open etc.
  via `~HS`.
- Fonts in the designer are approximations (Roboto Condensed for font 0). Barcodes, graphics and positions are
  exact.
- QR codes can't be rotated (ZPL limitation).
