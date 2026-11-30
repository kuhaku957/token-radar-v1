#!/bin/bash
# shoot.sh <url> <out.png> <wait_ms>
# A real Chromium render of the dashboard, so the screenshots are of the page itself.
set -uo pipefail
URL="$1"; OUT="$2"; WAIT="${3:-4000}"
CHROME=/usr/bin/chromium-browser
PROFILE="/root/shots/prof-$$"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
"$CHROME" \
  --headless=new --no-sandbox --disable-dev-shm-usage \
  --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader \
  --hide-scrollbars --force-device-scale-factor=1 \
  --window-size="${4:-1440},${5:-900}" \
  --virtual-time-budget="$WAIT" \
  --user-data-dir="$PROFILE" \
  --screenshot="$OUT" "$URL" 2>&1 | grep -E "bytes written" || true
rm -rf "$PROFILE"
ls -l "$OUT"
