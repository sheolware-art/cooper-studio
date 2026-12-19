#!/bin/sh
set -eu

REPO="${COOPER_REPO:-__REPO__}"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Cooper Studio: %s\n' "$*" >&2
  if [ ! -t 2 ] && command -v kdialog >/dev/null 2>&1; then kdialog --title "Cooper Studio" --error "$*" 2>/dev/null
  elif [ ! -t 2 ] && command -v zenity >/dev/null 2>&1; then zenity --error --title "Cooper Studio" --text "$*" 2>/dev/null
  fi
  exit 1
}

case "$0" in
  */install.sh)
    HERE=$(cd "$(dirname "$0")" 2>/dev/null && pwd)
    if [ -n "$HERE" ] && [ -f "$HERE/src-tauri/Cargo.toml" ] && [ -f "$HERE/build-and-install.sh" ]; then
      exec bash "$HERE/build-and-install.sh" "$@"
    fi ;;
esac

case "$(uname -s)" in
  Linux) ;;
  Darwin) fail "this installer is for Linux. On a Mac run: curl -fsSL https://github.com/$REPO/releases/latest/download/install-mac.sh | sh" ;;
  *) fail "this installer is for Linux. On Windows run the setup .exe from https://github.com/$REPO/releases" ;;
esac

case "$(uname -m)" in
  x86_64|amd64) ARCH=x86_64 ;;
  aarch64|arm64) ARCH=aarch64 ;;
  *) fail "there is no build for $(uname -m) yet" ;;
esac

case "$REPO" in
  "__""REPO__"|"") fail "this copy of the installer does not know where Cooper Studio is published. Download the installer from the releases page." ;;
esac

command -v curl >/dev/null 2>&1 || fail "curl is needed"
command -v bash >/dev/null 2>&1 || fail "bash is needed"

if [ "${1:-}" = "--uninstall" ]; then
  [ -x /opt/cooper-studio/uninstall.sh ] || fail "Cooper Studio is not installed"
  exec /opt/cooper-studio/uninstall.sh
fi

say "Looking for the latest Cooper Studio…"
JSON=$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/releases/latest") || fail "could not reach GitHub"
URL=$(printf '%s' "$JSON" | grep -o '"browser_download_url": *"[^"]*' | sed 's/.*"//' | grep -- "-linux-$ARCH\.sh$" | head -n 1 || true)
[ -n "$URL" ] || fail "the latest release has no Linux $ARCH installer yet"
VERSION=$(printf '%s' "$JSON" | grep -o '"tag_name": *"[^"]*' | sed 's/.*"//')

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM
say "Downloading Cooper Studio $VERSION…"
curl -fL --progress-bar -o "$TMP/cooper-install.sh" "$URL" || fail "the download failed"
if [ -t 1 ] && [ ! -t 0 ] && [ -r /dev/tty ]; then
  bash "$TMP/cooper-install.sh" "$@" < /dev/tty
else
  bash "$TMP/cooper-install.sh" "$@"
fi
