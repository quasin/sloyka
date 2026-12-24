#!/usr/bin/env bash
# Regenerates app/tray icons in assets/ from the SVG sources.
# Requires: inkscape (or magick), imagemagick, python3.
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1
assets=assets
tmp="$assets/.icons-tmp"
mkdir -p "$tmp"

render() { # <svg> <out.png> <size>
  if command -v inkscape >/dev/null 2>&1; then
    inkscape "$1" --export-type=png --export-filename="$2" --export-width="$3" >/dev/null 2>&1
  else
    magick -background none "$1" -resize "${3}x${3}" "$2"
  fi
}

render "$assets/icon.svg" "$assets/icon.png" 1024
render "$assets/tray.svg" "$assets/tray.png" 32
render "$assets/tray.svg" "$assets/tray@2x.png" 64
render "$assets/trayTemplate.svg" "$assets/trayTemplate.png" 16
render "$assets/trayTemplate.svg" "$assets/trayTemplate@2x.png" 32

magick "$assets/icon.png" -define icon:auto-resize=256,128,64,48,32,24,16 "$assets/icon.ico"

# ICNS with PNG payloads (ic07..ic14), macOS 10.7+.
for spec in "ic11:32" "ic12:64" "ic07:128" "ic08:256" "ic13:512" "ic09:512" "ic14:1024" "ic10:1024"; do
  chunk=${spec%%:*}
  size=${spec##*:}
  magick "$assets/icon.png" -resize "${size}x${size}" "$tmp/$chunk.png"
done

python3 - "$tmp" "$assets/icon.icns" <<'PY'
import os, struct, sys
tmp, out = sys.argv[1], sys.argv[2]
chunks = [b"ic11", b"ic12", b"ic07", b"ic08", b"ic13", b"ic09", b"ic14", b"ic10"]
body = b""
for c in chunks:
    data = open(os.path.join(tmp, c.decode() + ".png"), "rb").read()
    body += c + struct.pack(">I", len(data) + 8) + data
open(out, "wb").write(b"icns" + struct.pack(">I", len(body) + 8) + body)
PY

rm -rf "$tmp"
echo "Icons regenerated in $assets/"
