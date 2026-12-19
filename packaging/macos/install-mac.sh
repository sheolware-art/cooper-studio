#!/bin/sh
set -eu

REPO="${COOPER_REPO:-__REPO__}"
NAME="Cooper Studio"
APP_NAME="Cooper Studio.app"

say() { printf '%s\n' "$*"; }
fail() { printf 'Cooper Studio: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "this installer is for macOS. On Linux use install.sh."
command -v curl >/dev/null 2>&1 || fail "curl is needed"

DEST="/Applications"
[ -w "$DEST" ] || DEST="$HOME/Applications"
mkdir -p "$DEST"

if [ "${1:-}" = "--uninstall" ]; then
  for d in "/Applications/$APP_NAME" "$HOME/Applications/$APP_NAME"; do
    [ -d "$d" ] && rm -rf "$d" && say "Removed $d"
  done
  for l in /usr/local/bin/cooper-studio "$HOME/.local/bin/cooper-studio"; do
    [ -L "$l" ] && rm -f "$l"
  done
  say "Cooper Studio was removed. Your settings stay in ~/Library/Application Support/com.cooper.studio."
  exit 0
fi

case "$REPO" in
  "__""REPO__"|"") fail "this copy of the installer does not know where Cooper Studio is published. Download it from the releases page." ;;
esac

say "Looking for the latest Cooper Studio…"
JSON=$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/releases/latest") || fail "could not reach GitHub"
URL=$(printf '%s' "$JSON" | grep -o '"browser_download_url": *"[^"]*' | sed 's/.*"//' | grep '\.app\.tar\.gz$' | head -n 1 || true)
[ -n "$URL" ] || fail "the latest release has no macOS build yet"
VERSION=$(printf '%s' "$JSON" | grep -o '"tag_name": *"[^"]*' | sed 's/.*"//')

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM
say "Downloading Cooper Studio $VERSION…"
curl -fL --progress-bar -o "$TMP/cooper.tar.gz" "$URL" || fail "the download failed"
tar -xzf "$TMP/cooper.tar.gz" -C "$TMP" || fail "the download is damaged"
[ -d "$TMP/$APP_NAME" ] || fail "the download does not contain $APP_NAME"

if pgrep -f "$APP_NAME/Contents/MacOS/" >/dev/null 2>&1; then
  say "Closing the running Cooper Studio…"
  osascript -e 'tell application "Cooper Studio" to quit' >/dev/null 2>&1 || pkill -f "$APP_NAME/Contents/MacOS/" || true
  sleep 1
fi

rm -rf "$DEST/$APP_NAME"
mv "$TMP/$APP_NAME" "$DEST/$APP_NAME" || fail "could not copy the app to $DEST"
xattr -dr com.apple.quarantine "$DEST/$APP_NAME" 2>/dev/null || true

BIN=$(find "$DEST/$APP_NAME/Contents/MacOS" -maxdepth 1 -type f -perm -u+x | head -n 1)
if [ -w /usr/local/bin ]; then
  ln -sf "$BIN" /usr/local/bin/cooper-studio
else
  mkdir -p "$HOME/.local/bin" && ln -sf "$BIN" "$HOME/.local/bin/cooper-studio"
fi

say "Cooper Studio $VERSION is installed in $DEST."
say "Open it from Launchpad or Spotlight, or run: open -a \"$NAME\""
say "To remove it: curl -fsSL https://github.com/$REPO/releases/latest/download/install-mac.sh | sh -s -- --uninstall"
