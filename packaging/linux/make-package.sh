#!/bin/bash
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="$(node -e "process.stdout.write(require('$ROOT/package.json').version)")"
OUT="${1:-$(dirname "$ROOT")/Cooper Studio Linux/install.sh}"
BIN="$ROOT/src-tauri/target/release/cooper-studio"
[ -x "$BIN" ] || { echo "Build it first: cd src-tauri && cargo build --release --features tauri/custom-protocol" >&2; exit 1; }
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/icons"
install -m 755 "$BIN" "$STAGE/cooper-studio"
strip "$STAGE/cooper-studio" 2>/dev/null || true
install -m 755 "$ROOT/packaging/linux/uninstall.sh" "$STAGE/uninstall.sh"
install -m 644 "$ROOT/src-tauri/icons/32x32.png" "$STAGE/icons/32.png"
install -m 644 "$ROOT/src-tauri/icons/64x64.png" "$STAGE/icons/64.png"
install -m 644 "$ROOT/src-tauri/icons/128x128.png" "$STAGE/icons/128.png"
install -m 644 "$ROOT/src-tauri/icons/128x128@2x.png" "$STAGE/icons/256.png"
printf '%s' "$VERSION" > "$STAGE/VERSION"
mkdir -p "$(dirname "$OUT")"
GLIBC="$(objdump -T "$BIN" | grep -oE 'GLIBC_[0-9.]+' | sed 's/GLIBC_//' | sort -Vu | tail -n 1)"
ARCH="$(uname -m)"
[ "$ARCH" = arm64 ] && ARCH=aarch64
sed -e "s/@VERSION@/$VERSION/" -e "s/@GLIBC@/$GLIBC/" -e "s/@ARCH@/$ARCH/" "$ROOT/packaging/linux/install.sh" > "$OUT.part"
printf '__COOPER_PAYLOAD__\n' >> "$OUT.part"
tar -czf - -C "$STAGE" . >> "$OUT.part"
chmod 755 "$OUT.part"
mv -f "$OUT.part" "$OUT"
echo "Installer ready: $OUT ($(du -h "$OUT" | cut -f1))"
