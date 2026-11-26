#!/bin/bash
set -u

ROOT="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
[ -f "$ROOT/src-tauri/Cargo.toml" ] || ROOT="$(cd "$ROOT/../.." && pwd)"

if [ ! -t 1 ] && [ -z "${COOPER_IN_TERMINAL:-}" ]; then
  for term in konsole gnome-terminal xfce4-terminal kitty alacritty xterm; do
    if command -v "$term" >/dev/null 2>&1; then
      case "$term" in
        konsole) exec env COOPER_IN_TERMINAL=1 konsole --hold -e bash "$0" "$@" ;;
        gnome-terminal) exec env COOPER_IN_TERMINAL=1 gnome-terminal -- bash -c "bash \"$0\"; read -rp 'Press Enter to close'" ;;
        *) exec env COOPER_IN_TERMINAL=1 "$term" -e bash -c "bash \"$0\"; read -rp 'Press Enter to close'" ;;
      esac
    fi
  done
fi

echo "Cooper Studio · build and install"
echo "Folder: $ROOT"
echo
command -v cargo >/dev/null 2>&1 || { echo "Rust is missing. Install it first: sudo pacman -S rust   (or see https://rustup.rs)"; exit 1; }
if ! ldconfig -p 2>/dev/null | grep -q "libwebkit2gtk-4.1"; then
  echo "WebKitGTK 4.1 is missing. Install it first: sudo pacman -S webkit2gtk-4.1"
  exit 1
fi

echo "Building the optimized version. This takes about 5 minutes the first time…"
echo
(cd "$ROOT/src-tauri" && cargo build --release --features tauri/custom-protocol) || { echo; echo "The build failed. The messages above say why."; exit 1; }

PKG="$ROOT/src-tauri/target/cooper-install.sh"
bash "$ROOT/packaging/linux/make-package.sh" "$PKG" >/dev/null || { echo "Could not prepare the installer."; exit 1; }
echo
echo "Installing…"
bash "$PKG" "$@"
