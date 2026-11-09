#!/bin/sh
# Install or upgrade zebra-label as a systemd service.
#   sudo ./install.sh ./zebra-label-0.1.0-linux-x64
set -eu
BIN="${1:-}"
[ -n "$BIN" ] && [ -f "$BIN" ] || { echo "usage: sudo $0 <path-to-zebra-label-binary>" >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"

install -m 0755 "$BIN" /usr/local/bin/zebra-label
/usr/local/bin/zebra-label --version >/dev/null

if ! id zebralabel >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/zebra-label --no-create-home --shell /usr/sbin/nologin zebralabel
fi
getent group lp >/dev/null && usermod -aG lp zebralabel || true

install -d -m 0750 -o root -g zebralabel /etc/zebra-label
if [ ! -f /etc/zebra-label/zebra-label.env ]; then
  install -m 0640 -o root -g zebralabel "$HERE/zebra-label.env" /etc/zebra-label/zebra-label.env
fi
install -d /usr/local/share/doc/zebra-label
[ -f "$HERE/../README.md" ] && install -m 0644 "$HERE/../README.md" /usr/local/share/doc/zebra-label/README.md || true

install -m 0644 "$HERE/zebra-label.service" /etc/systemd/system/zebra-label.service
systemctl daemon-reload
systemctl enable zebra-label >/dev/null
systemctl restart zebra-label
sleep 1
systemctl --no-pager --lines=5 status zebra-label || true
echo "Open http://$(hostname):$(sed -n 's/^PORT=//p' /etc/zebra-label/zebra-label.env || echo 8080)/"
